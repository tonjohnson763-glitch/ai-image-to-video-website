// RFC 9116 security.txt：给安全研究者一个标准上报入口。
// Contact 只指向公开的 GitHub 仓库 Issues，不写任何个人邮箱/密钥；
// Expires 动态取一年后，避免写死日期过期失效。
export const SECURITY_TXT_CONTACT =
  "https://github.com/tonjohnson763-glitch/ai-image-to-video-website/issues";
export const SECURITY_TXT_CANONICAL =
  "https://keylife.cyou/.well-known/security.txt";

export function buildSecurityTxt(now: Date = new Date()): string {
  const expires = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  return [
    `Contact: ${SECURITY_TXT_CONTACT}`,
    `Expires: ${expires.toISOString()}`,
    "Preferred-Languages: zh, en",
    `Canonical: ${SECURITY_TXT_CANONICAL}`,
    "",
  ].join("\n");
}
