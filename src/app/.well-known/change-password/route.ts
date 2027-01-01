import { NextResponse, type NextRequest } from "next/server";

/**
 * W3C /.well-known/change-password：密码管理器检测到密码泄露或弱密码时，
 * 会把用户带到这个地址；重定向到现有的密码重置页完成改密。
 * 用 303 而非永久重定向，方便日后改密入口变更。
 */
function redirectToReset(request: NextRequest) {
  return NextResponse.redirect(new URL("/auth/reset", request.url), 303);
}

export function GET(request: NextRequest) {
  return redirectToReset(request);
}

export function HEAD(request: NextRequest) {
  return redirectToReset(request);
}
