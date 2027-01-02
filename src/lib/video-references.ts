// Exact EVA upstream ids from model-limits.ts (2026-12-28, 参考图 only).
// Kling Preview base limit comes from the task, never applied to Preview-A.
const limits = new Map<string, number>([
  ["happywan-nv", 50],
  ["magi-2", 10],
  ["h3-20s-landscape", 9],
  ["h3-20s-portrait", 9],
  ["h3-30s-landscape", 9],
  ["h3-30s-portrait", 9],
  ["h3-action", 9],
  ["h3-atmosphere", 9],
  ["h3-dialogue", 9],
  ["h3-reference", 8],
  ["happywan-720p", 50],
  ["happywan-nv-request-line-l", 50],
  ["happywan-request", 50],
  ["o-magi-2", 10],
  ["seedance-2-5-request-line-p", 30],
  ["seedance-2-6-request-line-p", 30],
  ["veo3.1-lite", 3],
  ["veo3.1-lite-hd", 3],
  ["seedance-2-0-fast-second-line-l", 9],
  ["seedance-2-0-mini-second-line-l", 9],
  ["seedance-2-0-mini-second-special", 9],
  ["seedance-2-0-second-line-l", 9],
  ["seedance-2-5-flash-second-line-js", 10],
  ["seedance-2-5-flash-second-line-l", 10],
  ["seedance-2-5-second-line-js", 30],
  ["seedance-2-5-second-line-l", 30],
  ["kling-4.5-preview", 9],
  ["happy-wan-pro", 50],
  ["kling-4.5-preview-J", 9],
  ["magi-2-request", 10],
  ["magi-2.5-request", 50],
  ["magi-2.5-video", 50],
  ["muse-video-2-official", 20],
  ["seedance-2-0-mini-request-line-d", 9],
  ["seedance-2-5-request-line-b", 30],
  ["seedance-2-6-request-line-a", 30],
  ["seedance-2.0-fast", 9],
  ["seedance-2.0-mini", 9],
  ["doubao-seedance-2-6-261215", 30],
  ["doubao-seedance-2-6-flash-261215", 10],
]);

export function referenceLimit(upstream?: string | null) {
  return limits.get(upstream ?? "") ?? 1;
}

export function referenceError(upstream: string | undefined, count: number, tail: boolean) {
  if (tail && count > 1) return "首尾帧与多参考图互斥，请移除尾帧或额外参考图";
  if (count > referenceLimit(upstream)) return "当前线路最多支持 " + referenceLimit(upstream) + " 张参考图";
  return null;
}

export async function validateReferences(form: FormData, upstream: string | undefined,
  sniff: (file: File) => Promise<string | null>) {
  for (const [key, value] of form) {
    if (["image", "lastImage", "referenceImage"].includes(key)) continue;
    if (value instanceof File || /^(reference|video|first_frame|last_frame|images)/i.test(key))
      return "不支持参考视频或其他素材字段，请勿与首尾帧或参考图混用";
  }
  const extras = form.getAll("referenceImage");
  const error = referenceError(upstream, extras.length + 1, form.has("lastImage"));
  if (error) return error;
  for (const file of extras) {
    if (!(file instanceof File) || !await sniff(file))
      return "参考图仅支持有效 JPG、PNG 或 WebP，尺寸 240–8000 像素，最大 10MB";
  }
  // No confirmed per-image/token cost yet. Never reserve the single-image price.
  return extras.length ? "多图收费待确认，请只提交一张参考图，未扣积分" : null;
}
