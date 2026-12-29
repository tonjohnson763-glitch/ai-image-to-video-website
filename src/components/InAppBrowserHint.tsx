"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { detectInAppBrowser, safeStorage, storageWarning, subscribeStorage } from "@/lib/browser-compat";

// WeChat / Douyin in-app webviews often block downloads, file pickers and
// payment jumps. Show a dismissible hint to open in a system browser.
export default function InAppBrowserHint() {
  const warning = useSyncExternalStore(subscribeStorage, storageWarning, () => "");
  const [kind, setKind] = useState<"wechat" | "douyin" | null>(null);
  useEffect(() => {
    const detected = detectInAppBrowser(navigator.userAgent);
    if (detected && safeStorage.get("kl-inapp-hint-dismissed") !== "1") {
      const frame = requestAnimationFrame(() => setKind(detected));
      return () => cancelAnimationFrame(frame);
    }
  }, []);
  return <>
    {warning && <div role="status" className="pointer-events-none fixed inset-x-3 bottom-20 z-[61] mx-auto w-fit max-w-[95vw] rounded bg-[#334764] px-3 py-1 text-sm text-white">{warning}</div>}
    {kind && (
    <div
      role="note"
      className="fixed inset-x-3 top-[calc(8px+env(safe-area-inset-top))] z-[60] mx-auto flex max-w-[560px] items-center gap-2 rounded-2xl border border-[#2A3A5C] bg-[#0F1A2E]/95 px-3 py-2 text-[13px] text-[#EFF4FF] shadow-2xl"
      style={{ WebkitBackdropFilter: "blur(8px)", backdropFilter: "blur(8px)" }}
    >
      <span className="flex-1">
        你正在{kind === "wechat" ? "微信" : "抖音"}内置浏览器打开，上传/下载/登录可能受限。点右上角「···」选择在浏览器打开，体验更完整。
      </span>
      <button
        type="button"
        aria-label="关闭提示"
        className="min-h-[44px] min-w-[44px] shrink-0 rounded-xl px-2 text-[#9FC7FF]"
        onClick={() => {
          safeStorage.set("kl-inapp-hint-dismissed", "1");
          setKind(null);
        }}
      >
        知道了
      </button>
    </div>
    )}
  </>;
}
