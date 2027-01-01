// Header validation without Node native modules, compatible with workerd.
// Format is sniffed from magic bytes, NOT the declared MIME type: browsers
// derive file.type from the extension, so a JPEG saved as .png arrives as
// image/png and must not be rejected (2026-12-28 MiniMax retest).
export async function frameMime(file: File): Promise<string | null> {
  if (!file.size || file.size > 10 * 1024 * 1024) return null;
  return sniffFrame(new Uint8Array(await file.arrayBuffer()), (w,h) =>
    w >= 240 && h >= 240 && w <= 8000 && h <= 8000 && w * h <= 32000000);
}

export function sniffFrame(bytes: Uint8Array, valid: (w: number, h: number) => boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number, n: number) => String.fromCharCode(...bytes.subarray(i, i + n));
  if (bytes.length < 30) return null;
  if (
    tag(0, 8) === "\x89PNG\r\n\x1a\n" &&
    view.getUint32(8) === 13 &&
    tag(12, 4) === "IHDR" &&
    tag(bytes.length - 8, 4) === "IEND"
  )
    return valid(view.getUint32(16), view.getUint32(20)) ? "image/png" : null;
  if (
    view.getUint16(0) === 0xffd8 &&
    view.getUint16(bytes.length - 2) === 0xffd9
  ) {
    for (let i = 2; i + 9 < bytes.length; ) {
      if (bytes[i] !== 255) return null;
      const marker = bytes[i + 1],
        len = view.getUint16(i + 2);
      if (len < 2 || i + len + 2 > bytes.length) return null;
      if ([192, 193, 194].includes(marker))
        return len >= 8 && valid(view.getUint16(i + 7), view.getUint16(i + 5)) ? "image/jpeg" : null;
      i += len + 2;
    }
  }
  if (
    tag(0, 4) === "RIFF" &&
    view.getUint32(4, true) + 8 === bytes.length &&
    tag(8, 4) === "WEBP"
  ) {
    const kind = tag(12, 4);
    if (kind === "VP8 " && tag(23, 3) === "\x9d\x01\x2a")
      return valid(view.getUint16(26, true) & 16383, view.getUint16(28, true) & 16383) ? "image/webp" : null;
    if (kind === "VP8L" && bytes[20] === 47) {
      const dims = view.getUint32(21, true);
      return valid((dims & 16383) + 1, ((dims >>> 14) & 16383) + 1) ? "image/webp" : null;
    }
    if (kind === "VP8X" && !(bytes[20] & 2)) {
      const dim = (i: number) => 1 + view.getUint16(i, true) + 65536 * bytes[i + 2];
      return valid(dim(24), dim(27)) ? "image/webp" : null;
    }
  }
  return null;
}

export async function validFrame(file: File) {
  return (await frameMime(file)) !== null;
}
