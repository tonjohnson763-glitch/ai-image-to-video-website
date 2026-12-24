import {
  generationEnabled,
  downloadVideo,
  queryBailianTask,
  submitBailianWan,
  validSpec,
} from "./bailian";

export interface Bindings {
  DB: {
    prepare(sql: string): {
      bind(...args: unknown[]): {
        all<T>(): Promise<{ results: T[] }>;
        first<T>(): Promise<T | null>;
        run(): Promise<unknown>;
      };
    };
  };
  VIDEOS: {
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
  result_url: string;
  provider_id: string;
  fingerprint: string;
  resolution: string;
  credits: number;
  day: string;
};
type Input = {
  imageBase64: string;
  imageMime: string;
  prompt: string;
  negativePrompt?: string;
  resolution: string;
  duration: number;
};
export async function digest(value: string) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).toString(
    "hex",
  );
}
export async function redeem(db: Bindings["DB"], user: string, code: string) {
  const hash = await digest(code);
  await db
    .prepare(
      "UPDATE redemption_codes SET used_by=?,used_at=datetime('now') WHERE code_hash=? AND used_by IS NULL AND used_at IS NULL",
    )
    .bind(user, hash)
    .run();
  return db
    .prepare("SELECT credits AS amount FROM redemption_codes WHERE code_hash=? AND used_by=?")
    .bind(hash, user)
    .first<{ amount: number }>();
}
export async function order(env: Bindings, user: string, key: string, input: Input, expected?: number) {
  if (!validSpec(input.resolution, input.duration) || !/^[-\w]{16,100}$/.test(key))
    throw Error("invalid");
  const data = JSON.stringify(input);
  const fingerprint = await digest(data);
  const id = "hw-" + crypto.randomUUID();
  const find = () =>
    env.DB.prepare("SELECT * FROM wan_jobs WHERE user_id=? AND request_key=?")
      .bind(user, key)
      .first<Job>();
  let job = await find();
  if (!job) {
    try {
      job = await env.DB.prepare(
        `INSERT INTO wan_jobs
        (id,user_id,request_key,fingerprint,resolution,duration,credits,input_rate_fen,output_rate_fen,
        estimated_input_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,overhead_bps,price_version)
        SELECT ?,?,?,?,resolution,duration,credits,input_rate_fen,output_rate_fen,
        estimated_input_seconds,estimated_model_cost_fen,estimated_cost_fen,estimated_cost_fen,overhead_bps,price_version FROM wan_quotes
        WHERE model='happywan' AND resolution=? AND duration=5 AND (? IS NULL OR credits=?)
        ON CONFLICT(user_id,request_key) DO NOTHING RETURNING *`,
      )
        .bind(id, user, key, fingerprint, input.resolution, expected ?? null, expected ?? null)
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
  if (!job || job.fingerprint !== fingerprint) throw Error("conflict");
  return job;
}
async function rejectQueued(env: Bindings, id: string) {
  const failed = await env.DB.prepare(
    "UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id=? AND state='queued' RETURNING id",
  )
    .bind(id)
    .first();
  if (failed) await env.VIDEOS.delete(id + ".json");
}
export const timeout = 1800;
async function review(env: Bindings, id: string, reason: string, from: string) {
  await env.DB.prepare(
    "UPDATE wan_jobs SET state='unknown',reason=?,asset_hash=NULL WHERE id=? AND state=?",
  )
    .bind(reason, id, from)
    .run();
}
async function transfer(env: Bindings, id: string, url: string) {
  const bytes = await downloadVideo(url);
  await env.VIDEOS.put(id + ".mp4", bytes);
  await env.DB.prepare(
    "UPDATE wan_jobs SET state='completed',result_url=NULL WHERE id=? AND state='copying'",
  )
    .bind(id)
    .run();
}
export async function processJob(env: Bindings, id: string) {
  const db = env.DB;
  const job = await db.prepare("SELECT * FROM wan_jobs WHERE id=?").bind(id).first<Job>();
  if (!job || ["completed", "failed", "unknown"].includes(job.state)) return;
  if (Date.now() / 1000 >= (job.review_until ?? job.created + timeout))
    return review(env, id, "timeout", job.state);
  if (!generationEnabled()) return;
  if (job.state === "queued") {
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
        frameUrl: `https://keylife.cyou/api/frame/${id}?token=${token}`,
        prompt: input.prompt,
        resolution: job.resolution,
        duration: 5,
      });
    } catch {
      return review(env, id, "submit_uncertain", "sending");
    }
    await db
      .prepare(
        `UPDATE wan_jobs SET state='polling',provider_id=?,next_poll=unixepoch()+15
      WHERE id=? AND state='sending'`,
      )
      .bind(provider, id)
      .run();
  } else if (job.state === "polling") {
    const due = await db
      .prepare(
        `UPDATE wan_jobs SET next_poll=unixepoch()+15 WHERE id=? AND state='polling'
      AND next_poll<=unixepoch() RETURNING id`,
      )
      .bind(id)
      .first();
    if (!due) return;
    let result;
    try {
      result = await queryBailianTask(job.provider_id);
    } catch {
      return review(env, id, "query_uncertain", "polling");
    }
    if (result.status === "unknown") return review(env, id, "provider_unknown", "polling");
    if (result.status === "failed") {
      await db
        .prepare(
          "UPDATE wan_jobs SET state='failed',reason='provider_failed',asset_hash=NULL WHERE id=? AND state='polling'",
        )
        .bind(id)
        .run();
      return env.VIDEOS.delete(id + ".json");
    }
    if (result.status === "completed") {
      const claimed = await db
        .prepare(
          `UPDATE wan_jobs SET state='copying',result_url=?,asset_hash=NULL,next_poll=unixepoch()+75
        WHERE id=? AND state='polling' RETURNING id`,
        )
        .bind(result.videoUrl, id)
        .first();
      if (!claimed) return;
      await env.VIDEOS.delete(id + ".json");
      return transfer(env, id, result.videoUrl);
    }
  } else if (job.state === "copying") {
    const due = await db
      .prepare(
        "UPDATE wan_jobs SET next_poll=unixepoch()+75 WHERE id=? AND state='copying' AND next_poll<=unixepoch() RETURNING id",
      )
      .bind(id)
      .first();
    if (due) return transfer(env, id, job.result_url);
    return;
  } else return;
  await env.WAN_QUEUE.send(id, { delaySeconds: 15 });
}
