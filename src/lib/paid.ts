import {
  appOrigin,
  generationEnabled,
  transportEnabled,
  trustedVideo,
  downloadVideo,
  queryBailianTask,
  submitBailianWan,
  validSpec,
} from "./bailian";
import { xpivotAdapter, xpivotAdmissionOpen, xpivotMockEnabled, xpivotTransportEnabled, isXpivot25, xpivot25AdmissionOpen, xpivot25BudgetFen, xpivot25MaxRequests, xpivot25TransportEnabled, XPIVOT_MODELS } from "./xpivot";
import { uncertainReason, isDefinitiveSubmitRejection } from "./upstream-error";
import { paidAccessAllowed } from "./paid-access.ts";
import { evaAdapter, evaRequestAdapter, evaTokenAdapter, evaRealEnabled, evaRequestRealEnabled, evaTokenRealEnabled, evaMockEnabled, evaModel, evaRequestModel, evaTokenModel, evaSpecOk, evaRequestSpecOk, evaTokenSpecOk, evaQuote, evaRequestQuote, evaTokenQuote, evaTokenSettle, isEvaRequestModel, isEvaTokenModel, evaVideoSpecVerified, evaVideoTestSpec, evaRequestUpstreamUnavailable } from "./eva";

export interface Bindings {
  DB: {
    batch(statements: unknown[]): Promise<unknown>;
    prepare(sql: string): {
      bind(...args: unknown[]): {
        all<T>(): Promise<{ results: T[] }>;
        first<T>(): Promise<T | null>;
        run(): Promise<unknown>;
      };
    };
  };
  VIDEOS: {
    list?(opts: { limit: number; cursor?: string }): Promise<{
      objects: Array<{ key: string; uploaded: Date }>;
      truncated: boolean;
      cursor?: string;
    }>;
    put(key: string, data: string | Uint8Array | ReadableStream): Promise<unknown>;
    get(key: string): Promise<{ body: ReadableStream; text(): Promise<string> } | null>;
    delete(key: string): Promise<void>;
  };
  WAN_QUEUE: { send(id: string, options?: { delaySeconds: number }): Promise<void> };
}
type Job = {
  id: string;
  state: string;
  created: number;
  review_until: number | null;
  next_poll?: number | null;
  reason?: string | null;

  provider_id: string;
  provider?: string;
  model_id?: string;
  upstream_model_id?: string;
  fingerprint: string;
  resolution: string;
  duration?: number;
  aspect?: string;
  credits: number;
  billed_credits?: number | null;
  actual_tokens?: number | null;
  estimated_tokens?: number | null;
  day: string;
};
type Input = {
  imageBase64: string;
  imageMime: string;
  lastImageBase64?: string;
  lastImageMime?: string;
  prompt: string;
  negativePrompt?: string;
  resolution: string;
  duration: number;
  aspect?: string;
};
export async function digest(value: string) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).toString(
    "hex",
  );
}
export async function redeem(db: Bindings["DB"], user: string, code: string) {
  const hash = await digest(code);
  try {
    // 0031: bound codes redeem only by their account; voided codes never.
    // Unbound legacy codes (bound_user_id NULL, status 'active') unchanged.
    await db
      .prepare(
        `UPDATE redemption_codes SET used_by=?,used_at=datetime('now')
         WHERE code_hash=? AND used_by IS NULL AND used_at IS NULL
           AND (bound_user_id IS NULL OR bound_user_id=?)
           AND COALESCE(status,'active')='active'`,
      )
      .bind(user, hash, user)
      .run();
  } catch (e) {
    // Pre-0031 schema (columns absent): fall back to the legacy statement.
    if (!/no such column/i.test(String(e))) throw e;
    await db
      .prepare(
        "UPDATE redemption_codes SET used_by=?,used_at=datetime('now') WHERE code_hash=? AND used_by IS NULL AND used_at IS NULL",
      )
      .bind(user, hash)
      .run();
  }
  return db
    .prepare("SELECT credits AS amount FROM redemption_codes WHERE code_hash=? AND used_by=?")
    .bind(hash, user)
    .first<{ amount: number }>();
}
export async function order(
  env: Bindings, user: string, key: string, input: Input, expected?: number,
  route: { provider: "happywan" | "xpivot" | "eva"; priceModel: string } =
    { provider: "happywan", priceModel: "happywan" },
) {
  if (route.provider === "happywan" && !appOrigin()) throw Error("origin");
  if (route.provider === "xpivot") {
    const m = Object.values(XPIVOT_MODELS).find((x) => x.priceModel === route.priceModel);
    if (!m || input.resolution !== m.resolution) throw Error("invalid");
  }
  // 2.5 per-request: duration 4-30s at the same per-request price (the
  // duration=5 price row is only the canonical quote key). Others fixed 5s.
  const flex25 = route.provider === "xpivot" && isXpivot25(route.priceModel);
  const evaReq = route.provider === "eva" && isEvaRequestModel(route.priceModel);
  const evaTok = route.provider === "eva" && isEvaTokenModel(route.priceModel);
  const specOk = route.provider === "eva"
    ? (evaTok ? evaTokenSpecOk(route.priceModel, input.resolution, input.duration, input.aspect ?? "9:16")
              : evaReq ? evaRequestSpecOk(route.priceModel, input.resolution, input.duration, input.aspect ?? "9:16")
              : evaSpecOk(route.priceModel, input.resolution, input.duration, input.aspect ?? "9:16"))
    : flex25
    ? Number.isSafeInteger(input.duration) && input.duration >= 4 && input.duration <= 30
      && ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4", "adaptive"].includes(input.aspect ?? "9:16")
    : validSpec(input.resolution, input.duration)
      && ["9:16", "16:9"].includes(input.aspect ?? "9:16");
  if (!specOk || !/^[-\w]{16,100}$/.test(key))
    throw Error("invalid");
  const data = JSON.stringify(input);
  // Idempotency scope includes provider + price model: reusing a request
  // key for a different model/provider is a 409 conflict, never a second
  // freeze and never a silent reuse of the other model's job.
  const fingerprint = await digest(
    JSON.stringify({ provider: route.provider, priceModel: route.priceModel, input }),
  );
  const id = (route.provider === "xpivot" ? "xp-" : route.provider === "eva" ? "kl-" : "hw-") + crypto.randomUUID();
  const find = () =>
    env.DB.prepare("SELECT * FROM wan_jobs WHERE user_id=? AND request_key=?")
      .bind(user, key)
      .first<Job>();
  let job = await find();
  if (!job && isXpivot25(route.priceModel) && !xpivotMockEnabled()) {
    // Cumulative round budget: prior 2.5 jobs today (any state) count
    // against XPIVOT25_BUDGET_FEN and the per-round request cap, so
    // sequential completion cannot bypass the authorized total.
    const m = Object.values(XPIVOT_MODELS).find((x) => x.priceModel === route.priceModel)!;
    const agg = await env.DB.prepare(
      `SELECT count(*) n, coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0) spent
       FROM wan_jobs WHERE day=date('now','+8 hours')
       AND model_id LIKE 'xpivot-seedance25-%'`,
    ).bind().first<{ n: number; spent: number }>();
    if (!agg || agg.n >= xpivot25MaxRequests()
      || agg.spent + m.reservedCostFen > xpivot25BudgetFen())
      throw Error("budget");
    // Persistent round slot (DB, survives env/day changes); trigger claims
    // it atomically, this is only an early fail-closed check.
    const round = await env.DB.prepare(
      "SELECT max_requests,consumed FROM xpivot25_round WHERE id=1",
    ).bind().first<{ max_requests: number; consumed: number }>().catch(() => null);
    if (!round || round.consumed >= round.max_requests) throw Error("budget");
  }
  if (!job && route.provider === "eva") {
    // PRICE01: EVA quote computed server-side from catalog (sale = cost
    // x1.8, 1 yuan = 10 credits, ceil once); reserve = cost +20%.
    const req = isEvaRequestModel(route.priceModel);
    const tok = isEvaTokenModel(route.priceModel);
    const m = tok ? evaTokenModel(route.priceModel) : req ? evaRequestModel(route.priceModel) : evaModel(route.priceModel);
    if (!m) throw Error("invalid");
    const tokenQuote = tok
      ? evaTokenQuote(evaTokenModel(route.priceModel)!, input.resolution, input.duration) : null;
    const quote = tok ? tokenQuote
      : req
      ? evaRequestQuote(evaRequestModel(route.priceModel)!, input.resolution)
      : evaQuote(evaModel(route.priceModel)!, input.resolution, input.duration);
    if (!quote) throw Error("invalid");
    // Token models: expectedCredits is the estimate; the frozen hold is
    // estimate x1.2 (settled against actual usage on completion).
    const credits = tok ? tokenQuote!.freezeCredits : quote.credits;
    if (expected !== undefined && expected !== null && Number.isFinite(expected)
      && Math.round(expected * 10) !== quote.creditsTenths)
      throw Error("conflict");
    const costFen = quote.costFen;
    const reserved = quote.reservedFen;
    const storedRes = input.resolution === "360P" ? "480P" : input.resolution;
    try {
      job = await env.DB.prepare(
        `INSERT INTO wan_jobs
        (id,user_id,request_key,fingerprint,resolution,duration,aspect,output_seconds,credits,input_rate_fen,output_rate_fen,
        estimated_input_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,overhead_bps,price_version,provider,model_id,
        billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id,prompt,estimated_tokens)
        VALUES(?,?,?,?,?,?,?,?,?,1,1,5,?,?,?,?,1,'eva',?,?,'CNY',?,10000,?,?,?)
        ON CONFLICT(user_id,request_key) DO NOTHING RETURNING *`,
      ).bind(id, user, key, fingerprint, storedRes, input.duration, input.aspect ?? "9:16",
        input.duration, credits, costFen, reserved, reserved, 2000,
        route.priceModel, tok ? "per_token" : req ? "per_request" : "per_second", costFen, m.upstream, input.prompt.slice(0, 5000),
        tok ? tokenQuote!.estimatedTokens : null)
        .first<Job>();
    } catch (error) {
      for (const code of ["budget", "paused", "concurrency", "unverified"])
        if (String(error).includes(code)) throw Error(code);
      if (String(error).includes("balance")) throw Error("balance");
      throw error;
    }
    if (job) {
      try {
        await env.VIDEOS.put(id + ".json", data);
        await env.WAN_QUEUE.send(id);
      } catch {
        await rejectQueued(env, id);
        throw Error("dispatch");
      }
    } else job = await find();
  }
  if (!job) {
    try {
      job = await env.DB.prepare(
        `INSERT INTO wan_jobs
        (id,user_id,request_key,fingerprint,resolution,duration,aspect,output_seconds,credits,input_rate_fen,output_rate_fen,
        estimated_input_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,overhead_bps,price_version,provider,model_id,
        billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id,prompt)
        SELECT ?,?,?,?,resolution,?,?,?,credits,input_rate_fen,output_rate_fen,
        estimated_input_seconds,estimated_model_cost_fen,estimated_cost_fen,estimated_cost_fen,overhead_bps,price_version,?,model,
        billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id,? FROM wan_quotes
        WHERE model=? AND resolution=? AND duration=5 AND (? IS NULL OR credits=?)
        ON CONFLICT(user_id,request_key) DO NOTHING RETURNING *`,
      )
        .bind(id, user, key, fingerprint, input.duration, input.aspect ?? "9:16", input.duration, route.provider, input.prompt.slice(0, 5000), route.priceModel, input.resolution, expected ?? null, expected ?? null)
        .first<Job>();
    } catch (error) {
      for (const code of ["budget", "paused", "concurrency"])
        if (String(error).includes(code)) throw Error(code);
      if (String(error).includes("balance")) throw Error("balance");
      throw error;
    }
    if (job) {
      try {
        await env.VIDEOS.put(id + ".json", data);
        await env.WAN_QUEUE.send(id);
      } catch {
        await rejectQueued(env, id);
        throw Error("dispatch");
      }
    } else job = await find();
  }
  if (
    !job ||
    job.fingerprint !== fingerprint ||
    (job.provider && job.provider !== route.provider) ||
    (job.model_id && job.model_id !== route.priceModel)
  )
    throw Error("conflict");
  return job;
}
async function rejectQueued(env: Bindings, id: string) {
  await env.DB.prepare(
    "UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id=? AND state='queued' RETURNING id",
  )
    .bind(id)
    .first();
}
export const timeout = 1800;
// SPEED-A: upstream poll cadence. First check 15s after submit, then
// 15s normally, 20s after 5min, 30s after 10min. Cron is only a
// lost-message recovery path; every processing result re-queues itself
// so completion is not delayed to the next minute tick.
export function pollDelaySeconds(created: number, now = Date.now() / 1000) {
  const elapsed = now - created;
  return elapsed > 600 ? 30 : elapsed > 300 ? 20 : 15;
}
// While a GET is in flight next_poll is a crash lease. The owner replaces
// it with the business deadline *before* sending a delayed queue message.
// A stale or duplicate invocation cannot release a newer owner's lease.
async function claimPoll(env: Bindings, job: Job) {
  return env.DB.prepare(`UPDATE wan_jobs SET next_poll=unixepoch()+75 WHERE id=? AND state=?
    AND next_poll<=unixepoch() RETURNING next_poll,reason`).bind(job.id, job.state)
    .first<{next_poll:number; reason:string|null}>();
}
type PollLease = NonNullable<Awaited<ReturnType<typeof claimPoll>>>;
async function requeuePoll(env: Bindings, job: Job, lease: PollLease, failure?: string) {
  const attempt = failure ? Number(lease.reason?.match(/^query_retry:(\d+):/)?.[1] ?? 0) + 1 : 0;
  const remaining = Math.floor((job.review_until ?? job.created + timeout) - Date.now() / 1000);
  if (attempt > 3 || remaining <= 1) {
    await env.DB.prepare(`UPDATE wan_jobs SET state='unknown',reason=?,asset_hash=NULL
      WHERE id=? AND state=? AND next_poll=?`)
      .bind(failure ?? "timeout", job.id, job.state, lease.next_poll).run();
    return;
  }
  const delaySeconds = Math.min(remaining - 1, attempt ? 15 * 2 ** (attempt - 1) : pollDelaySeconds(job.created));
  const scheduled = await env.DB.prepare(`UPDATE wan_jobs SET next_poll=unixepoch()+?,reason=?
    WHERE id=? AND state=? AND next_poll=? RETURNING id`)
    .bind(delaySeconds, failure ? `query_retry:${attempt}:${failure}` : null,
      job.id, job.state, lease.next_poll).first();
  if (scheduled) await env.WAN_QUEUE.send(job.id, { delaySeconds });
}
async function requeueWhenDue(env: Bindings, job: Job) {
  const wait = Math.min(30, Math.max(1, Math.ceil((job.next_poll ?? 0) - Date.now() / 1000)));
  await env.WAN_QUEUE.send(job.id, { delaySeconds: wait });
}
async function review(env: Bindings, id: string, reason: string, from: string) {
  await env.DB.prepare(
    "UPDATE wan_jobs SET state='unknown',reason=?,asset_hash=NULL WHERE id=? AND state=?",
  )
    .bind(reason, id, from)
    .run();
}

