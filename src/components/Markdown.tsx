"use client";
import { copyText } from "@/lib/browser-compat";
import React, { useState } from "react";

// Safe Markdown subset renderer: builds React nodes only, never injects
// model-returned HTML/scripts. Supports headings, bold, inline code,
// lists, quotes, tables, fenced code blocks with copy.
function inline(text: string, key: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) return <strong key={`${key}-${i}`}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("`") && p.endsWith("`")) return <code key={`${key}-${i}`} className="rounded bg-white/10 px-1 py-0.5 text-[0.9em]">{p.slice(1, -1)}</code>;
    return <React.Fragment key={`${key}-${i}`}>{p}</React.Fragment>;
  });
}
function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="my-3 overflow-hidden rounded-xl border border-[#2F5D4F] bg-[#0F2D26]">
    <div className="flex justify-end border-b border-[#2F5D4F] px-3 py-1">
      <button type="button" className="min-h-8 text-xs text-[#A7C4B8] hover:text-[#E6F4EE]"
        onClick={async () => { if (await copyText(code)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }}>
        {copied ? "已复制" : "复制代码"}</button>
    </div>
    <pre className="overflow-x-auto p-3 text-sm leading-relaxed"><code>{code}</code></pre>
  </div>;
}
export default function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const buf: string[] = []; i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++; out.push(<CodeBlock key={out.length} code={buf.join("\n")} />); continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const rows: string[][] = [];
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      rows.push(cells(line)); i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(<div key={out.length} className="my-3 overflow-x-auto rounded-xl border border-[#2F5D4F]">
        <table className="w-full border-collapse text-sm">
          <thead><tr>{rows[0].map((c, j) => <th key={j} className="border-b border-[#2F5D4F] bg-[#173A31] px-3 py-2 text-left font-semibold">{inline(c, `th${j}`)}</th>)}</tr></thead>
          <tbody>{rows.slice(1).map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j} className="border-b border-[#2F5D4F]/50 px-3 py-2 align-top">{inline(c, `td${ri}-${j}`)}</td>)}</tr>)}</tbody>
        </table></div>); continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) { const Tag = (`h${Math.min(h[1].length + 1, 4)}`) as "h2" | "h3" | "h4";
      out.push(<Tag key={out.length} className="mb-2 mt-4 font-bold">{inline(h[2], `h${i}`)}</Tag>); i++; continue; }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.、]\s+/.test(line)) {
      const ordered = /^\s*\d+/.test(line); const items: string[] = [];
      while (i < lines.length && (/^\s*[-*]\s+/.test(lines[i]) || /^\s*\d+[.、]\s+/.test(lines[i])))
        items.push(lines[i++].replace(/^\s*(?:[-*]|\d+[.、])\s+/, ""));
      const List = ordered ? "ol" : "ul";
      out.push(<List key={out.length} className={`my-2 space-y-1 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>
        {items.map((it, j) => <li key={j}>{inline(it, `li${j}`)}</li>)}</List>); continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={out.length} className="my-3 border-l-2 border-[#83E3BF] pl-3 text-[#A7C4B8]">{inline(buf.join(" "), `q${i}`)}</blockquote>); continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf = [line]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*[-*]\s|\s*\d+[.、]\s|\s*>|\s*\|)/.test(lines[i])) buf.push(lines[i++]);
    out.push(<p key={out.length} className="my-2 whitespace-pre-wrap break-words">{inline(buf.join("\n"), `p${i}`)}</p>);
  }
  return <div className="text-base leading-[1.7]">{out}</div>;
}
