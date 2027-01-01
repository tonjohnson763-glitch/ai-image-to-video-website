// 热门提示词实时同步：从 GitHub apimodels/muse-video-prompts 拉取 data/prompts.json 写入 D1/SQLite hot_prompts。
// 机制：/api/hot-prompts 访问时检查上次同步时间，超过 6 小时才拉 GitHub（不每次访问都打），
// 同步失败静默回退现有数据。署名规范：每条保留原作者与原帖链接，标题/分类 CC BY 4.0 署名 apimodels.app，
// 提示词截断 500 字；新条目封面只用上游外链（pbs.twimg.com），不自托管无授权图片。
// 已有精选 12 条（rank 1-12）保留原 rank 与自托管封面，同步只更新其标题/分类/作者/原帖；
// 其余条目按原帖日期倒序排 rank 13 起。命中内容审核的条目不入库展示（enabled=0）。

import { getDb } from "@/lib/db";
import { HOT_PROMPTS_FALLBACK } from "@/lib/hot-prompts";
import { moderatePrompt } from "@/lib/moderation";

const SOURCE_URL =
  "https://raw.githubusercontent.com/apimodels/muse-video-prompts/main/data/prompts.json";
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
const CURATED_CODES = new Set(HOT_PROMPTS_FALLBACK.map((h) => h.code));

interface UpstreamItem {
  id?: string;
  title_zh?: string;
  title_en?: string;
  category_zh?: string;
  category_en?: string;
  author?: string;
  url?: string;
  date?: string;
  poster_url?: string | null;
  text?: string;
}

export interface HotSyncResult {
  synced: boolean;
  total: number;
  added: number;
  blocked: number;
  lastSyncAt: string | null;
}

async function ensureSyncTable(db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS hot_prompts_sync (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_sync_at TEXT,
        total INTEGER NOT NULL DEFAULT 0
      )`,
    )
    .run();
  try {
    await db
      .prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_hot_prompts_code ON hot_prompts(code)")
      .run();
  } catch {
    // 旧库 code 有重复时建不了唯一索引，下面 upsert 改走先查后写兜底
  }
}

export async function syncHotPromptsIfStale(
  force = false,
  defer?: (task: () => Promise<void>) => void,
): Promise<HotSyncResult> {
  const result: HotSyncResult = { synced: false, total: 0, added: 0, blocked: 0, lastSyncAt: null };
  try {
    const db = await getDb();
    if (!db) return result;
    if (!defer) await ensureSyncTable(db);
    const state = await db
      .prepare("SELECT last_sync_at, total FROM hot_prompts_sync WHERE id = 1")
      .first<{ last_sync_at: string | null; total: number }>().catch(() => null);
    result.lastSyncAt = state?.last_sync_at ?? null;
    result.total = state?.total ?? 0;
    const last = state?.last_sync_at ? Date.parse(state.last_sync_at) : 0;
    if (!force && last && Date.now() - last < SYNC_INTERVAL_MS) return result;

    if (defer) {
      // Recheck freshness in case another request already finished syncing.
      defer(async () => { await syncHotPromptsIfStale(); });
      return result;
    }

    const res = await fetch(SOURCE_URL, {
      headers: { "user-agent": "keylife.cyou hot-prompts sync" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return result;
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data) || data.length === 0) return result;
    const items = (data as UpstreamItem[]).filter(
      (i) => i.id && (i.title_zh || i.title_en) && i.text,
    );
    if (items.length === 0) return result;

    const existing = await db
      .prepare("SELECT code FROM hot_prompts WHERE code IS NOT NULL")
      .all<{ code: string }>();
    const existingCodes = new Set((existing.results ?? []).map((r) => r.code));

    const rest = items
      .filter((i) => !CURATED_CODES.has(i.id!))
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    const rankByCode = new Map<string, number>();
    HOT_PROMPTS_FALLBACK.forEach((h) => rankByCode.set(h.code, h.rank));
    rest.forEach((i, idx) => rankByCode.set(i.id!, HOT_PROMPTS_FALLBACK.length + idx + 1));

    for (const item of items) {
      const code = item.id!;
      const curated = CURATED_CODES.has(code);
      const fallback = HOT_PROMPTS_FALLBACK.find((h) => h.code === code);
      const prompt = (item.text ?? "").slice(0, 5000);
      const blocked = moderatePrompt(`${item.title_zh ?? ""} ${prompt}`).blocked;
      if (blocked) result.blocked += 1;
      const poster = curated
        ? (fallback?.posterUrl ?? "")
        : item.poster_url && item.poster_url.startsWith("https://")
          ? item.poster_url
          : "";
      const values = [
        rankByCode.get(code) ?? 999,
        item.title_zh || item.title_en || code,
        item.category_zh || item.category_en || "视频提示词",
        curated ? (fallback?.prompt ?? prompt) : prompt,
        "GitHub热门",
        fallback?.uses ?? 0,
        "seedance-2.5",
        fallback?.duration ?? 10,
        fallback?.aspect ?? "9:16",
        "",
        blocked ? 0 : 1,
        item.author ?? fallback?.author ?? "",
        item.url ?? fallback?.sourceUrl ?? "",
        poster,
        code,
      ];
      if (existingCodes.has(code)) {
        await db
          .prepare(
            `UPDATE hot_prompts SET rank=?,title=?,category=?,prompt=?,tag=?,model_id=?,
             duration=?,aspect=?,camera=?,enabled=?,author=?,source_url=?,poster_url=?
             WHERE code=?`,
          )
          .bind(
            values[0], values[1], values[2], values[3], values[4], values[6], values[7],
            values[8], values[9], values[10], values[11], values[12], values[13], code,
          )
          .run();
      } else {
        await db
          .prepare(
            `INSERT INTO hot_prompts
             (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(...values)
          .run();
        result.added += 1;
      }
    }

    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO hot_prompts_sync (id,last_sync_at,total) VALUES (1,?,?)
         ON CONFLICT(id) DO UPDATE SET last_sync_at=excluded.last_sync_at, total=excluded.total`,
      )
      .bind(now, items.length)
      .run();
    result.synced = true;
    result.total = items.length;
    result.lastSyncAt = now;
    return result;
  } catch (err) {
    // 拉取/写入失败：回退现有数据，不影响首页
    console.error("hot-prompts sync failed:", err instanceof Error ? err.message : err);
    return result;
  }
}
