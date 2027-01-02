"use client";

// Root-layout crash fallback. Must render its own <html>/<body> and cannot
// rely on layout, globals or navigation. No error details are shown.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#F3F9F6", color: "#132F2B" }}>
        <main style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 28, margin: "0 0 12px" }}>页面暂时无法加载</h1>
          <p style={{ margin: "0 0 24px", opacity: 0.7 }}>请重试，或刷新页面后重新开始。</p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center" }}>
            <button type="button" onClick={() => reset()} style={{ border: 0, borderRadius: 999, padding: "10px 20px", background: "#132F2B", color: "#fff", fontWeight: 600, cursor: "pointer" }}>重试</button>
            {/* A root layout failure needs a full document navigation, even if the router failed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ borderRadius: 999, padding: "10px 20px", border: "1px solid rgba(19,47,43,.25)", color: "#132F2B", fontWeight: 600, textDecoration: "none" }}>回到首页</a>
          </div>
        </main>
      </body>
    </html>
  );
}
