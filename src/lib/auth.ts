import {touchActivity} from '@/lib/activity';
// 账号系统：邮箱+密码，WebCrypto 原生实现（Workers 与 Node 双环境）。
// 密码：PBKDF2-SHA256 加盐哈希，绝不明文存储。
// 会话：随机 token 放 httpOnly cookie，数据库只存 token 的 SHA-256 哈希，30 天过期；
//       会话带 auth_version，改密/重置后版本+1 并删全部会话，旧 cookie 立即失效。
// 邮箱验证（24h）/找回密码（15min）：32 字节随机 token，库里只存 SHA-256，
//       一次性消费（POST 才消费，GET 页面不消费，防邮件扫描器预取）；
//       重发冷却 60s，验证 3封/小时、6封/天，找回 3封/小时、5封/天；
//       注册/找回统一 202 防枚举，登录统一 401，token 无效统一 400。
// 登录限流（D1/SQLite）：IP+邮箱失败阶梯 5次/15min→限30s、8次→5min、12次→15min，
//       blocked_until 期间不延长；另有 IP 维度计数（30次/15min→限15min）。
// Turnstile：配了 TURNSTILE_SECRET_KEY 才校验，未配代码就绪但不阻断登录。

import { roundCredits } from "@/lib/credits";
import { batchChanges, getDb, getDatabaseKind, runBatch } from "@/lib/db";
import { enqueueMail, mailSendStats, siteUrl, type MailPurpose } from "@/lib/mail";

export const SESSION_COOKIE = "i2v-session";
const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 100_000;
const VERIFY_TTL_MS = 24 * 3600_000;
const RESET_TTL_MS = 15 * 60_000;
const RESEND_COOLDOWN_MS = 60_000;

export interface AuthUser {
  id: string;
  email: string;
  credits: number;
  createdAt: string;
  emailVerified: boolean;
}

interface UserRow {
  id: string;
  email: string;
  disabled?: number;
  password_hash: string;
  salt: string;
  credits: number;
  created_at: string;
  email_verified_at?: string | null;
  auth_version?: number | null;
}

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function randomHex(byteLength: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(password), "PBKDF2", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex) as BufferSource, iterations: PBKDF2_ITERATIONS },
    key, 256,
  );
  return toHex(bits);
}

/** 恒定时间比较，避免时序侧信道。 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

/** AUTH-02: QQ 邮箱兼容。纯数字 QQ 号只提示补全 @qq.com，绝不静默改写。 */
export function qqEmailHint(email: string): string | null {
  const v = email.trim();
  if (/^\d{5,12}$/.test(v)) return `你输入的是 QQ 号，请补全为 ${v}@qq.com 再注册`;
  return null;
}
export function isQqEmail(email: string): boolean {
  return isValidEmail(email) && email.trim().toLowerCase().endsWith("@qq.com");
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id, email: row.email, credits: roundCredits(row.credits ?? 0),
    createdAt: row.created_at, emailVerified: Boolean(row.email_verified_at),
  };
}

// ---------- 结构迁移（懒执行，兼容旧库；正式迁移见 migrations/0007_auth_security.sql） ----------

let schemaReady: Promise<void> | null = null;
export function ensureAuthSchema(): Promise<void> {
  schemaReady ??= (async () => {
    const db = await getDb();
    if (!db || (await getDatabaseKind()) === "d1") return; // D1 schema changes are migration-only.
    const stmts = [
      "ALTER TABLE users ADD COLUMN email_verified_at TEXT",
      "ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1",
      "ALTER TABLE sessions ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1",
      `CREATE TABLE IF NOT EXISTS auth_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, purpose TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL,
        used_at TEXT, created_at TEXT NOT NULL)`,
      "CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, purpose, created_at)",
      `CREATE TABLE IF NOT EXISTS auth_rate_limits (
        key TEXT PRIMARY KEY, fail_count INTEGER NOT NULL DEFAULT 0,
        window_start TEXT NOT NULL, blocked_until TEXT, updated_at TEXT NOT NULL)`,
    ];
    for (const sql of stmts) {
      try { await db.prepare(sql).run(); } catch { /* 列/表已存在忽略 */ }
    }
  })();
  return schemaReady;
}

