"use client";

import { useEffect, useState } from "react";
import type { VideoModel } from "./public-models";

type Snapshot = {
  rows: Map<string, VideoModel>; demo: boolean;
  second: VideoModel[]; request: VideoModel[]; other: VideoModel[]; all: VideoModel[];
};
type Account = { id: string; emailVerified?: boolean } | null;

export function videoStatus(model: VideoModel | undefined, user: Account, data: Snapshot | null | undefined) {
  if (model?.unavailable) return "暂不可用";
  if (data === undefined) return "配置加载中";
  const row = model && data?.rows.get(model.id);
  if (!row || typeof row.enabled !== "boolean") return "配置加载失败";
  if (data?.demo) return model?.demoLabel ?? "演示模式";
  if (!user) return "登录后使用";
  if (!user.emailVerified) return "未验证邮箱";
  return row.enabled ? "可用" : "暂未开放";
}

export function useVideoMode(user: Account, resolved = true) {
  const owner = user?.id ?? null;
  const key = JSON.stringify([owner, user?.emailVerified]);
  const [state, setState] = useState<{ key: string; data?: Snapshot | null }>({ key });
  if (state.key !== key) setState({ key });
  useEffect(() => {
    if (!resolved) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 10000);
    fetch("/api/mode?scope=video", { cache: "no-store", signal })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const d = await response.json();
        if (d.videoUserId !== owner || ![d.videoModels, d.modelsSecond, d.modelsRequest].every(Array.isArray)) throw Error();
        const other = d.videoModels as VideoModel[];
        const second = d.modelsSecond as VideoModel[];
        const request = d.modelsRequest as VideoModel[];
        const all = [...other, ...second, ...request];
        const rows = new Map<string, VideoModel>();
        for (const row of all) rows.set(row.id, row);
        if (!signal.aborted) setState({ key, data: { rows, demo: d.videoDemo === true, second, request, other, all } });
      })
      .catch(() => { if (!signal.aborted || timedOut) setState({ key, data: null }); })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [key, owner, resolved]);
  const data = state.key === key ? state.data : undefined;
  return {
    snapshot: data,
    catalog: data?.all ?? [],
    secondModels: data?.second ?? [],
    requestModels: data?.request ?? [],
    otherModels: data?.other ?? [],
    status: (model?: VideoModel) => videoStatus(model, user, data),
    canSubmit: (model?: VideoModel) => videoStatus(model, user, data) === "可用",
    row: (id: string) => data?.rows.get(id),
    demo: data?.demo === true,
  };
}
