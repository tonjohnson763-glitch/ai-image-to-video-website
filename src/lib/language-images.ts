// Public catalog IDs only. Variants need independent verification.
const vision = new Set([
  "llm-gemini-4-neon", "llm-gemini-4-hydrogen", "llm-gpt-6.3-astra",
  "llm-gpt-6.2-astra", "llm-gpt-6.2-sol", "llm-grok-4.7", "llm-deepseek-v4.1-flash",
]);
export const supportsImages = (id: string) => vision.has(id);
export const maxBytes = 5 * 1024 * 1024;
export const maxEdge = 2048;
export const maxImages = 4;

export async function imageHash(url: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

export async function prepareImage(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw Error("format");
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const ratio = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.8, 0.65]) {
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.startsWith("data:image/jpeg;base64,") && (url.length - 23) * 3 / 4 <= maxBytes)
        return { url, hash: await imageHash(url) };
    }
    throw Error("size");
  } finally { URL.revokeObjectURL(src); }
}
