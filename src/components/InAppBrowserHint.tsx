"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { type InAppBrowser, detectInAppBrowser, safeStorage, storageWarning, subscribeStorage } from "@/lib/browser-compat";

// WeChat / QQ / Douyin in-app webviews often block downloads, file pickers and
// payment jumps. Show a dismissible hint to open in a system browser.
export default function InAppBrowserHint() {
  const warning = useSyncExternalStore(subscribeStorage, storageWarning, () => "");
  const [kind, setKind] = useState<InAppBrowser>(null);
  useEffect(() => {
    const detected = detectInAppBrowser(navigator.userAgent);
    if (detected && safeStorage.get("kl-inapp-hint-dismissed") !== "1") {
      const frame = requestAnimationFrame(() => setKind(detected));
      return () => cancelAnimationFrame(frame);
    }
  }, []);
  return <>
    {warning && <div role="status" className="pointer-events-none fixed inset-x-3 bottom-20 z-[61] mx-auto w-fit max-w-[95vw] rounded bg-[#2F5D4F] px-3 py-1 text-sm text-white">{warning}</div>}
    {kind && (
    <div
      role="note"
      className="fixed inset-x-3 top-[calc(8px+env(safe-area-inset-top))] z-[60] mx-auto flex max-w-[560px] items-center gap-2 rounded-2xl border border-[#2A5246] bg-[#122E27]/95 px-3 py-2 text-[13px] text-[#E6F4EE] shadow-2xl backdrop-blur"
    >
      <span className="flex-1">
        你正在{kind === "wechat" ? "微信" : kind === "qq" ? "QQ" : "抖音"}内置浏览器打开，上传/下载/登录可能受限。请点右上角菜单，选择「在浏览器中打开」，或复制链接到系统浏览器。
      </span>
      <button
        type="button"
        aria-label="关闭提示"
        className="min-h-[44px] min-w-[44px] shrink-0 rounded-xl px-2 text-[#83E3BF]"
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