async function findUserByEmail(email: string): Promise<UserRow | null> {
  const db = await getDb();
  if (!db) return null;
  await ensureAuthSchema();
  return db
    .prepare("SELECT * FROM users WHERE email = ?")
    .bind(email)
    .first<UserRow>()
    .catch(() => null);
}

// ---------- Turnstile（有密钥才启用） ----------

export function turnstileSiteKey(): string {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || process.env.TURNSTILE_SITE_KEY?.trim() || "";
}

export async function verifyTurnstile(req: Request, token: unknown): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true; // 未配置不阻断，代码就绪待填密钥
  const reject = (reason: string) => {
    console.warn("Turnstile rejected", reason);
    return false;
  };
  if (typeof token !== "string" || !token.trim()) return reject("missing-token");
  try {
    const form = new FormData();
    form.set("secret", secret);
    form.set("response", token);
    const ip = clientIp(req);
    if (ip !== "unknown") form.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", body: form,
    });
    if (!res.ok) return reject("siteverify-http");
    const data = await res.json() as { success?: boolean; "error-codes"?: string[] };
    if (data.success === true) return true;
    const known = ["timeout-or-duplicate", "invalid-input-secret", "missing-input-secret",
      "invalid-input-response", "missing-input-response", "bad-request", "internal-error"];
    return reject(known.find((code) => data["error-codes"]?.includes(code)) ?? "unknown");
  } catch {
    return reject("siteverify-unavailable");
  }
}

export function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return xff || "unknown";
}

// ---------- 登录限流 ----------

interface RateRow { fail_count: number; window_start: string; blocked_until: string | null }

async function rateCheck(key: string): Promise<{ blocked: boolean; retryAfterSec: number }> {
  const db = await getDb();
  if (!db) return { blocked: false, retryAfterSec: 0 };
  await ensureAuthSchema();
  const row = await db.prepare(
    "SELECT fail_count,window_start,blocked_until FROM auth_rate_limits WHERE key=?",
  ).bind(key).first<RateRow>().catch(() => null);
  if (row?.blocked_until) {
    const until = Date.parse(row.blocked_until);
    if (until > Date.now()) {
      return { blocked: true, retryAfterSec: Math.ceil((until - Date.now()) / 1000) };
    }
  }
  return { blocked: false, retryAfterSec: 0 };
}

async function rateRecordFailure(
  key: string, thresholds: { count: number; blockSec: number }[],
): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await ensureAuthSchema();
  const now = Date.now();
  const row = await db.prepare(
    "SELECT fail_count,window_start,blocked_until FROM auth_rate_limits WHERE key=?",
  ).bind(key).first<RateRow>().catch(() => null);
  // 封锁期间不计数、不延长 blocked_until
  if (row?.blocked_until && Date.parse(row.blocked_until) > now) return;
  const windowMs = 15 * 60_000;
  let count = 1;
  let windowStart = now;
  if (row && now - Date.parse(row.window_start) < windowMs) {
    count = row.fail_count + 1;
    windowStart = Date.parse(row.window_start);
  }
  let blockedUntil: string | null = null;
  for (const t of thresholds) {
    if (count >= t.count) blockedUntil = new Date(now + t.blockSec * 1000).toISOString();
  }
  await db.prepare(
    `INSERT INTO auth_rate_limits (key,fail_count,window_start,blocked_until,updated_at)
     VALUES (?,?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET fail_count=excluded.fail_count,
       window_start=excluded.window_start, blocked_until=excluded.blocked_until,
       updated_at=excluded.updated_at`,
  ).bind(key, count, new Date(windowStart).toISOString(), blockedUntil, new Date(now).toISOString())
    .run().catch(() => {});
}

async function rateClear(key: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.prepare("DELETE FROM auth_rate_limits WHERE key=?").bind(key).run().catch(() => {});
}

export const LOGIN_TURNSTILE_AFTER_FAILURES = 3;

/** Recent failed logins for this ip+email pair (15-min window). */
export async function loginFailureCount(ip: string, email: string): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  await ensureAuthSchema();
  const { pair } = await loginKeys(ip, email);
  const row = await db.prepare(
    "SELECT fail_count,window_start,blocked_until FROM auth_rate_limits WHERE key=?",
  ).bind(pair).first<RateRow>().catch(() => null);
  if (!row || Date.now() - Date.parse(row.window_start) >= 15 * 60_000) return 0;
  return row.fail_count;
}

