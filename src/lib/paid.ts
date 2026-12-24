import { queryBailianTask, submitBailianWan, validSpec } from "./bailian";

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
    put(key: string, data: string | ReadableStream): Promise<unknown>;
    get(key: string): Promise<{ body: ReadableStream; text(): Promise<string> } | null>;
    delete(key: string): Promise<void>;
  };
  WAN_QUEUE: { send(id: string, options?: { delaySeconds: number }): Promise<void> };
}
type Job = {
  id: string;
  state: string;
  created: number;
  provider_id: string;
  fingerprint: string;
  resolution: string;
  credits: number;
  day: string;
};
type Input = Parameters<typeof submitBailianWan>[0];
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
        (id,user_id,request_key,fingerprint,resolution,duration,credits,cost_fen)
        SELECT ?,?,?,?,resolution,duration,credits,cost_fen FROM model_prices
        WHERE model='happywan' AND resolution=? AND duration=5 AND (? IS NULL OR credits=?)
        ON CONFLICT(user_id,request_key) DO NOTHING RETURNING *`,
      )
        .bind(id, user, key, fingerprint, input.resolution, expected ?? null, expected ?? null)
        .first<Job>();
    } catch (error) {
      if (String(error).includes("budget")) throw Error("budget");
      if (String(error).includes("balance")) throw Error("balance");
      throw error;
    }
    if (job) {
      try {
        await env.VIDEOS.put(id + ".json", data);
        await env.WAN_QUEUE.send(id);
      } catch {
        await finish(env, id, false, true);
        throw Error("dispatch");
      }
    } else job = await find();
  }
  if (!job || job.fingerprint !== fingerprint) throw Error("conflict");
  return job;
}
async function finish(env: Bindings, id: string, success: boolean, queuedOnly = false) {
  const condition = queuedOnly
    ? "state='queued'"
    : success
      ? "state='polling'"
      : "state IN ('queued','sending','polling')";
  await env.DB.prepare(`UPDATE wan_jobs SET state=? WHERE id=? AND ${condition}`)
    .bind(success ? "completed" : "failed", id)
    .run();
  await env.VIDEOS.delete(id + ".json");
}
export const timeout = 1800;
export async function processJob(env: Bindings, id: string) {
  const db = env.DB;
  const job = await db.prepare("SELECT * FROM wan_jobs WHERE id=?").bind(id).first<Job>();
  if (!job || ["completed", "failed"].includes(job.state)) return;
  if (Date.now() / 1000 - job.created >= timeout) return finish(env, id, false);
  if (job.state === "queued") {
    const file = await env.VIDEOS.get(id + ".json");
    if (!file) return;
    const input = JSON.parse(await file.text()) as Input;
    // Never repeat a POST after an ambiguous network result or worker crash.
    const claimed = await db
      .prepare(
        `UPDATE wan_jobs SET state='sending'
      WHERE id=? AND state='queued' AND day=date('now','+8 hours') RETURNING id`,
      )
      .bind(id)
      .first();
    if (!claimed) return;
    let provider: string;
    try {
      provider = await submitBailianWan({ ...input, resolution: job.resolution, duration: 5 });
    } catch {
      return finish(env, id, false);
    }
    await db
      .prepare(
        `UPDATE wan_jobs SET state='polling',provider_id=?,next_poll=unixepoch()+15
      WHERE id=? AND state='sending'`,
      )
      .bind(provider, id)
      .run();
    await env.VIDEOS.delete(id + ".json");
  } else if (job.state === "polling") {
    const due = await db
      .prepare(
        `UPDATE wan_jobs SET next_poll=unixepoch()+15
      WHERE id=? AND state='polling' AND next_poll<=unixepoch() RETURNING id`,
      )
      .bind(id)
      .first();
    if (!due) return;
    const result = await queryBailianTask(job.provider_id);
    if (result.status === "failed") return finish(env, id, false);
    if (result.status === "completed") {
      const url = new URL(result.videoUrl ?? "");
      if (url.protocol !== "https:" || !url.hostname.endsWith(".aliyuncs.com"))
        throw Error("invalid host");
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(60000) });
      if (
        response.status !== 200 ||
        !response.body ||
        response.headers.get("content-length") === "0" ||
        !/^(video\/mp4|application\/octet-stream)\b/i.test(response.headers.get("content-type") ?? "")
      )
        throw Error("transfer");
      await env.VIDEOS.put(id + ".mp4", response.body);
      return finish(env, id, true);
    }
  } else return;
  await env.WAN_QUEUE.send(id, { delaySeconds: 15 });
}
