// DeepSeek API 客户端（中医药科普问答）。
// 密钥走 env DEEPSEEK_API_KEY（Cloudflare Secret / 本地 .env.local），绝不写进仓库。
// 模型默认 deepseek-flash（便宜快），可用 env DEEPSEEK_MODEL 覆盖（如 deepseek-v4-pro）。
// 没配密钥时 isDeepSeekConfigured() 为 false，问答接口返回演示模式提示。

const BASE = "https://api.deepseek.com";

export function isDeepSeekConfigured(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim());
}

export class DeepSeekError extends Error {
  httpStatus: number;
  constructor(message: string, httpStatus: number) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

const SYSTEM_PROMPT = `你是中医药科普助手，只提供中医药与健康信息科普。
规则：
- 不做诊断、不开方、不推荐具体药物和剂量，不保证疗效；区分传统中医理论与现代医学证据，客观中立。
- 回答通俗易懂，结构清晰，控制在 600 字以内。
- 若用户描述危险症状（胸痛、呕血、黑便、呼吸困难、持续呕吐、明显消瘦、吞咽困难、意识异常等），立即提示尽快就医或拨打急救电话，不展开科普。
- 若用户要求确诊或开药，礼貌拒绝并引导线下就医。
- 每条回答末尾加：「以上为中医药健康科普信息，不能替代医生面诊；如有不适请及时就医。」`;

export async function askDeepSeek(question: string): Promise<string> {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) throw new DeepSeekError("DeepSeek 接口未配置密钥", 401);
  const model = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-flash";
  let res: Response;
  try {
    res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: question },
        ],
        max_tokens: 1200,
        temperature: 0.5,
      }),
    });
  } catch {
    throw new DeepSeekError("连不上 DeepSeek 接口服务，请稍后重试", 503);
  }
  const body = (await res.json().catch(() => ({}))) as {
    choices?: { message?: { content?: string } }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    if (res.status === 401) throw new DeepSeekError("DeepSeek 密钥无效，请检查 Cloudflare Secret 里的 DEEPSEEK_API_KEY", 401);
    if (res.status === 402) throw new DeepSeekError("DeepSeek 余额不足，请先到平台充值", 402);
    if (res.status === 429) throw new DeepSeekError("问答太频繁，请稍等一会儿再试", 429);
    throw new DeepSeekError(body.error?.message || "DeepSeek 接口调用失败", res.status >= 500 ? 502 : res.status);
  }
  const answer = body.choices?.[0]?.message?.content?.trim();
  if (!answer) throw new DeepSeekError("DeepSeek 返回为空，请重试", 502);
  return answer;
}

// ── 助手页通用对话（keylife 提示词助手）──
// deepThink=true 用 deepseek-v4-pro（更强更慢），否则 deepseek-flash。
export type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

const ASSISTANT_SYSTEM = `你是 keylife 的 AI 创作助手，帮用户写图片/视频生成提示词、短剧脚本、带货文案和舞蹈视频创意。
规则：用用户提问的语言回答；给提示词时直接给可复制的成品，结构清晰；不编造不存在的功能；回答简洁实用。`;

export async function chatDeepSeek(
  messages: ChatMsg[],
  opts: { deepThink?: boolean; system?: string } = {},
): Promise<{ text: string; model: string }> {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) throw new DeepSeekError("DeepSeek 接口未配置密钥", 401);
  const model = opts.deepThink
    ? "deepseek-v4-pro"
    : process.env.DEEPSEEK_MODEL?.trim() || "deepseek-flash";
  const system = opts.system?.trim()
    ? `${ASSISTANT_SYSTEM}\n\n【当前 Skill 设定】\n${opts.system.trim().slice(0, 4000)}`
    : ASSISTANT_SYSTEM;
  let res: Response;
  try {
    res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: system }, ...messages.slice(-12)],
        max_tokens: 2000,
        temperature: 0.7,
      }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new DeepSeekError("连不上 DeepSeek 接口服务，请稍后重试", 503);
  }
  const body = (await res.json().catch(() => ({}))) as {
    choices?: { message?: { content?: string } }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    if (res.status === 401) throw new DeepSeekError("DeepSeek 密钥无效，请检查 Cloudflare Secret 里的 DEEPSEEK_API_KEY", 401);
    if (res.status === 402) throw new DeepSeekError("DeepSeek 余额不足，请先到平台充值", 402);
    if (res.status === 429) throw new DeepSeekError("问答太频繁，请稍等一会儿再试", 429);
    throw new DeepSeekError(body.error?.message || "DeepSeek 接口调用失败", res.status >= 500 ? 502 : res.status);
  }
  const text = body.choices?.[0]?.message?.content?.trim();
  if (!text) throw new DeepSeekError("DeepSeek 返回为空，请重试", 502);
  return { text, model };
}