const LOGIN_THRESHOLDS = [
  { count: 5, blockSec: 30 },
  { count: 8, blockSec: 5 * 60 },
  { count: 12, blockSec: 15 * 60 },
];
const IP_THRESHOLDS = [{ count: 30, blockSec: 15 * 60 }];

async function loginKeys(ip: string, email: string): Promise<{ pair: string; ipKey: string }> {
  return {
    pair: `login:${await sha256Hex(`${ip}|${email}`)}`,
    ipKey: `login-ip:${await sha256Hex(ip)}`,
  };
}

// ---------- 注册 / 登录 ----------

/**
 * 注册：统一 202 防枚举（新邮箱/已注册/已验证响应一致），不再自动登录。
 * 新账号未验证，验证邮件入队；已注册未验证则按限额重发验证信。
 */
export async function registerUser(email: string, password: string): Promise<{ status: number; state: string }> {
  const db = await getDb();
  if (!db) return { status: 503, state: "no_db" };
  await ensureAuthSchema();
  const existing = await findUserByEmail(email);
  if (existing) {
    // Jordan 2027-01-01: already-verified email must say so, not claim a
    // code was sent. Resend already did this; register did not.
    if (existing.email_verified_at) return { status: 200, state: "verified" };
    const state = await issueTokenAndMail(existing, "verify").catch(() => "failed");
    return { status: 202, state: String(state) };
  }
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const user: UserRow = {
    id: crypto.randomUUID(), email, password_hash: passwordHash, salt,
    credits: 0, created_at: new Date().toISOString(),
    email_verified_at: null, auth_version: 1,
  };
  try {
    await db
      .prepare("INSERT INTO users (id,email,password_hash,salt,credits,created_at,email_verified_at,auth_version) VALUES (?,?,?,?,0,?,NULL,1)")
      .bind(user.id, user.email, passwordHash, salt, user.created_at)
      .run();
  } catch {
    return { status: 202, state: "accepted" }; // 并发撞唯一约束也统一 202
  }
  const state = await issueTokenAndMail(user, "verify").catch(() => "failed");
  return { status: 202, state: String(state) };
}

export async function loginUser(
  email: string, password: string, ip: string,
): Promise<{ user: AuthUser; version:number } | { error: string; status: number; retryAfterSec?: number }> {
  const db = await getDb();
  if (!db) return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  await ensureAuthSchema();
  const keys = await loginKeys(ip, email);
  for (const key of [keys.pair, keys.ipKey]) {
    const check = await rateCheck(key);
    if (check.blocked) {
      return {
        error: "尝试次数过多，请稍后再试", status: 429,
        retryAfterSec: check.retryAfterSec,
      };
    }
  }
  const row = await findUserByEmail(email);
  let ok = false;
  if (!row) {
    await hashPassword(password, "00".repeat(16)); // 抹平时间差，统一 401
  } else {
    ok = safeEqual(await hashPassword(password, row.salt), row.password_hash);
  }
  if (!ok || !row || row.disabled) {
    await rateRecordFailure(keys.pair, LOGIN_THRESHOLDS);
    await rateRecordFailure(keys.ipKey, IP_THRESHOLDS);
    return { error: "邮箱或密码错误", status: 401 };
  }
  await rateClear(keys.pair);
  return { user: toAuthUser(row),version:row.auth_version??1 };
}

// ---------- 验证 / 找回 token ----------

const MAIL_LIMITS: Record<MailPurpose, { perHour: number; perDay: number }> = {
  verify: { perHour: 3, perDay: 6 },
  reset: { perHour: 3, perDay: 5 },
};

