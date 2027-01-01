import { NextResponse, type NextRequest } from "next/server";
import { REQUEST_ID_HEADER, resolveRequestId } from "./lib/request-id";

/**
 * 给每个 API 请求注入 x-request-id：下游处理函数可从请求头读取，
 * 客户端也能从响应头拿到同一 ID 反馈问题，便于与服务端日志串联。
 * 同时给 API 响应加 Cross-Origin-Resource-Policy: same-origin，
 * 阻止跨源页面以 no-cors 方式嵌入/读取 API 响应（防 Spectre 类侧信道）。
 * 仅作用于 /api/*，不改变页面、静态资源与鉴权行为。
 */
export function proxy(request: NextRequest) {
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(REQUEST_ID_HEADER, requestId);
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return response;
}

export const config = {
  matcher: "/api/:path*",
};
