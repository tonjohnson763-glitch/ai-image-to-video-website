// 客户端错误脱敏结构化日志：只保留事件类型、错误名与去 query 的路径，
// 不包含 message/stack/用户输入，避免把敏感信息写进控制台或后续上报。
export type ClientErrorKind = "error" | "unhandledrejection";

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const SAFE_PATH = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%\/]{0,255}$/;

export function buildClientErrorLog(kind: ClientErrorKind, error: unknown, pathname: string) {
  const rawName = error instanceof Error ? error.name : typeof error;
  const path = pathname.split(/[?#]/)[0];
  return {
    level: "error",
    event: "client_error",
    timestamp: new Date().toISOString(),
    kind,
    name: SAFE_NAME.test(rawName) ? rawName : "UnknownError",
    path: SAFE_PATH.test(path) ? path : "/",
  };
}