/** 发 token 邮件；返回限额或邮件队列状态。 */
async function issueTokenAndMail(user: UserRow, purpose: MailPurpose) {
  const stats = await mailSendStats(user.email, purpose);
  const limits = MAIL_LIMITS[purpose];
  if (stats.lastAt && Date.now() - stats.lastAt < RESEND_COOLDOWN_MS) return "cooldown";
  if (stats.lastHour >= limits.perHour || stats.lastDay >= limits.perDay) return "limited";
  const db = await getDb();
  if (!db) return "no_db";
  await ensureAuthSchema();
  const token = randomHex(32);
  const ttl = purpose === "verify" ? VERIFY_TTL_MS : RESET_TTL_MS;
  const now = new Date();
  // Reset links: a new one invalidates older ones (security).
  // Verify links: keep older unexpired ones valid. Customers often click
  // the first mail after resending; invalidating it showed "link invalid"
  // and looked like the mail never arrived.
  if (purpose === "reset") {
    await db.prepare(
      "UPDATE auth_tokens SET used_at=? WHERE user_id=? AND purpose=? AND used_at IS NULL",
    ).bind(now.toISOString(), user.id, purpose).run().catch(() => {});
  }
  await db.prepare(
    "INSERT INTO auth_tokens (id,user_id,purpose,token_hash,expires_at,used_at,created_at) VALUES (?,?,?,?,?,NULL,?)",
  ).bind(
    crypto.randomUUID(), user.id, purpose, await sha256Hex(token),
    new Date(now.getTime() + ttl).toISOString(), now.toISOString(),
  ).run();
  // 6-digit code (primary flow): typed into the site to finish
  // registration, then the user logs in again. Stored hashed, 15-min TTL,
  // a new code invalidates older codes. The link stays as fallback.
  let code = "";
  if (purpose === "verify") {
    code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    await db.prepare(
      "UPDATE auth_tokens SET used_at=? WHERE user_id=? AND purpose='verify_code' AND used_at IS NULL",
    ).bind(now.toISOString(), user.id).run().catch(() => {});
    await db.prepare(
      "INSERT INTO auth_tokens (id,user_id,purpose,token_hash,expires_at,used_at,created_at) VALUES (?,?,?,?,?,NULL,?)",
    ).bind(
      crypto.randomUUID(), user.id, "verify_code",
      await sha256Hex(`${user.id}:${code}`),
      new Date(now.getTime() + 15 * 60_000).toISOString(), now.toISOString(),
    ).run();
  }
  const link = purpose === "verify"
    ? `${siteUrl()}/auth/verify?token=${token}`
    : `${siteUrl()}/auth/reset?token=${token}`;
  const subject = purpose === "verify" ? `【${code}】keylife 注册验证码` : "重置你的 keylife 密码";
  const body = purpose === "verify"
    ? `你好，\n\n你的 keylife 注册验证码是：${code}（15 分钟内有效）\n回到网站输入验证码，点击「完成注册」，然后重新登录账号。\n\n也可以点击链接验证邮箱（24 小时内有效）：\n${link}\n\n没找到这封邮件时，请查看垃圾箱/广告邮件文件夹。\n如果不是你本人注册，请忽略这封邮件。\nkeylife.cyou`
    : `你好，\n\n点击下面的链接重置密码（15 分钟内有效，只能用一次）：\n${link}\n\n如果不是你本人操作，请忽略这封邮件，你的密码不会改变。\nkeylife.cyou`;
  const action = purpose === "verify" ? "验证邮箱" : "重置密码";
  const html = `<div style="font-family:sans-serif;line-height:1.7;color:#132F2B">`
    + `<p>你好，</p>`
    + (purpose === "verify"
      ? `<p>你的 keylife 注册验证码是：</p><p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#007F62">${code}</p><p>回到网站输入验证码，点击「完成注册」，然后重新登录账号。验证码 15 分钟内有效。</p><p>也可以点击下面的按钮验证邮箱（24 小时内有效）：</p>`
      : `<p>点击下面的按钮${action}（15 分钟内有效）：</p>`)
    + `<p><a href="${link}" style="display:inline-block;background:#007F62;color:#fff;padding:12px 28px;border-radius:999px;text-decoration:none">${action}</a></p>`
    + `<p style="color:#5b7268;font-size:13px">按钮打不开时复制链接到浏览器：<br>${link}</p>`
    + (purpose === "verify" ? `<p style="color:#5b7268;font-size:13px">没找到这封邮件时，请查看垃圾箱/广告邮件文件夹。</p>` : "")
    + `<p style="color:#5b7268;font-size:13px">如果不是你本人操作，请忽略这封邮件。keylife.cyou</p></div>`;
  return (await enqueueMail(user.email, purpose, subject, body, html)).status;
}

