"use client";

import { useEffect, useRef } from "react";
import { trimExtras } from "@/lib/reference-draft";

function Thumbnail({ file }: { file: File }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (ref.current) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} alt={file.name} className="size-12 rounded object-cover" />;
}

export function ReferenceImages({ files, limit, blocked, change, notice }: {
  files: File[];
  limit: number;
  blocked: boolean;
  change: (files: File[]) => void;
  notice: (message: string) => void;
}) {
  function add(batch: File[]) {
    if (!batch.length || blocked) return;
    if (batch.some(f => !/^image\/(png|jpeg|webp)$/.test(f.type) || !f.size || f.size > 10 * 1024 ** 2)) {
      notice("本批未添加，请选择每张不超过 10MB 的 JPG、PNG 或 WebP");
      return;
    }
    const all = [...files, ...batch];
    const kept = trimExtras(all, limit);
    change(kept);
    notice(all.length > kept.length ? "已达上限，未添加最后 " + (all.length - kept.length) + " 张" : "");
  }
  const remaining = limit - 1 - files.length;
  return <section className="mt-2 text-xs text-[#B7D3C7]" aria-label="多参考图">
    <p>含主图最多 {limit} 张 · 多图仅供预览，收费待确认。首尾帧和多参考图不能同时使用。</p>
    <label className="inline-flex min-h-11 items-center underline has-disabled:opacity-50">
      {blocked ? "请等待图片处理完成或删除尾帧" : "＋ 还可添加 " + remaining + " 张"}
      <input className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/webp"
        disabled={blocked || remaining <= 0}
        onChange={e => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    </label>
    {files.map((file, i) => (
      <div key={i} className="flex items-center gap-2 py-1">
        <Thumbnail file={file} />
        <span className="min-w-0 flex-1 truncate">{i + 2}. {file.name}</span>
        <button type="button" className="size-11 disabled:opacity-30" disabled={!i}
          onClick={() => {
            const next = files.slice();
            next.splice(i - 1, 0, ...next.splice(i, 1));
            change(next);
          }}>前移</button>
        <button type="button" className="size-11" onClick={() => change(files.filter((_, j) => i !== j))}>删除</button>
      </div>
    ))}
  </section>;
}
