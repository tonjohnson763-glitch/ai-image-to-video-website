"use client";

import { useEffect, useState } from "react";
import type { Track } from "@/lib/audio-media";
import type { AudioHistory } from "@/lib/audio-history";

export function useHistory(version: number) {
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<AudioHistory>();
  const [notice, setNotice] = useState("正在读取账号和作品…");
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => setRevision(n => n + 1);
    window.addEventListener("focus", refresh);
    async function load() {
      try {
        const res = await fetch("/api/gen/audio/history?page=" + page, {
          cache: "no-store", signal: controller.signal,
        });
        const body = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setData(undefined);
          setNotice(res.status === 401 ? "登录后可查看余额和个人作品" : "账号和作品暂时无法读取");
          return;
        }
        setData(body);
        setNotice("");
      } catch {
        if (!controller.signal.aborted) {
          setData(undefined);
          setNotice("网络异常，请刷新重试");
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [page, revision, version]);
  function show(next: number) {
    setData(undefined);
    setNotice("正在读取账号和作品…");
    setPage(next);
    setRevision(n => n + 1);
  }
  return { data, notice, page, show };
}

export function Output({ tracks, transcript, assetId }: { tracks?: Track[]; transcript?: string; assetId?: string }) {
  return <div className="min-w-0 break-words">
    {transcript && <p className="mt-3 whitespace-pre-wrap rounded-xl bg-[#F3F9F6] p-3">{transcript}</p>}
    {assetId && <p className="mt-2 break-all">素材 ID · {assetId}</p>}
    {tracks?.map((track, i) => <div key={track.url} className="mt-3">
      <strong>{track.title || "音轨 " + (i + 1)}</strong>
      {track.clipId && <p className="break-all text-xs">音轨 ID · {track.clipId}</p>}
      <audio controls preload="none" src={track.url} className="my-2 w-full min-w-0" />
      <a download href={track.url} target="_blank" rel="noreferrer" className="inline-block py-2 text-[#007F62] underline">下载音频</a>
    </div>)}
  </div>;
}

export function History({ data, page, show }: ReturnType<typeof useHistory>) {
  return <section className="mt-8 border-t border-[#CEE4DA] pt-5 text-sm">
    <div className="flex items-center justify-between">
      <h2 className="text-lg font-bold">我的音频</h2>
      <button type="button" className="text-[#007F62]" onClick={() => show(page)}>刷新记录</button>
    </div>
    {data && !data.items.length && <p className="mt-4">{page ? "本页暂无记录" : "还没有音频作品"}</p>}
    {data?.items.map(item => <article key={item.id} className="mt-3 rounded-2xl border border-[#CEE4DA] bg-white p-4">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>{item.status}{item.refund && " · " + item.refund}</strong>
        <time dateTime={item.created}>{new Date(item.created).toLocaleString("zh-CN")}</time>
      </div>
      <p className="mt-1 text-[#4E6E62]">{item.model}
        {item.seconds ? " · " + item.seconds + " 秒" : item.target ? " · 目标 " + item.target + " 秒" : ""}
        {item.credits !== null && " · 扣除 " + item.credits + " 积分"}</p>
      <Output {...item} />
      {item.status === "生成中" && <button type="button" className="min-h-11 text-[#007F62]"
        onClick={async () => {
          await fetch("/api/gen/audio/status/" + encodeURIComponent(item.id), { cache: "no-store" }).catch(() => null);
          show(page);
        }}>查询进度</button>}
    </article>)}
    {(page > 0 || data?.more) && <div className="mt-4 flex justify-between">
      <button disabled={!page} onClick={() => show(page - 1)} className="disabled:opacity-40">上一页</button>
      第 {page + 1} 页
      <button disabled={!data?.more} onClick={() => show(page + 1)} className="disabled:opacity-40">下一页</button>
    </div>}
  </section>;
}