export async function resendVerification(email: string) {
  const user = await findUserByEmail(email);
  if (!user) return "unknown";
  if (user.email_verified_at) return "verified";
  return issueTokenAndMail(user, "verify");
}

const CODE_THRESHOLDS = [{ count: 5, blockSec: 15 * 60 }];

/** 输入验证码完成注册：成功后标记已验证，前端引导重新登录。 */
export async function verifyEmailCode(
  email: string, code: string, ip: string,
): Promise<{ ok: true } | { error: string; status: number; retryAfterSec?: number }> {
  const db = await getDb();
  if (!db) return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  await ensureAuthSchema();
  const key = `verify-code:${await sha256Hex(`${ip}|${email}`)}`;
  const check = await rateCheck(key);
  if (check.blocked) {
    return { error: "尝试次数过多，请稍后再试", status: 429, retryAfterSec: check.retryAfterSec };
  }
  const fail = async () => {
    await rateRecordFailure(key, CODE_THRESHOLDS);
    return { error: "验证码错误或已过期，请重新获取", status: 400 } as const;
  };
  if (!/^\d{6}$/.test(code)) return fail();
  const user = await findUserByEmail(email).catch(() => null);
  if (!user || user.disabled) return fail();
  if (user.email_verified_at) return { ok: true };
  const row = await db.prepare(
    "SELECT id,user_id,expires_at,used_at FROM auth_tokens WHERE user_id=? AND purpose='verify_code' AND token_hash=?",
  ).bind(user.id, await sha256Hex(`${user.id}:${code}`)).first<TokenRow>().catch(() => null);
  if (!row || row.used_at || Date.parse(row.expires_at) <= Date.now()) return fail();
  const now = new Date().toISOString();
  const marker = `${now}#${randomHex(8)}`;
  let results: unknown[];
  try {
    results = await runBatch(db, [
      db.prepare("UPDATE auth_tokens SET used_at=? WHERE id=? AND used_at IS NULL")
        .bind(marker, row.id),
      db.prepare(
        `UPDATE users SET email_verified_at=? WHERE id=? AND email_verified_at IS NULL AND EXISTS(SELECT 1 FROM auth_tokens WHERE id=? AND used_at=?)`,
      ).bind(now, user.id, row.id, marker),
      db.prepare(
        "UPDATE auth_tokens SET used_at=? WHERE user_id=? AND purpose IN ('verify','verify_code') AND used_at IS NULL",
      ).bind(now, user.id),
    ]);
  } catch {
    return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  }
  if (batchChanges(results[0]) !== 1) return fail();
  await rateClear(key);
  return { ok: true };
}

/** 找回密码：统一 202。 */
export async function requestPasswordReset(email: string): Promise<void> {
  const user = await findUserByEmail(email).catch(() => null);
  if (user) await issueTokenAndMail(user, "reset").catch(() => {});
}

interface TokenRow { id: string; user_id: string; expires_at: string; used_at: string | null }

// Atomic token consumption: the token row and the account update commit
// in ONE batch/transaction. The account update is additionally guarded by
// a unique consume marker, so a racing second request (whose consume
// changes 0 rows) can never apply its own update. If the batch fails,
// nothing is consumed and the link stays usable.
async function consumeTokenAndApply(
  token: string, purpose: MailPurpose,
  apply: (marker: string, userId: string) => { sql: string; values: unknown[] }[],
): Promise<{ ok: true } | { error: string; status: number }> {
  const db = await getDb();
  if (!db) return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  await ensureAuthSchema();
  if (!/^[0-9a-f]{64}$/.test(token)) return { error: "链接无效或已过期，请重新申请", status: 400 };
  const row = await db.prepare(
    "SELECT id,user_id,expires_at,used_at FROM auth_tokens WHERE token_hash=? AND purpose=?",
  ).bind(await sha256Hex(token), purpose).first<TokenRow>().catch(() => null);
  if (!row || row.used_at || Date.parse(row.expires_at) <= Date.now()) {
    return { error: "链接无效或已过期，请重新申请", status: 400 };
  }
  const marker = `${new Date().toISOString()}#${randomHex(8)}`;
  const statements = [
    db.prepare("UPDATE auth_tokens SET used_at=? WHERE id=? AND used_at IS NULL")
      .bind(marker, row.id),
    ...apply(marker, row.user_id).map((a) => db.prepare(a.sql).bind(...a.values)),
  ];
  let results: unknown[];
  try {
    results = await runBatch(db, statements);
  } catch {
    return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  }
  if (batchChanges(results[0]) !== 1) {
    return { error: "链接无效或已过期，请重新申请", status: 400 };
  }
  return { ok: true };
}

