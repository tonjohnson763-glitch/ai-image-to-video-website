const decodeError = "当前浏览器无法解码这张图片。HEIC、HEIF 等格式请先导出为 JPG 或 PNG 后再上传。";
const gifError = "不支持 GIF，上传会丢失动画。请先自行选择一帧，导出为 JPG 或 PNG。";

export function uploadError(error: unknown) {
  return error instanceof Error && error.message === gifError ? gifError : decodeError;
}

// Use the bytes even when a webview omits MIME or supplies a misleading extension.
export async function prepareImage(file: File, target: "video" | "canvas") {
  const bytes = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const tag = String.fromCharCode(...bytes);
  if (/^GIF8[79]a/.test(tag) || file.type === "image/gif" || /\.gif$/i.test(file.name)) throw Error(gifError);
  const mime = tag.startsWith("\xff\xd8\xff") ? "image/jpeg"
    : tag.startsWith("\x89PNG\r\n\x1a\n") ? "image/png"
    : tag.startsWith("RIFF") && tag.slice(8, 12) === "WEBP" ? "image/webp" : "";
  const format = /ftyp/.test(tag.slice(4, 8)) || tag.startsWith("BM");
  if (!mime && !format) throw Error(decodeError);
  const url = URL.createObjectURL(mime && file.type !== mime ? file.slice(0, file.size, mime) : file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(Error(decodeError));
      img.src = url;
    });
    const edge = target === "canvas" ? 1024 : 1920;
    const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
    const keep = target === "video" && mime && scale === 1 && file.size <= 2 * 1024 * 1024;
    if (keep) return {
      file: file.type === mime ? file : new File([file], file.name, { type: mime }),
      note: "",
    };
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error(decodeError);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!jpg?.size || jpg.type !== "image/jpeg") throw Error(decodeError);
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return {
      file: new File([jpg], name, { type: jpg.type }),
      note: `已在本机转为 JPG（${canvas.width} × ${canvas.height}，${(jpg.size / 1048576).toFixed(1)}MB）`,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
