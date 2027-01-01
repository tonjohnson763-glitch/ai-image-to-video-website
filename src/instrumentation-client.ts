import { buildClientErrorLog, type ClientErrorKind } from "./lib/client-error-log";

// 客户端未捕获错误脱敏日志：每页最多 20 条，只写控制台，不外发数据。
let reported = 0;

function report(kind: ClientErrorKind, error: unknown) {
  if (reported >= 20) return;
  reported += 1;
  try {
    console.error(JSON.stringify(buildClientErrorLog(kind, error, window.location.pathname)));
  } catch {
    // 日志失败不能影响页面本身。
  }
}

window.addEventListener("error", (event) => report("error", event.error));
window.addEventListener("unhandledrejection", (event) => report("unhandledrejection", event.reason));