const consumedGuard = "EXISTS(SELECT 1 FROM auth_tokens WHERE user_id=? AND used_at=?)";

/** POST 消费验证 token（GET 页面不消费，防扫描器预取）。 */
export async function verifyEmailToken(
  token: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const now = new Date().toISOString();
  return consumeTokenAndApply(token, "verify", (marker, userId) => [{
    sql: `UPDATE users SET email_verified_at=? WHERE id=? AND ${consumedGuard}`,
    values: [now, userId, userId, marker],
  }]);
}

async function setPasswordAndRevoke(userId: string, newPassword: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await ensureAuthSchema();
  const salt = randomHex(16);
  const hash = await hashPassword(newPassword, salt);
  await runBatch(db, [
    db.prepare("UPDATE users SET password_hash=?, salt=?, auth_version=COALESCE(auth_version,1)+1 WHERE id=?")
      .bind(hash, salt, userId),
    db.prepare("DELETE FROM sessions WHERE user_id=?").bind(userId),
    db.prepare("UPDATE auth_tokens SET used_at=? WHERE user_id=? AND used_at IS NULL")
      .bind(new Date().toISOString(), userId),
  ]);
}

/** POST 消费重置 token 并设新密码；吊销全部会话，不自动登录。 */
export async function resetPasswordWithToken(
  token: string, newPassword: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const salt = randomHex(16);
  const hash = await hashPassword(newPassword, salt);
  const now = new Date().toISOString();
  return consumeTokenAndApply(token, "reset", (marker, userId) => [
    {
      sql: `UPDATE users SET password_hash=?, salt=?, auth_version=COALESCE(auth_version,1)+1 WHERE id=? AND ${consumedGuard}`,
      values: [hash, salt, userId, userId, marker],
    },
    {
      sql: `DELETE FROM sessions WHERE user_id=? AND ${consumedGuard}`,
      values: [userId, userId, marker],
    },
    {
      sql: `UPDATE auth_tokens SET used_at=? WHERE user_id=? AND used_at IS NULL AND ${consumedGuard}`,
      values: [now, userId, userId, marker],
    },
  ]);
}

/** 登录态改密：验当前密码，成功后吊销全部会话（含当前），不自动登录。 */
export async function changePassword(
  userId: string, currentPassword: string, newPassword: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const db = await getDb();
  if (!db) return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  await ensureAuthSchema();
  const row = await db.prepare(
    "SELECT id,email,password_hash,salt,credits,created_at,email_verified_at,auth_version FROM users WHERE id=?",
  ).bind(userId).first<UserRow>().catch(() => null);
  if (!row || !safeEqual(await hashPassword(currentPassword, row.salt), row.password_hash)) {
    return { error: "当前密码错误", status: 401 };
  }
  await setPasswordAndRevoke(userId, newPassword);
  return { ok: true };
}