// Definitive upstream rejection (no task created): fail + auto-refund the
// frozen credits via the finish trigger (manual_ref marks the audit row).
// Anything else stays `unknown` for reconciliation before refunding.
async function failRejected(env: Bindings, id: string, error: unknown) {
  const reason = uncertainReason("submit_rejected", error);
  console.error(JSON.stringify({ event: "submit_rejected_refund", jobId: id, reason }));
  await env.DB.prepare(
    "UPDATE wan_jobs SET state='failed',manual_ref=?,reason=?,asset_hash=NULL,result_url=NULL WHERE id=? AND state='sending'",
  ).bind(`auto-refund:${id}`, reason, id).run();
}
async function transfer(env: Bindings, id: string, url: string, preloaded?: Uint8Array) {
  let bytes;
  try {
    bytes = preloaded ?? (await downloadVideo(url));
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    if (["expired", "redirect", "invalid mp4", "oversize", "transfer", "host"].includes(reason)) {
      return review(env, id, "download_" + reason, "copying");
    }
    throw Error("temporary download failure");
  }
  if (!(await env.DB.prepare("SELECT id FROM wan_jobs WHERE id=? AND state='copying'").bind(id).first()))
    return;
  await env.VIDEOS.put(id + ".mp4", bytes);
  // An administrator may have refunded the order while R2 was writing.
  // RETURNING distinguishes a lost race from a committed settlement.
  try {
    const settled = await env.DB.prepare(
      "UPDATE wan_jobs SET state='completed',result_url=NULL WHERE id=? AND state='copying' RETURNING id",
    )
      .bind(id)
      .first();
    if (settled) return;
  } catch {
    // A commit may succeed even if the response is lost. Re-read before any delete.
  }
  const current = await env.DB.prepare("SELECT state FROM wan_jobs WHERE id=?")
    .bind(id)
    .first<{ state: string }>();
  if (current?.state === "failed") {
    await env.VIDEOS.delete(id + ".mp4");
  } else if (current?.state !== "completed") {
    throw Error("delivery requires reconciliation");
  }
}
// XuanShu jobs share the order/queue/delivery pipeline. Only the offline
// mock (test) or the explicitly enabled real adapter may run; a queued
// xpivot job with both off was never submitted, so it is rejected and
// refunded, never sent real.
async function processXpivotJob(env: Bindings, job: Job) {
  const db = env.DB, id = job.id;
  const is25 = isXpivot25(job.model_id);
  if (!xpivotMockEnabled() && !(is25 ? xpivot25TransportEnabled() : xpivotTransportEnabled())) {
    if (job.state === "queued") return rejectQueued(env, id);
    return review(env, id, "xpivot_disabled", job.state);
  }
  // Admission closed: never submit a queued job, but polling/copying jobs
  // already submitted upstream continue to query/download/settle below.
  if (job.state === "queued" && !xpivotMockEnabled()
    && !(is25 ? xpivot25AdmissionOpen() : xpivotAdmissionOpen()))
    return rejectQueued(env, id);
  const adapter = xpivotAdapter();
  if (job.state === "queued") {
    const file = await env.VIDEOS.get(id + ".json");
    if (!file) return;
    const input = JSON.parse(await file.text()) as Input;
    const claimed = await db
      .prepare(
        `UPDATE wan_jobs SET state='sending' WHERE id=? AND state='queued'
      AND day=date('now','+8 hours')
      AND EXISTS(SELECT 1 FROM users WHERE id=wan_jobs.user_id AND disabled=0 AND email_verified_at IS NOT NULL)
      AND (SELECT paused FROM xpivot_health WHERE id=1)=0 RETURNING id`,
      )
      .bind(id)
      .first();
    if (!claimed) return rejectQueued(env, id);
    let providerId: string;
    try {
      providerId = await adapter.submit({ ...input, priceModel: job.model_id,
        upstreamModelId: job.upstream_model_id });
    } catch (error) {
      if (isDefinitiveSubmitRejection(error)) return failRejected(env, id, error);
      const reason = uncertainReason("submit_uncertain", error);
      console.error(JSON.stringify({ event: "xpivot_submit_uncertain", jobId: id, modelId: job.model_id, reason }));
      return review(env, id, reason, "sending");
    }
    try {
      await db
        .prepare(
          `UPDATE wan_jobs SET state='polling',provider_id=?,next_poll=unixepoch()+15
        WHERE id=? AND state='sending'`,
        )
        .bind(providerId, id)
        .run();
    } catch {
      // Same (provider, provider_id) already recorded: ambiguous upstream
      // task, freeze for manual review instead of guessing.
      return review(env, id, "provider_id_conflict", "sending");
    }
  } else if (job.state === "polling" || job.state === "copying") {
    const due = await claimPoll(env, job);
    if (!due) return requeueWhenDue(env, job);
    let result;
    try {
      result = await adapter.query(job.provider_id, job.model_id);
    } catch (error) {
      const reason = uncertainReason("query_uncertain", error);
      console.error(JSON.stringify({ event: "xpivot_query_uncertain", jobId: id, modelId: job.model_id, reason }));
      return requeuePoll(env, job, due, reason);
    }
    if (result.status === "unknown") return requeuePoll(env, job, due, "provider_unknown");
    if (result.status === "failed") {
      await db
        .prepare(
          "UPDATE wan_jobs SET state='failed',reason='provider_failed',asset_hash=NULL WHERE id=? AND state=?",
        )
        .bind(id, job.state)
        .run();
      return;
    }
    if (result.status === "completed") {
      if (job.state === "polling") {
        const claimed = await db
          .prepare(
            `UPDATE wan_jobs SET state='copying',next_poll=unixepoch()+75
          WHERE id=? AND state='polling' RETURNING id`,
          )
          .bind(id)
          .first();
        if (!claimed) return;
      }
      return transfer(env, id, result.videoUrl, await adapter.download(result.videoUrl, job.model_id));
    }
    return requeuePoll(env, job, due);
  } else return;
  await env.WAN_QUEUE.send(id, { delaySeconds: 15 });
}
async function processEvaJob(env: Bindings, job: Job) {
  const db = env.DB, id = job.id;
  const req = isEvaRequestModel(job.model_id);
  const tok = isEvaTokenModel(job.model_id);
  const adapter = tok ? evaTokenAdapter : req ? evaRequestAdapter : evaAdapter;
  if (job.state === "queued") {
    // MODEL-AC-01: model paused after ordering (upstream ID gone) ->
    // reject before any supplier submit; rejectQueued only flips
    // queued->failed so frozen credits release once (idempotent on
    // duplicate delivery). polling/copying/unknown untouched below.
    if (req && evaRequestUpstreamUnavailable(job.model_id)) return rejectQueued(env, id);
    // Queue-side spec re-check (double gate): a job whose spec is
    // neither verified nor a test-candidate spec is refunded, never
    // submitted upstream.
    if (!evaVideoSpecVerified(job.model_id!, job.resolution, job.duration ?? 0, job.aspect ?? "9:16") &&
        !evaVideoTestSpec(job.model_id!, job.resolution, job.duration ?? 0, job.aspect ?? "9:16"))
      return rejectQueued(env, id);
    // Switch closed after ordering: refund like XuanShu rejectQueued
    // instead of throwing "disabled" into unknown/manual review.
    if (!evaMockEnabled() && !(tok ? evaTokenRealEnabled() : req ? evaRequestRealEnabled() : evaRealEnabled())) return rejectQueued(env, id);
    const file = await env.VIDEOS.get(id + ".json");
    if (!file) return;
    const input = JSON.parse(await file.text()) as Input;
    // EVA-33 queue re-check: D1 test-limit row must still be enabled
    // (only enabled, not consumed: ordering already claimed the slot),
    // stored input spec must match the frozen job row, upstream id must
    // match catalog, and the account must still be internal-allowed.
    const limit = await db.prepare(
      "SELECT enabled FROM eva_test_limits WHERE model_id=? AND business='video'",
    ).bind(job.model_id).first<{ enabled: number }>().catch(() => null);
    const catalogUpstream = (tok ? evaTokenModel(job.model_id!) : req ? evaRequestModel(job.model_id!) : evaModel(job.model_id!))?.upstream;
    if (!limit || limit.enabled !== 1
      || input.resolution !== job.resolution
      || input.duration !== (job.duration ?? 0)
      || (input.aspect ?? "9:16") !== (job.aspect ?? "9:16")
      || (job.upstream_model_id && catalogUpstream && job.upstream_model_id !== catalogUpstream))
      return rejectQueued(env, id);
    const owner = await db.prepare("SELECT id,email,email_verified_at FROM users WHERE id=(SELECT user_id FROM wan_jobs WHERE id=?)")
      .bind(id).first<{ id: string; email: string; email_verified_at: string | null }>().catch(() => null);
    if (!owner || !paidAccessAllowed({ id: owner.id, email: owner.email, emailVerified: Boolean(owner.email_verified_at) }))
      return rejectQueued(env, id);
    // EVA official first_frame_image needs a public URL: reuse the
    // short-lived /api/frame capability (same as Bailian), 15 min.
    const origin = appOrigin();
    const frameToken = origin ? crypto.randomUUID() + crypto.randomUUID() : null;
    const claimed = await db.prepare(
      `UPDATE wan_jobs SET state='sending',asset_hash=?,asset_expiry=unixepoch()+900
      WHERE id=? AND state='queued'
      AND day=date('now','+8 hours')
      AND EXISTS(SELECT 1 FROM users WHERE id=wan_jobs.user_id AND disabled=0 AND email_verified_at IS NOT NULL)
      RETURNING id`).bind(frameToken ? await digest(frameToken) : null, id).first();
    if (!claimed) return rejectQueued(env, id);
    let providerId: string;
    try {
      providerId = await adapter.submit({ ...input, modelId: job.model_id!,
        idempotencyKey: id,
        ...(frameToken ? { imageUrl: `${origin}/api/frame/${id}?token=${frameToken}`,
          ...(input.lastImageBase64
            ? { lastImageUrl: `${origin}/api/frame/${id}?token=${frameToken}&which=last` }
            : {}) } : {}) });
    } catch (error) {
      if (isDefinitiveSubmitRejection(error)) return failRejected(env, id, error);
      const reason = uncertainReason("submit_uncertain", error);
      console.error(JSON.stringify({ event: "eva_submit_uncertain", jobId: id, modelId: job.model_id, reason }));
      return review(env, id, reason, "sending");
    }
    await db.prepare(
      `UPDATE wan_jobs SET state='polling',provider_id=?,next_poll=unixepoch()+15
      WHERE id=? AND state='sending'`).bind(providerId, id).run();
  } else if (job.state === "polling" || job.state === "copying") {
    const due = await claimPoll(env, job);
    if (!due) return requeueWhenDue(env, job);
    let result;
    try { result = await adapter.query(job.provider_id); }
    catch (error) {
      const reason = uncertainReason("query_uncertain", error);
      console.error(JSON.stringify({ event: "eva_query_uncertain", jobId: id, modelId: job.model_id, reason }));
      return requeuePoll(env, job, due, reason);
    }
    if (result.status === "unknown") return requeuePoll(env, job, due, "provider_unknown");
    if (result.status === "failed") {
      await db.prepare(
        "UPDATE wan_jobs SET state='failed',reason='provider_failed',asset_hash=NULL WHERE id=? AND state=?",
      ).bind(id, job.state).run();
      return;
    }
    if (result.status === "completed") {
      if (job.state === "polling") {
        const claimed = await db.prepare(
          `UPDATE wan_jobs SET state='copying',next_poll=unixepoch()+75
          WHERE id=? AND state='polling' RETURNING id`).bind(id).first();
        if (!claimed) return;
      }
      if (tok) {
        // Token settlement: billed from upstream usage tokens when
        // present, else the estimate (recorded, never the freeze cap).
        const tm = evaTokenModel(job.model_id!);
        const settle = tm ? evaTokenSettle(tm, job.resolution, job.duration ?? 0,
          (result as { usageTokens?: number | null }).usageTokens ?? null) : null;
        if (!settle) return review(env, id, "token_settle_unavailable", "copying");
        await db.prepare(
          "UPDATE wan_jobs SET billed_credits=?,actual_tokens=?,reason=? WHERE id=? AND state='copying'",
        ).bind(settle.billedCredits, settle.actualTokens,
          settle.estimated ? "token_estimate_settled" : "token_usage_settled", id).run();
      }
      return transfer(env, id, result.videoUrl, await adapter.download(result.videoUrl));
    }
    return requeuePoll(env, job, due);
  } else return;
  await env.WAN_QUEUE.send(id, { delaySeconds: 15 });
}
export async function processJob(env: Bindings, id: string) {
  const db = env.DB;
  const job = await db.prepare("SELECT * FROM wan_jobs WHERE id=?").bind(id).first<Job>();
  if (!job || ["completed", "failed", "unknown"].includes(job.state)) return;
  if (Date.now() / 1000 >= (job.review_until ?? job.created + timeout))
    return review(env, id, "timeout", job.state);
  if (job.provider === "xpivot") return processXpivotJob(env, job);
  if (job.provider === "eva") return processEvaJob(env, job);
  if (!transportEnabled()) return;
  if (job.state === "queued") {
    const origin = appOrigin();
    if (!origin || !generationEnabled()) return rejectQueued(env, id);
    const file = await env.VIDEOS.get(id + ".json");
    if (!file) return;
    const input = JSON.parse(await file.text()) as Input;
    const token = crypto.randomUUID() + crypto.randomUUID();
    const claimed = await db
      .prepare(
        `UPDATE wan_jobs SET state='sending',asset_hash=?,asset_expiry=unixepoch()+900
      WHERE id=? AND state='queued' AND day=date('now','+8 hours')
      AND EXISTS(SELECT 1 FROM users WHERE id=wan_jobs.user_id AND disabled=0 AND email_verified_at IS NOT NULL)
      AND (SELECT paused FROM wan_health WHERE id=1)=0 RETURNING id`,
      )
      .bind(await digest(token), id)
      .first();
    if (!claimed) return rejectQueued(env, id);
    let provider: string;
    try {
      provider = await submitBailianWan({
        frameUrl: `${origin}/api/frame/${id}?token=${token}`,
        prompt: input.prompt,
        resolution: job.resolution,
        duration: 5,
      });
    } catch (error) {
      if (isDefinitiveSubmitRejection(error)) return failRejected(env, id, error);
      const reason = uncertainReason("submit_uncertain", error);
      console.error(JSON.stringify({ event: "happywan_submit_uncertain", jobId: id, reason }));
      return review(env, id, reason, "sending");
    }
    try {
      await db
        .prepare(
          `UPDATE wan_jobs SET state='polling',provider_id=?,next_poll=unixepoch()+15
        WHERE id=? AND state='sending'`,
        )
        .bind(provider, id)
        .run();
    } catch {
      return review(env, id, "provider_id_conflict", "sending");
    }
  } else if (job.state === "polling") {
    const due = await claimPoll(env, job);
    if (!due) return requeueWhenDue(env, job);
    let result;
    try {
      result = await queryBailianTask(job.provider_id);
    } catch {
      return requeuePoll(env, job, due, "query_uncertain");
    }
    if (result.status === "unknown") return requeuePoll(env, job, due, "provider_unknown");
    if (result.status === "failed") {
      await db
        .prepare(
          "UPDATE wan_jobs SET state='failed',reason='provider_failed',asset_hash=NULL WHERE id=? AND state='polling'",
        )
        .bind(id)
        .run();
      return;
    }
    if (result.status === "completed") {
      if (!(await verifyHost(env, id, result.videoUrl, "polling"))) return;
      const claimed = await db
        .prepare(
          `UPDATE wan_jobs SET state='copying',review_host=NULL,asset_hash=NULL,next_poll=unixepoch()+75
        WHERE id=? AND state='polling' RETURNING id`,
        )
        .bind(id)
        .first();
      if (!claimed) return;

      return transfer(env, id, result.videoUrl);
    }
    return requeuePoll(env, job, due);
  } else if (job.state === "copying") {
    const due = await claimPoll(env, job);
    if (!due) return requeueWhenDue(env, job);
    let result;
    try { result = await queryBailianTask(job.provider_id); }
    catch { return requeuePoll(env, job, due, "query_uncertain"); }
    if (result.status !== "completed") return requeuePoll(env, job, due, "copy_recheck");
    if (await verifyHost(env, id, result.videoUrl, "copying"))
      return transfer(env, id, result.videoUrl);
    return;
  } else return;
  await env.WAN_QUEUE.send(id, { delaySeconds: 15 });
}

async function verifyHost(env: Bindings, id: string, raw: string, from: string) {
  try {
    trustedVideo(raw);
    return true;
  } catch {
    let host: string | null = null;
    try {
      const name = new URL(raw).hostname;
      if (/^[a-z0-9.-]{1,253}$/.test(name) && /[a-z]/.test(name)) host = name;
    } catch {
      /* malformed URL: no host to retain */
    }
    await env.DB.prepare(
      "UPDATE wan_jobs SET state='unknown',reason='untrusted_host',review_host=?,asset_hash=NULL WHERE id=? AND state=?",
    )
      .bind(host, id, from)
      .run();
    return false;
  }
}
