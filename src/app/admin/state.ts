type Row = Record<string, unknown>;
interface Data {
  configured: boolean;
  expiresAt: number;
  overview: {
    mode: string;
    label?: string;
    channelStatus?: string;
    channelStatusLabel?: string;
    providers: Record<string, boolean>;
    database: string | null;
    counts: Record<string, number | null>;
    mail?: {
      configured: boolean;
      pending: number;
      failed: number;
      sent: number;
    };
    turnstileConfigured?: boolean;
    databaseUpgradePending?: boolean;
    ops?: {
      mode: string;
      pending: number | null;
      doing: number | null;
      blocked: number | null;
      done: number | null;
    };
  };
  wanHealth?: Row;
  wanJobs?: Row[];
  users?: Row[];
  tasks?: Row[];
  imageTasks?: Row[];
  hotPrompts?: Row[];
  codes?: Row[];
  purchaseOrders?: Row[];
  moderationLogs?: Row[];
  mailJobs?: Row[];
  error?: string;
}

export type State =
  | { kind: "loading" }
  | { kind: "unconfigured" }
  | { kind: "unauthenticated"; message: string }
  | { kind: "error"; message: string }
  | { kind: "authenticated"; data: Data };

export function failure(status: number, body: unknown, login = false): State {
  if (status === 401)
    return { kind: "unauthenticated", message: login ? "管理员口令错误" : "" };
  if (status === 503 && record(body) && body.configured === false)
    return { kind: "unconfigured" };
  return {
    kind: "error",
    message:
      status === 403
        ? "权限不足或来源校验失败"
        : status === 429
          ? "请求过于频繁，请稍后重试"
          : "后台服务暂不可用，请重试",
  };
}
function record(x: unknown): x is Row {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
export async function readAdmin(
  request: () => Promise<Response>,
): Promise<State> {
  try {
    const res = await request();
    const data = await res.json().catch(() => null);
    if (res.status !== 200) return failure(res.status, data);
    if (
      !record(data) ||
      data.configured !== true ||
      !record(data.overview) ||
      typeof data.expiresAt !== "number" ||
      !Number.isFinite(data.expiresAt)
    )
      return failure(500, null);
    if (data.expiresAt <= Date.now()) return failure(401, null);
    const o = data.overview;
    if (
      typeof o.mode !== "string" ||
      !(o.database === null || typeof o.database === "string") ||
      !record(o.providers) ||
      !record(o.counts) ||
      !Object.values(o.providers).every((x) => typeof x === "boolean") ||
      !Object.values(o.counts).every((x) => x === null || typeof x === "number") ||
      (o.databaseUpgradePending !== undefined &&
        typeof o.databaseUpgradePending !== "boolean")
    )
      return failure(500, null);
    for (const name of [
      "wanJobs",
      "users",
      "tasks",
      "imageTasks",
      "hotPrompts",
      "codes",
      "purchaseOrders",
      "moderationLogs",
      "mailJobs",
    ]) {
      const rows = data[name];
      if (rows !== undefined && (!Array.isArray(rows) || !rows.every(record)))
        return failure(500, null);
    }
    return { kind: "authenticated", data: data as unknown as Data };
  } catch {
    return failure(0, null);
  }
}