/** 自助注销：验密码后删个人数据并匿名化账号；积分流水/审计按财务留痕保留（不可删触发器）。 */
export async function deleteAccount(
  userId: string, password: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const db = await getDb();
  if (!db) return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  await ensureAuthSchema();
  const row = await db.prepare(
    "SELECT id,email,password_hash,salt,credits,frozen,created_at,email_verified_at,auth_version FROM users WHERE id=?",
  ).bind(userId).first<UserRow & { frozen?: number }>().catch(() => null);
  if (!row || !safeEqual(await hashPassword(password, row.salt), row.password_hash)) {
    return { error: "密码错误，未注销", status: 401 };
  }
  if ((row.frozen ?? 0) > 0) {
    return { error: "有进行中的任务冻结积分，完成或失败退款后再注销", status: 409 };
  }
  const tombstone = `deleted-${row.id}@deleted.invalid`;
  try {
    await runBatch(db, [
      db.prepare("INSERT INTO admin_audit(request_id,action,user_id,amount,reason,actor) VALUES(?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), "delete_account", row.id, null,
          "用户自助注销账号：个人数据删除、积分清零，积分流水与审计保留", "user"),
      db.prepare("DELETE FROM sessions WHERE user_id=?").bind(row.id),
      db.prepare("DELETE FROM auth_tokens WHERE user_id=?").bind(row.id),
      db.prepare("DELETE FROM canvas_projects WHERE user_id=?").bind(row.id),
      db.prepare("DELETE FROM generation_tasks WHERE user_id=?").bind(row.id),
      db.prepare("DELETE FROM image_tasks WHERE user_id=?").bind(row.id),
      db.prepare("DELETE FROM mail_jobs WHERE to_email=?").bind(row.email),
      db.prepare(`UPDATE users SET email=?, password_hash=?, salt=?, credits=0, frozen=0,
        disabled=1, email_verified_at=NULL, last_seen_at=NULL,
        auth_version=COALESCE(auth_version,1)+1 WHERE id=? AND password_hash=?`)
        .bind(tombstone, randomHex(32), randomHex(16), row.id, row.password_hash),
    ]);
  } catch {
    return { error: "注销失败，请稍后重试", status: 503 };
  }
  return { ok: true };
}

// ---------- 会话 ----------

/** 创建会话，返回明文 token（只进 cookie，库里存哈希 + auth_version）。 */
export async function createSession(userId: string,version?:number): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  await ensureAuthSchema();
  const user = await db.prepare("SELECT * FROM users WHERE id=?")
    .bind(userId).first<{ auth_version: number | null; disabled?: number }>().catch(() => null);
  if (!user || user.disabled) return null;
  const token = randomHex(32);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 3600 * 1000);
  const inserted=await db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at,auth_version) SELECT ?,id,?,?,auth_version FROM users WHERE id=? AND "+(user.disabled===undefined?"":"disabled=0 AND ")+"auth_version=? RETURNING user_id")
    .bind(await sha256Hex(token),expires.toISOString(),now.toISOString(),userId,version??user.auth_version??1).first();
  if(!inserted)return null;
  await touchActivity(userId);
  return token;
}

export async function destroySession(token: string | null): Promise<void> {
  if (!token) return;
  const db = await getDb();
  if (!db) return;
  await db
    .prepare("DELETE FROM sessions WHERE token_hash = ?")
    .bind(await sha256Hex(token))
    .run()
    .catch(() => {});
}

export function sessionCookieHeader(token: string): string {
  const maxAge = SESSION_DAYS * 24 * 3600;
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

export function readSessionToken(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=") || null;
  }
  return null;
}

/** 从请求 cookie 解析当前登录用户；未登录/过期/auth_version 不符返回 null。 */
export async function getCurrentUser(req: Request): Promise<AuthUser | null> {
  const token = readSessionToken(req);
  if (!token) return null;
  const db = await getDb();
  if (!db) return null;
  await ensureAuthSchema();
  const row = await db
    .prepare(
      `SELECT u.*
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?
         AND COALESCE(s.auth_version,1) = COALESCE(u.auth_version,1)`,
    )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<UserRow>()
    .catch(() => null);
  return row && !row.disabled ? toAuthUser(row) : null;
}

/**
 * 敏感操作门槛：真实付费模型生成/充值/API Key 等入口要求已验证邮箱。
 * 演示模式不拦（见各生成路由：仅真实模式调用本检查）。
 */
export function requireVerified(user: AuthUser | null): { error: string; status: number; code: string } | null {
  if (!user) return { error: "请先登录并验证邮箱后再使用真实模型", status: 401, code: "login_required" };
  if (!user.emailVerified) {
    return { error: "邮箱未验证：请先点验证邮件里的链接，再使用真实模型/付费功能", status: 403, code: "email_unverified" };
  }
  return null;
}
