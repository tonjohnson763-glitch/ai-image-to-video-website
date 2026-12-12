// 账号系统：邮箱+密码，WebCrypto 原生实现（Workers 与 Node 双环境）。
// 密码：PBKDF2-SHA256 加盐哈希，绝不明文存储。
// 会话：随机 token 放 httpOnly cookie，数据库只存 token 的 SHA-256 哈希，30 天过期。

import { getDb } from "@/lib/db";

export const SESSION_COOKIE = "i2v-session";
const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 100_000;

export interface AuthUser {
  id: string;
  email: string;
  credits: number;
  createdAt: string;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  salt: string;
  credits: number;
  created_at: string;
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

function toAuthUser(row: UserRow): AuthUser {
  return { id: row.id, email: row.email, credits: row.credits ?? 0, createdAt: row.created_at };
}

export async function registerUser(
  email: string, password: string,
): Promise<{ user: AuthUser } | { error: string; status: number }> {
  const db = await getDb();
  if (!db) return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  const existing = await db
    .prepare("SELECT id FROM users WHERE email = ?")
    .bind(email)
    .first<{ id: string }>();
  if (existing) return { error: "这个邮箱已经注册过了，请直接登录", status: 409 };
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const user: AuthUser = {
    id: crypto.randomUUID(), email, credits: 0, createdAt: new Date().toISOString(),
  };
  try {
    await db
      .prepare("INSERT INTO users (id,email,password_hash,salt,credits,created_at) VALUES (?,?,?,?,0,?)")
      .bind(user.id, user.email, passwordHash, salt, user.createdAt)
      .run();
  } catch {
    // 并发注册撞唯一约束
    return { error: "这个邮箱已经注册过了，请直接登录", status: 409 };
  }
  return { user };
}

export async function loginUser(
  email: string, password: string,
): Promise<{ user: AuthUser } | { error: string; status: number }> {
  const db = await getDb();
  if (!db) return { error: "账号服务暂不可用，请稍后重试", status: 503 };
  const row = await db
    .prepare("SELECT id,email,password_hash,salt,credits,created_at FROM users WHERE email = ?")
    .bind(email)
    .first<UserRow>();
  if (!row) {
    // 统一提示，不泄露邮箱是否存在；仍跑一次哈希抹平响应时间差
    await hashPassword(password, "00".repeat(16));
    return { error: "邮箱或密码错误", status: 401 };
  }
  const hash = await hashPassword(password, row.salt);
  if (!safeEqual(hash, row.password_hash)) {
    return { error: "邮箱或密码错误", status: 401 };
  }
  return { user: toAuthUser(row) };
}

/** 创建会话，返回明文 token（只进 cookie，库里存哈希）。 */
export async function createSession(userId: string): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const token = randomHex(32);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 3600 * 1000);
  await db
    .prepare("INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)")
    .bind(await sha256Hex(token), userId, expires.toISOString(), now.toISOString())
    .run();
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

/** 从请求 cookie 解析当前登录用户；未登录/过期返回 null。 */
export async function getCurrentUser(req: Request): Promise<AuthUser | null> {
  const token = readSessionToken(req);
  if (!token) return null;
  const db = await getDb();
  if (!db) return null;
  const row = await db
    .prepare(
      `SELECT u.id,u.email,u.password_hash,u.salt,u.credits,u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<UserRow>()
    .catch(() => null);
  return row ? toAuthUser(row) : null;
}
