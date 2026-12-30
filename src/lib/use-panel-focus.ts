import { useEffect } from "react";

// The owning page handles dismissal. Capture the opener before React removes
// the panel and changes aria-expanded, then restore it after Escape commits.
export function usePanelFocus(
  key: unknown,
  selector: string,
  triggerSelector?: string,
) {
  useEffect(() => {
    if (!key) return;
    const panel = document.querySelector<HTMLElement>(selector);
    if (!panel) return;
    const opener = triggerSelector
      ? document.querySelector<HTMLElement>(triggerSelector)
      : document.activeElement;
    const controls = () => Array.from(panel.querySelectorAll<HTMLElement>(
      'button,input,textarea,select,a[href],[tabindex]',
    )).filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length);
    controls()[0]?.focus({ preventScroll: true });

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        requestAnimationFrame(() => {
          // The mobile action bar remounts only after the picker closes.
          const target = opener?.isConnected ? opener : triggerSelector
            ? document.querySelector(triggerSelector) : null;
          if (target instanceof HTMLElement) target.focus({ preventScroll: true });
        });
        return;
      }
      if (event.key !== "Tab") return;
      const items = controls();
      const index = items.findIndex(el => el === document.activeElement);
      if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
        event.preventDefault();
        items[event.shiftKey ? items.length - 1 : 0]?.focus();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [key, selector, triggerSelector]);
}
