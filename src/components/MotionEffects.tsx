"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

// GPT 动效方案落地：滚动进度条 + 按钮涟漪 + 切页淡入（不碰业务逻辑）
export default function MotionEffects() {
  const pathname = usePathname();
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    let frame = 0;
    function measure() {
      frame = 0;
      // Pinch zoom changes scale and must retain native panning.
      const normal = !viewport || Math.abs(viewport.scale - 1) < 0.01;
      const height = normal && viewport ? viewport.height : window.innerHeight;
      const top = normal && viewport ? viewport.offsetTop : 0;
      const gap = Math.max(0, window.innerHeight - height - top);
      const focused = document.activeElement;
      const keyboard = normal && window.innerHeight - height > 100 &&
        focused?.matches("textarea, input, [contenteditable=true]");
      root.style.setProperty("--visible-height", height + "px");
      root.style.setProperty("--visible-top", top + "px");
      root.style.setProperty("--bottom-gap", gap + "px");
      root.toggleAttribute("data-keyboard", !!keyboard);
      if (keyboard && focused?.id === "prompt-input") {
        const rect = focused.getBoundingClientRect();
        const bottom = top + height - 86;
        if (rect.bottom > bottom || rect.top < top + 56)
          window.scrollBy(0, rect.bottom - bottom);
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    schedule();
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.addEventListener("focusin", schedule);
    window.addEventListener("focusout", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.removeEventListener("focusin", schedule);
      window.removeEventListener("focusout", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
    };
  }, []);


  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = document.documentElement;
        const max = el.scrollHeight - el.clientHeight;
        setProgress(max > 0 ? Math.min(1, el.scrollTop / max) : 0);
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, [pathname]);

  useEffect(() => {
    const main = document.querySelector("main");
    if (main) {
      main.classList.remove("hm-page-enter");
      void (main as HTMLElement).offsetWidth;
      main.classList.add("hm-page-enter");
    }
  }, [pathname]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest("button, a");
      if (!target || (target as HTMLButtonElement).disabled) return;
      const rect = target.getBoundingClientRect();
      const ripple = document.createElement("span");
      ripple.className = "hm-ripple";
      const size = Math.max(rect.width, rect.height);
      ripple.style.width = ripple.style.height = `${size}px`;
      ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
      target.classList.add("hm-ripple-host");
      target.appendChild(ripple);
      setTimeout(() => ripple.remove(), 600);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  return (
    <div aria-hidden="true" className="fixed inset-x-0 top-0 z-[60] h-[3px] bg-transparent">
      <div className="h-full origin-left bg-[#007F62] transition-transform duration-100 ease-linear"
        style={{ transform: `scaleX(${progress})` }} />
    </div>
  );
}
