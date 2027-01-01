import { buildSecurityTxt } from "@/lib/security-txt";

// Expires 随时间滚动，每天重新生成一次即可。
export const revalidate = 86400;

const HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "public, max-age=86400",
};

export function GET() {
  return new Response(buildSecurityTxt(), { headers: HEADERS });
}

export function HEAD() {
  return new Response(null, { headers: HEADERS });
}
