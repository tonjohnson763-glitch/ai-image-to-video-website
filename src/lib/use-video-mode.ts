"use client";

import { useEffect, useState } from "react";
import type { VideoModel } from "./models";
import { internalModelCandidates } from "./public-model.ts";

type Row = {
  id: string;
  enabled: boolean;
  upstreamUnavailable?: boolean;
  credits5s?: number;
  testSpec?: { resolution: string; aspect: string; duration: number };
};
type Snapshot = { rows: Map<string, Row>; demo: boolean };
type Account = { id: string; emailVerified?: boolean } | null;

export function videoStatus(model: VideoModel | undefined, user: Account, data: Snapshot | null | undefined) {
  if (model?.unavailable) return "暂不可用";
  if (data === undefined) return "配置加载中";
  const row = model && data?.rows.get(model.id);
  if (!row || typeof row.enabled !== "boolean") return "配置加载失败";
  if (row.upstreamUnavailable) return "暂不可用";
  if (data?.demo) return model?.provider === "wan" ? "演示模式" : "暂未开放";
  if (!user) return "登录后使用";
  if (!user.emailVerified) return "未验证邮箱";
  return row.enabled ? "可用" : "暂未开放";
}

export function useVideoMode(user: Account, resolved = true) {
  const owner = user?.id ?? null;
  const key = JSON.stringify([owner, user?.emailVerified]);
  const [state, setState] = useState<{ key: string; data?: Snapshot | null }>({ key });
  // Invalidate synchronously, including A → guest → A before a response arrives.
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
        const rows = new Map<string, Row>();
        for (const row of [...d.videoModels, ...d.modelsSecond, ...d.modelsRequest]) { rows.set(row.id, row); for (const c of (typeof internalModelCandidates === "function" ? internalModelCandidates(row.id) : [])) rows.set(c, row); }
        if (!signal.aborted) setState({ key, data: { rows, demo: d.videoDemo === true } });
      })
      .catch(() => { if (!signal.aborted || timedOut) setState({ key, data: null }); })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [key, owner, resolved]);
  const data = state.key === key ? state.data : undefined;
  return {
    snapshot: data,
    status: (model?: VideoModel) => videoStatus(model, user, data),
    canSubmit: (model?: VideoModel) => videoStatus(model, user, data) === "可用",
    row: (id: string) => data?.rows.get(id),
    demo: data?.demo === true,
  };
}
