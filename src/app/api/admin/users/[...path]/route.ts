import { privateApi } from "@/lib/private-api";
import { session, limited, userRateAllowed } from "@/lib/admin-session";
import { adminOriginAllowed } from "@/lib/admin-origin";
import { failure, mode } from "@/lib/admin-user-write";
import { InvalidQuery, queryUsers } from "@/lib/admin-user-read";
import { getDb } from "@/lib/db";
export const dynamic = "force-dynamic";
async function handle(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const error = (status: number, code: string, message: string) =>
    Response.json(failure(status, code, message), { status });
  const bad = () => error(400, "INVALID_INPUT", "查询参数无效");
  const url = new URL(req.url),
    post = req.method === "POST";
  if (
    post &&
    (!adminOriginAllowed(
      req.headers.get("host") ?? url.host,
      req.headers.get("origin"),
    ) ||
      req.headers.get("x-keylife-admin") !== "write" ||
      !/^application\/json(?:;|$)/i.test(
        req.headers.get("content-type") ?? "",
      ) ||
      ![null, "same-origin"].includes(req.headers.get("sec-fetch-site")))
  )
    return error(403, "ORIGIN", "来源校验失败");
  try {
    if (!process.env.ADMIN_SECRET?.trim()) throw Error();
    if (!(await session(req))) return error(401, "LOGIN", "请重新登录");
    if (mode() === "off") return error(404, "OFF", "用户管理未开放");
    const { path } = await params;
    if ((path[0] === "search") !== post)
      return error(405, "METHOD", "请求方法不支持");
    if (
      (post && url.search) ||
      new Set(url.searchParams.keys()).size !== url.searchParams.size
    )
      return bad();
    const data = post
      ? await limited(req)
      : Object.fromEntries(url.searchParams);
    if (data === 413) return error(413, "TOO_LARGE", "请求过大");
    if (!data || typeof data !== "object" || Array.isArray(data)) return bad();
    const db = await getDb();
    if (!db) throw Error();
    if (!(await userRateAllowed(req, false)))
      return Response.json(failure(429, "RATE_LIMIT", "稍后重试"), {
        status: 429,
        headers: { "Retry-After": "60" },
      });
    const result = await queryUsers(db, path, data);
    return result
      ? Response.json({ ok: true, data: result })
      : error(404, "NOT_FOUND", "用户不存在");
  } catch (e) {
    return e instanceof InvalidQuery
      ? bad()
      : error(503, "STORAGE_UNAVAILABLE", "数据暂不可用");
  }
}
export const GET = privateApi(handle);
export const POST = privateApi(handle);
