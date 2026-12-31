"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function FallbackDialog({ label, close, children }: {
  label: string; close: () => void; children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const input = panel.current?.querySelector("textarea");
    if (input) { input.focus(); input.select(); }
    else panel.current?.querySelector("button")?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return createPortal(
    <div className="fixed inset-x-0 z-[120] flex items-center justify-center bg-black/70 p-3"
      style={{ top: "var(--visible-top)", height: "var(--visible-height)" }}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.stopPropagation(); close(); }
        if (e.key !== "Tab") return;
        const items = panel.current?.querySelectorAll<HTMLElement>("button:enabled, input:enabled, textarea:enabled");
        if (!items?.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
        if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
      }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={label}
        className="max-h-full w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl bg-[#0E2A24] text-[#EAF6F0]">
        {children}
      </div>
    </div>, document.body);
}

export function ManualCopy() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const show = (event: Event) => {
      const value = (event as CustomEvent).detail;
      if (typeof value === "string") setText(value);
    };
    window.addEventListener("keylife:manual-copy", show);
    return () => window.removeEventListener("keylife:manual-copy", show);
  }, []);
  if (text === null) return null;
  return <FallbackDialog label="手动复制" close={() => setText(null)}>
    <div className="p-4">
      <p>浏览器无法自动复制。请长按下方文字选择复制，或按 Ctrl+C / ⌘C。</p>
      <textarea aria-label="待复制内容" readOnly value={text} rows={6}
        className="my-3 w-full rounded-xl bg-[#14332B] p-3 text-base" onClick={(e) => e.currentTarget.select()} />
      <button className="min-h-11 w-full rounded-xl bg-[#007F62]" onClick={() => setText(null)}>关闭</button>
    </div>
  </FallbackDialog>;
}
