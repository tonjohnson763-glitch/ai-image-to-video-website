"use client";
import { useEffect, useRef, useState } from "react";

// In-page fullscreen preview: image (wheel / double-click zoom) or
// video (native controls). Esc or backdrop click closes; never
// navigates away from the page.
export type LightboxMedia = { kind: "image" | "video"; src: string; alt?: string };

export default function Lightbox({ media, onClose }: { media: LightboxMedia; onClose: () => void }) {
  const [scale, setScale] = useState(1);
  const pinch = useRef<{ d: number; s: number } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-label="放大预览" onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4">
      <button type="button" aria-label="关闭预览" onClick={onClose}
        className="absolute right-4 top-4 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/15 text-xl text-white hover:bg-white/30">✕</button>
      {media.kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={media.src} alt={media.alt ?? "预览图"}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={() => setScale((s) => (s > 1 ? 1 : 2))}
          onWheel={(e) => setScale((s) => Math.min(4, Math.max(1, s - Math.sign(e.deltaY) * 0.25)))}
          onTouchStart={(e) => { if (e.touches.length === 2) pinch.current = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), s: scale }; }}
          onTouchMove={(e) => { if (e.touches.length === 2 && pinch.current) { const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); setScale(Math.min(4, Math.max(1, pinch.current.s * d / pinch.current.d))); } }}
          onTouchEnd={() => { pinch.current = null; }}
          style={{ transform: `scale(${scale})` }}
          className="max-h-[92vh] max-w-full cursor-zoom-in object-contain transition-transform" />
      ) : (
        <video src={media.src} controls autoPlay playsInline
          onClick={(e) => e.stopPropagation()}
          className="max-h-[92vh] max-w-full" />
      )}
      {media.kind === "image" && (
        <p className="absolute bottom-4 left-1/2 -translate-x-1/2 text-xs text-[#C4DCD2]">滚轮/双击/双指缩放 · 点空白或按 Esc 关闭</p>
      )}
    </div>
  );
}
