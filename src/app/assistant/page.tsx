"use client";
import { useEffect, useRef, useState} from "react";

// 助手页：参照 Jordan 提供的 DeepSeek App 截图布局（纯黑、居中问候、底部大圆角输入框），
// 只借鉴通用布局模式，不使用其品牌 logo/商标。本地模板生成，不调外部接口。
const TYPES = [
{ id: "dance", label: "舞蹈视频", icon: "💃", hint: "黑长发女孩穿酒红丝绒裙在夜景阳台", tpl: (s: string) => `${s}随着轻快节奏自然律动，肩膀手臂动作流畅，发丝轻轻摆动，表情放松微笑，背景保持不变，镜头缓慢推进，竖屏 9:16，画面稳定清晰`},
{ id: "commerce", label: "带货产品", icon: "🛍️", hint: "一瓶香水在晨光窗台", tpl: (s: string) => `${s}在干净台面上缓慢旋转展示，表面光泽流动，双手自然拿起使用，背景简洁明亮，突出质感细节，镜头环绕特写`},
{ id: "drama", label: "短剧分镜", icon: "🎬", hint: "女主推开木门走进烛光摇曳的阁楼", tpl: (s: string) => `${s}，电影感光影，人物表情细腻，动作连贯，背景有纵深层次，镜头缓慢推进，音画同步，台词清晰`},
{ id: "landscape", label: "风景氛围", icon: "🌄", hint: "清晨云海之上的山间小屋", tpl: (s: string) => `${s}，云雾缓缓流动，阳光洒下光束，远景层层叠叠，画面宁静辽阔，镜头缓慢拉远`},
{ id: "image", label: "文生图", icon: "🖼️", hint: "雨夜霓虹街道上的撑伞少女", tpl: (s: string) => `${s}，主体清晰，构图讲究，柔和光线，胶片颗粒，浅景深，高细节`},
];

const MODES = [
{ id: "text", label: "文字生成", icon: "✎"},
{ id: "image", label: "图片生成", icon: "🖼️"},
{ id: "video", label: "视频生成", icon: "🎬"},
] as const;
type Mode = (typeof MODES)[number]["id"];

type Msg = { id?: string; role: "user" | "ai"; text: string; typeLabel?: string; mode?: Mode;
images?: string[]; videoUrl?: string; progress?: number; demo?: boolean; attachName?: string};
type Session = { id: string; title: string; msgs: Msg[]; updated: number; mode?: Mode};

const LS_KEY = "assistant-sessions-v1";
const LS_SKILL = "assistant-skills-v1";
type Skill = { id: string; name: string; content: string };
const PRESET_SKILLS: Skill[] = [
{ id: "preset-dance", name: "舞蹈提示词", content: "你专写舞蹈视频生成提示词：先写人物与服装，再写动作分段（开场/中段/结尾定格）、表情、发丝与裙摆动态、背景、运镜、竖屏9:16。只输出一条可直接复制的提示词。" },
{ id: "preset-commerce", name: "带货脚本", content: "你专写带货短视频脚本：3秒钩子开场、痛点、产品展示动作、卖点特写、结尾行动号召。输出分镜表（时间/画面/台词/字幕），口语化、不夸大功效。" },
{ id: "preset-drama", name: "短剧分镜", content: "你专写短剧分镜提示词：每镜写景别、人物动作表情、台词、光影氛围、运镜，音画同步。输出编号分镜列表，每条可直接用于视频生成。" },
];
function loadSkills(): Skill[] {
try {
const raw = localStorage.getItem(LS_SKILL);
if (!raw) return PRESET_SKILLS;
const arr = JSON.parse(raw);
return Array.isArray(arr) && arr.length ? arr : PRESET_SKILLS;
} catch { return PRESET_SKILLS; }
}
const now = () => Date.now();

function loadSessions(): Session[] {
try {
const raw = localStorage.getItem(LS_KEY);
if (!raw) return [];
const arr = JSON.parse(raw);
return Array.isArray(arr)? arr: [];
} catch { return [];}
}

export default function AssistantPage() {
const [sessions, setSessions] = useState<Session[]>([]);
const [activeId, setActiveId] = useState<string | null>(null);
const [type, setType] = useState("dance");
const [mode, setMode] = useState<Mode>("text");
const [deepThink, setDeepThink] = useState(false);
const [smartSearch, setSmartSearch] = useState(false);
const [soundOn, setSoundOn] = useState(false);
const [plusOpen, setPlusOpen] = useState(false);
const [listening, setListening] = useState(false);
const [voiceTip, setVoiceTip] = useState("");
const [input, setInput] = useState("");
const [sidebarOpen, setSidebarOpen] = useState(false);
const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
const [skills, setSkills] = useState<Skill[]>(PRESET_SKILLS);
const [activeSkillId, setActiveSkillId] = useState<string | null>(null);
const [skillEditor, setSkillEditor] = useState<Skill | null>(null);
const [sending, setSending] = useState(false);
const [providers, setProviders] = useState<Record<string, boolean>>({});
const [videoModel, setVideoModel] = useState("seedance-2.5");
const [duration, setDuration] = useState(5);
const [aspect, setAspect] = useState("9:16");
const [speed, setSpeed] = useState<"relax" | "fast">("relax");
const [attach, setAttach] = useState<File | null>(null);
const [attachUrl, setAttachUrl] = useState("");
const uploadRef = useRef<HTMLInputElement>(null);
const sessionsRef = useRef<Session[]>([]);
const msgSeq = useRef(0);
const importRef = useRef<HTMLInputElement>(null);
const scrollRef = useRef<HTMLDivElement>(null);
const inputRef = useRef<HTMLTextAreaElement>(null);

useEffect(() => { fetch("/api/mode").then((r) => r.json()).then((d) => setProviders(d.providers ?? {})).catch(() => {}); }, []);
useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
useEffect(() => {
const t = setTimeout(() => {
const s = loadSessions();
setSessions(s);
setSkills(loadSkills());
if (s.length) { setActiveId(s[0].id); if (s[0].mode) setMode(s[0].mode);}
}, 0);
return () => clearTimeout(t);
}, []);

const active = sessions.find((s) => s.id === activeId)?? null;
const msgs = active?.msgs?? [];

useEffect(() => {
scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth"});
}, [msgs.length, activeId]);

function persist(next: Session[]) {
setSessions(next);
try { localStorage.setItem(LS_KEY, JSON.stringify(next.slice(0, 50)));} catch { /* ignore */}
}

function newChat() {
setActiveId(null);
setInput("");
setSidebarOpen(false);
inputRef.current?.focus();
}

function deleteSession(id: string) {
const next = sessions.filter((s) => s.id!== id);
persist(next);
if (activeId === id) setActiveId(next[0]?.id?? null);
}

const activeSkill = skills.find((k) => k.id === activeSkillId) ?? null;
function persistSkills(next: Skill[]) {
setSkills(next);
try { localStorage.setItem(LS_SKILL, JSON.stringify(next)); } catch { /* ignore */ }
}
function saveSkill() {
if (!skillEditor || !skillEditor.name.trim() || !skillEditor.content.trim()) return;
const exists = skills.some((k) => k.id === skillEditor.id);
persistSkills(exists ? skills.map((k) => k.id === skillEditor.id ? skillEditor : k) : [...skills, skillEditor]);
setActiveSkillId(skillEditor.id);
setSkillEditor(null);
}
function exportSkills() {
const blob = new Blob([JSON.stringify(skills, null, 2)], { type: "application/json" });
const a = document.createElement("a");
a.href = URL.createObjectURL(blob);
a.download = "keylife-skills.json";
a.click();
URL.revokeObjectURL(a.href);
}
async function importSkills(file: File) {
try {
const arr = JSON.parse(await file.text());
if (!Array.isArray(arr)) return;
const valid = arr.filter((k) => k && typeof k.name === "string" && typeof k.content === "string")
.map((k, i) => ({ id: `import-${Date.now()}-${i}`, name: k.name.slice(0, 40), content: k.content.slice(0, 4000) }));
if (valid.length) persistSkills([...skills, ...valid]);
} catch { /* ignore */ }
}

function speak(text: string) {
if (!soundOn) return;
try {
const u = new SpeechSynthesisUtterance(text.slice(0, 300));
u.lang = "zh-CN";
speechSynthesis.cancel();
speechSynthesis.speak(u);
} catch { /* ignore */}
}

function appendMsgs(userMsg: Msg, aiMsg: Msg): string {
msgSeq.current += 1;
const aiId = aiMsg.id ?? `m-${now()}-${msgSeq.current}`;
const u = { ...userMsg, id: userMsg.id ?? `u-${aiId}` };
const a = { ...aiMsg, id: aiId };
const cur = sessionsRef.current;
const act = cur.find((x) => x.id === activeId) ?? null;
let next: Session[];
if (act) {
next = cur.map((x) => x.id === act.id ? { ...x, msgs: [...x.msgs, u, a], updated: now(), mode } : x);
} else {
const sess: Session = { id: `${now()}`, title: userMsg.text.slice(0, 24), msgs: [u, a], updated: now(), mode };
next = [sess, ...cur];
setActiveId(sess.id);
}
next.sort((x, y) => y.updated - x.updated);
sessionsRef.current = next;
persist(next);
speak(aiMsg.text);
return aiId;
}
function updateMsg(id: string, patch: Partial<Msg>) {
const next = sessionsRef.current.map((x) => ({ ...x, msgs: x.msgs.map((m) => m.id === id ? { ...m, ...patch } : m) }));
sessionsRef.current = next;
persist(next);
}
function quotaCheck(key: string): boolean {
try {
const q = JSON.parse(localStorage.getItem(key) ?? "{}");
const used = q.date === new Date().toISOString().slice(0, 10) ? (q.used ?? 0) : 0;
if (used >= 3) return false;
localStorage.setItem(key, JSON.stringify({ date: new Date().toISOString().slice(0, 10), used: used + 1 }));
return true;
} catch { return true; }
}
async function placeholderFrame(): Promise<File> {
const c = document.createElement("canvas"); c.width = 720; c.height = 1280;
const g = c.getContext("2d")!;
const grad = g.createLinearGradient(0, 0, 720, 1280);
grad.addColorStop(0, "#1c2333"); grad.addColorStop(1, "#0f2a2e");
g.fillStyle = grad; g.fillRect(0, 0, 720, 1280);
const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), "image/jpeg", 0.85));
return new File([blob], "first-frame.jpg", { type: "image/jpeg" });
}

async function send(subjectRaw?: string, typeId?: string) {
const subject = (subjectRaw?? input).trim();
if (!subject) return;
const t = TYPES.find((x) => x.id === (typeId?? type))?? TYPES[0];
const modeLabel = MODES.find((m) => m.id === mode)?.label;
const userMsg: Msg = { role: "user", text: subject, typeLabel: `${modeLabel} · ${t.label}`, mode};
setInput("");
setCopiedIdx(null);
setPlusOpen(false);

if (smartSearch) {
// 智能搜索：从本站热门提示词库里匹配
try {
const r = await fetch("/api/hot-prompts");
const d = await r.json();
const items: { title: string; category: string; prompt: string; author?: string; sourceUrl?: string}[] = d.items?? [];
const kw = subject.replace(/\s+/g, "");
const hits = items.filter((it) =>
it.title.includes(kw) || it.category.includes(kw) || it.prompt.includes(kw) ||
[...kw].some((c) => it.title.includes(c))).slice(0, 3);
const text = hits.length
? `在热门提示词库找到 ${hits.length} 条相关（来源 GitHub apimodels/muse-video-prompts，CC BY 4.0 署名 apimodels.app；提示词归原作者，商用请核对原帖）：\n\n` + hits.map((h, i) => `${i + 1}. ${h.title}（作者 ${h.author || "未知"}${h.sourceUrl ? `，原帖 ${h.sourceUrl}` : ""}）\n${h.prompt.slice(0, 220)}…`).join("\n\n")
: `热门提示词库里没找到「${subject}」相关条目，先按${t.label}模板给你一条：\n\n${t.tpl(subject)}`;
appendMsgs(userMsg, { role: "ai", text, mode});
return;
} catch { /* 落回模板 */}
}

if (mode === "text") {
// 文字模式走 DeepSeek 真对话（带当前 Skill 系统提示词）；无 Key 回退本地模板
setSending(true);
try {
const history = msgs.slice(-11).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text.slice(0, 2000) }));
const r = await fetch("/api/assistant/chat", {
method: "POST", headers: { "Content-Type": "application/json" },
body: JSON.stringify({ messages: [...history, { role: "user", content: subject }], deepThink, system: activeSkill?.content }),
});
const d = await r.json().catch(() => ({}));
if (r.ok && d.text) { appendMsgs(userMsg, { role: "ai", text: d.text, mode }); return; }
if (!d.demo) { appendMsgs(userMsg, { role: "ai", text: `⚠️ ${d.error || "助手暂时不可用"}`, mode }); return; }
// demo：落回本地模板，下方加提示
const demoNote = "（演示模式：未配置 DeepSeek 密钥，以下为本地模板）\n\n";
appendMsgs(userMsg, { role: "ai", text: demoNote + t.tpl(subject), mode });
return;
} catch {
appendMsgs(userMsg, { role: "ai", text: t.tpl(subject), mode });
return;
} finally { setSending(false); }
}
let prompt = t.tpl(subject);
if (deepThink) {
prompt += `\n\n主体：${subject}；动作分三段：开场定格建立画面 → 中段核心动作展开 → 结尾回眸/收势定格；环境层次：前景虚化点缀、中景主体、背景纵深；光线：主光方向明确、轮廓光勾边、环境光柔和填充；运镜：先固定 1 秒，再缓慢推进/环绕，结尾轻微拉远；质感：真实皮肤与布料纹理、发丝动态自然、画面稳定无抖动；负面：不要多余手指、不要面部变形、不要文字水印。`;
}
if (mode === "image") {
// 图片模式：助手内直连图片生成 API（MJ BeatAPI），无 Key 演示占位图
if (!quotaCheck("free-quota")) { appendMsgs(userMsg, { role: "ai", text: "今日免费图片次数已用完（每天 3 次），明天再来。", mode }); return; }
const aiId = appendMsgs(userMsg, { role: "ai", text: providers.mj ? "🎨 正在生成图片，约 1-5 分钟…" : "🎨 演示模式（未配置图片密钥）：生成占位图…", mode, progress: 5 });
setSending(true);
try {
const r = await fetch("/api/image/generate", { method: "POST", headers: { "Content-Type": "application/json" },
body: JSON.stringify({ prompt: prompt.slice(0, 1000), aspect_ratio: aspect, speed }) });
const d = await r.json().catch(() => ({}));
if (!r.ok) { updateMsg(aiId, { text: `⚠️ ${d.error || "图片生成失败"}`, progress: undefined }); return; }
if (d.images?.length) {
updateMsg(aiId, { text: d.demo ? "演示占位图（未配置 BEATAPI_API_KEY，非 AI 生成）：" : "生成完成：", images: d.images, demo: !!d.demo, progress: 100 });
return;
}
for (let i = 0; i < 72; i++) {
await new Promise((res) => setTimeout(res, 5000));
const sr = await fetch(`/api/image/status/${d.id}`);
const sd = await sr.json().catch(() => ({}));
if (sd.images?.length) { updateMsg(aiId, { text: "生成完成：", images: sd.images, progress: 100 }); return; }
if (sd.status === "failed") { updateMsg(aiId, { text: `⚠️ ${sd.error || "图片生成失败"}`, progress: undefined }); return; }
updateMsg(aiId, { progress: Math.min(95, 10 + i * 2) });
}
updateMsg(aiId, { text: "⚠️ 图片生成超时，请稍后重试", progress: undefined });
} catch { updateMsg(aiId, { text: "⚠️ 网络出错，图片生成失败", progress: undefined }); }
finally { setSending(false); }
return;
}
if (mode === "video") {
// 视频模式：助手内直连视频生成 API（Seedance/Kling/Wan 按所选模型），首帧图可选
if (!quotaCheck("i2v-quota")) { appendMsgs(userMsg, { role: "ai", text: "今日免费视频次数已用完（每天 3 次），明天再来。", mode }); return; }
const modelName = videoModel === "kling-3.0" ? "Kling 3.0" : videoModel === "wan2.2" ? "Wan2.2 百炼" : videoModel.includes("flash") ? "Seedance 2.5 Flash" : "Seedance 2.5";
const aiId = appendMsgs({ ...userMsg, attachName: attach?.name }, { role: "ai", text: `🎬 ${modelName} 正在生成视频…${attach ? "" : "（未上传首帧，用底图生成）"}`, mode, progress: 3 });
setSending(true);
try {
const form = new FormData();
form.append("image", attach ?? await placeholderFrame());
form.append("prompt", prompt.slice(0, 500));
form.append("duration", String(duration));
form.append("aspect", aspect === "1:1" ? "9:16" : aspect);
form.append("model", videoModel);
const r = await fetch("/api/generate", { method: "POST", body: form });
const d = await r.json().catch(() => ({}));
if (!r.ok || !d.id) { updateMsg(aiId, { text: `⚠️ ${d.error || "视频生成提交失败"}`, progress: undefined }); return; }
const demo = d.mode === "mock";
if (demo) updateMsg(aiId, { text: "🎬 演示模式（未配置该模型密钥）：生成占位视频…", demo: true });
for (let i = 0; i < 200; i++) {
await new Promise((res) => setTimeout(res, 3000));
const sr = await fetch(`/api/status/${d.id}`);
const sd = await sr.json().catch(() => ({}));
if (sd.status === "completed" && sd.videoUrl) {
updateMsg(aiId, { text: demo ? "演示占位视频（非 AI 生成，填密钥后真生成）：" : "生成完成：", videoUrl: sd.videoUrl, progress: 100 });
return;
}
if (sd.status === "failed") { updateMsg(aiId, { text: `⚠️ ${sd.error || "视频生成失败"}`, progress: undefined }); return; }
if (typeof sd.progress === "number") updateMsg(aiId, { progress: sd.progress });
}
updateMsg(aiId, { text: "⚠️ 视频生成超时，请稍后重试", progress: undefined });
} catch { updateMsg(aiId, { text: "⚠️ 网络出错，视频生成失败", progress: undefined }); }
finally { setSending(false); }
return;
}
appendMsgs(userMsg, { role: "ai", text: prompt, mode });
}


function startVoice() {
type Rec = { lang: string; interimResults: boolean; onresult: ((e: { results?: { [i: number]: { [j: number]: { transcript?: string } } } }) => void) | null; onerror: (() => void) | null; onend: (() => void) | null; start: () => void };
const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
const SR = w.SpeechRecognition?? w.webkitSpeechRecognition;
if (!SR) { setVoiceTip("当前浏览器不支持语音输入，请打字"); return;}
try {
const rec = new SR();
rec.lang = "zh-CN";
rec.interimResults = false;
setListening(true);
setVoiceTip("正在听，请说话…");
rec.onresult = (e) => {
const text = e.results?.[0]?.[0]?.transcript?? "";
if (text) setInput((v) => (v? `${v}${text}`: text));
setVoiceTip("");
};
rec.onerror = () => { setListening(false); setVoiceTip("语音识别失败，请重试或打字");};
rec.onend = () => setListening(false);
rec.start();
} catch { setListening(false); setVoiceTip("语音识别不可用，请打字");}
}

const sidebar = (
<div className="flex h-full w-64 flex-col bg-[#111111]">
<div className="p-3">
<button type="button" onClick={newChat}
className="flex w-full items-center gap-2 rounded-xl border border-white/10 px-3 py-2.5 text-sm hover:bg-white/5">
<span className="text-base leading-none">✎</span> 新建对话
</button>
</div>
<p className="px-4 pb-1 text-[11px] tracking-wider text-neutral-500">历史会话</p>
<div className="flex-1 overflow-y-auto px-2 pb-3">
{sessions.length === 0 && <p className="px-2 py-3 text-xs text-neutral-500">还没有会话，写一句主体开始。</p>}
{sessions.map((s) => (
<div key={s.id}
className={`group flex items-center gap-1 rounded-lg px-2 py-2 text-sm ${s.id === activeId? "bg-white/10 text-neutral-100": "text-neutral-400 hover:bg-white/5"}`}>
<button type="button" className="min-w-0 flex-1 truncate text-left"
onClick={() => { setActiveId(s.id); if (s.mode) setMode(s.mode); setSidebarOpen(false);}}>
{s.title || "未命名会话"}
</button>
<button type="button" aria-label="删除会话" onClick={() => deleteSession(s.id)}
className="shrink-0 rounded px-1 text-neutral-500 opacity-0 hover:text-red-400 group-hover:opacity-100">✕</button>
</div>
))}
</div>
<div className="border-t border-white/10 px-3 py-2.5">
<div className="flex items-center justify-between">
<p className="text-[11px] tracking-wider text-neutral-500">我的 Skill（本地存储）</p>
<button type="button" onClick={() => setSkillEditor({ id: `skill-${Date.now()}`, name: "", content: "" })}
className="text-xs text-blue-400 hover:text-blue-300">＋ 新建</button>
</div>
<div className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto">
<button type="button" onClick={() => setActiveSkillId(null)}
className={`block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm ${!activeSkillId ? "bg-white/10 text-neutral-100" : "text-neutral-400 hover:bg-white/5"}`}>不使用 Skill</button>
{skills.map((k) => (
<div key={k.id} className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm ${k.id === activeSkillId ? "bg-blue-600/20 text-blue-300" : "text-neutral-400 hover:bg-white/5"}`}>
<button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => setActiveSkillId(k.id)}>{k.name}</button>
<button type="button" aria-label="编辑 Skill" onClick={() => setSkillEditor(k)} className="shrink-0 px-0.5 text-xs text-neutral-500 opacity-0 hover:text-neutral-200 group-hover:opacity-100">✎</button>
<button type="button" aria-label="删除 Skill" onClick={() => { persistSkills(skills.filter((x) => x.id !== k.id)); if (activeSkillId === k.id) setActiveSkillId(null); }}
className="shrink-0 px-0.5 text-neutral-500 opacity-0 hover:text-red-400 group-hover:opacity-100">✕</button>
</div>
))}
</div>
<div className="mt-1.5 flex gap-2">
<button type="button" onClick={exportSkills} className="rounded-full bg-neutral-800 px-3 py-1 text-xs hover:bg-neutral-700">导出 JSON</button>
<button type="button" onClick={() => importRef.current?.click()} className="rounded-full bg-neutral-800 px-3 py-1 text-xs hover:bg-neutral-700">导入 JSON</button>
<input ref={importRef} type="file" accept="application/json" className="hidden"
onChange={(e) => { const f = e.target.files?.[0]; if (f) importSkills(f); e.target.value = ""; }} />
</div>
</div>
<div className="border-t border-white/10 p-3 text-xs text-neutral-500">文字模式 DeepSeek 真对话（深度思考=v4-pro）；Skill 与会话存本机浏览器。</div>
</div>
);

const capsule = (on: boolean) =>
`flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 py-2 text-sm transition sm:gap-1.5 sm:px-3.5 ${on
? "border-blue-500/60 bg-blue-600/20 text-blue-400"
: "border-white/10 bg-white/5 text-neutral-400 hover:text-neutral-200"}`;

return (
<main className="flex h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] bg-black text-neutral-100 md:h-dvh">
<aside className="hidden shrink-0 border-r border-white/10 md:block">{sidebar}</aside>
{sidebarOpen && (
<div className="fixed inset-0 z-[60] md:hidden">
<div className="absolute inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} />
<aside className="absolute inset-y-0 left-0 shadow-2xl">{sidebar}</aside>
</div>
)}

<section className="flex min-w-0 flex-1 flex-col bg-black">
{/* 顶栏：左汉堡 / 右朗读开关 + 新建对话（截图式） */}
<header className="flex items-center px-4 py-3">
<button type="button" aria-label="打开会话列表" onClick={() => setSidebarOpen(true)}
className="flex h-11 w-11 items-center justify-center rounded-lg text-xl leading-none hover:bg-white/5 md:hidden">☰</button>
<span className="ml-1 hidden text-sm font-medium text-neutral-300 md:block">提示词助手</span>
<div className="ml-auto flex items-center gap-4">
<button type="button" aria-label={soundOn? "关闭朗读": "开启朗读"}
onClick={() => { setSoundOn(!soundOn); if (soundOn) try { speechSynthesis.cancel();} catch { /* ignore */}}}
className={`flex h-11 w-11 items-center justify-center text-lg leading-none ${soundOn? "text-blue-400": "text-neutral-300"}`}>
{soundOn? "🔊": "🔇"}
</button>
<button type="button" aria-label="新建对话" onClick={newChat}
className="flex h-11 w-11 items-center justify-center rounded-full border border-white/30 text-lg leading-none hover:bg-white/10">＋</button>
</div>
</header>

{/* 消息流 / 空状态 */}
<div ref={scrollRef} className="flex-1 overflow-y-auto">
{msgs.length === 0? (
<div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-4 py-10">
<span className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-600 text-3xl text-white">✦</span>
<h1 className="mt-5 text-center text-2xl font-medium md:text-3xl">嗨！今天想生成什么画面？</h1>
<div className="mt-10 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
{TYPES.map((t) => (
<button key={t.id} type="button"
onClick={() => { setType(t.id); send(t.hint, t.id);}}
className="rounded-2xl border border-white/10 bg-[#161616] p-4 text-left hover:border-blue-500/40 hover:bg-[#1a1a1a]">
<span className="text-lg">{t.icon}</span>
<span className="mt-1 block text-sm font-medium">{t.label}</span>
<span className="mt-0.5 block truncate text-xs text-neutral-500">{t.hint}</span>
</button>
))}
</div>
</div>
): (
<div className="mx-auto max-w-3xl space-y-6 px-4 py-6 md:px-6">
{msgs.map((m, i) => m.role === "user"? (
<div key={i} className="flex justify-end">
<div className="max-w-[85%] break-words rounded-3xl bg-[#262626] px-4 py-2.5 text-base leading-relaxed md:max-w-[75%]">
{m.typeLabel && <span className="mb-1 block text-[11px] text-blue-400">{m.typeLabel}</span>}
{m.text}
{m.attachName && <span className="mt-1 block text-[11px] text-neutral-400">🖼 首帧图：{m.attachName}</span>}
</div>
</div>
): (
<div key={i} className="flex gap-3">
<span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm text-white">✦</span>
<div className="min-w-0 flex-1">
<p className="whitespace-pre-wrap break-words text-base leading-relaxed">{m.text}</p>
{typeof m.progress === "number" && m.progress < 100 && (
<div className="mt-2 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-neutral-800">
<div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${m.progress}%` }} />
</div>)}
{m.images && m.images.length > 0 && (
<div className="mt-2.5 grid max-w-md grid-cols-2 gap-2">
{m.images.map((src, j) => (
<div key={j}>
{/* eslint-disable-next-line @next/next/no-img-element */}
<img src={src} alt={`生成图片 ${j + 1}`} className="w-full rounded-2xl" />
<a href={src} download={`keylife-image-${j + 1}.png`} target="_blank" rel="noreferrer"
className="mt-1 inline-flex min-h-11 items-center rounded-full bg-neutral-800 px-3 py-2 text-sm hover:bg-neutral-700">⬇ 下载</a>
</div>))}
</div>)}
{m.videoUrl && (
<div className="mt-2.5 max-w-sm">
<video src={m.videoUrl} controls playsInline className="aspect-[9/16] max-h-[70dvh] w-full rounded-2xl bg-black object-contain" />
<a href={m.videoUrl} download="keylife-video.mp4" target="_blank" rel="noreferrer"
className="mt-1.5 inline-flex min-h-11 items-center rounded-full bg-blue-600 px-3.5 py-2 text-sm font-medium text-white">⬇ 下载视频</a>
</div>)}
<div className="mt-2.5 flex flex-wrap gap-2">
<button type="button"
onClick={async () => { try { await navigator.clipboard.writeText(m.text); setCopiedIdx(i);} catch { /* ignore */}}}
className="min-h-11 rounded-full bg-neutral-800 px-3.5 py-2 text-sm hover:bg-neutral-700">
{copiedIdx === i? "已复制": "复制"}
</button>
</div>
</div>
</div>
))}
</div>
)}
</div>

{/* 底部输入框（截图式大圆角深色框） */}
<div className="px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-1 md:px-6 md:pb-5 lg:px-8">
<div className="relative mx-auto max-w-3xl">
{plusOpen && (
<div className="absolute bottom-full left-0 z-10 mb-2 w-56 rounded-2xl border border-white/10 bg-[#1c1c1e] p-1.5 shadow-2xl">
<button type="button" onClick={() => { setPlusOpen(false); uploadRef.current?.click(); }}
className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm text-neutral-200 hover:bg-white/5">
<span>🖼️</span>上传图片{mode === "video" ? "（作首帧）" : ""}
</button>
<p className="px-2.5 py-1.5 text-[11px] text-neutral-500">选择模板类型</p>
{TYPES.map((t) => (
<button key={t.id} type="button"
onClick={() => { setType(t.id); setPlusOpen(false); inputRef.current?.focus();}}
className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-white/5 ${type === t.id? "text-blue-400": "text-neutral-200"}`}>
<span>{t.icon}</span>{t.label}
{type === t.id && <span className="ml-auto text-xs">✓</span>}
</button>
))}
</div>
)}
<div className="rounded-[28px] bg-[#1c1c1e] px-4 pb-3 pt-3.5 shadow-lg">
{/* 三模式选择 */}
<div className="mb-2.5 flex rounded-full bg-black/50 p-1">
{MODES.map((m) => (
<button key={m.id} type="button" onClick={() => setMode(m.id)}
className={`min-h-11 flex-1 whitespace-nowrap rounded-full py-2 text-sm transition ${mode === m.id? "bg-blue-600 font-medium text-white": "text-neutral-400 hover:text-neutral-200"}`}>
{m.icon} {m.label}
</button>
))}
</div>
{mode === "video" && (
<div className="mb-2 flex flex-wrap gap-1.5">
{[["seedance-2.5", "Seedance 2.5"], ["seedance-2.5-flash", "SD Flash"], ["kling-3.0", "Kling 3.0"], ["wan2.2", "Wan 百炼"]].map(([id, label]) => (
<button key={id} type="button" onClick={() => setVideoModel(id)}
className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 py-2 text-sm ${videoModel === id ? "bg-blue-600 text-white" : "bg-white/5 text-neutral-400"}`}>{label}</button>))}
{[5, 10].map((d) => (
<button key={d} type="button" onClick={() => setDuration(d)}
className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 py-2 text-sm ${duration === d ? "bg-blue-600 text-white" : "bg-white/5 text-neutral-400"}`}>{d}秒</button>))}
{["9:16", "16:9"].map((a) => (
<button key={a} type="button" onClick={() => setAspect(a)}
className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 py-2 text-sm ${aspect === a ? "bg-blue-600 text-white" : "bg-white/5 text-neutral-400"}`}>{a}</button>))}
</div>)}
{mode === "image" && (
<div className="mb-2 flex flex-wrap gap-1.5">
<span className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full bg-white/5 px-3 py-2 text-sm text-neutral-300">MJ V8.2 · 一次 4 张</span>
{["9:16", "1:1", "16:9"].map((a) => (
<button key={a} type="button" onClick={() => setAspect(a)}
className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 py-2 text-sm ${aspect === a ? "bg-blue-600 text-white" : "bg-white/5 text-neutral-400"}`}>{a}</button>))}
{(["relax", "fast"] as const).map((sp) => (
<button key={sp} type="button" onClick={() => setSpeed(sp)}
className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 py-2 text-sm ${speed === sp ? "bg-blue-600 text-white" : "bg-white/5 text-neutral-400"}`}>{sp === "relax" ? "Relax" : "Fast"}</button>))}
</div>)}
{attach && (
<div className="mb-2 flex items-center gap-2">
{attachUrl && <img src={attachUrl} alt="首帧图" className="h-12 w-9 rounded-lg object-cover" />}
<span className="max-w-[180px] truncate text-xs text-neutral-400">{attach.name}</span>
<button type="button" aria-label="移除图片" onClick={() => { setAttach(null); setAttachUrl(""); }}
className="rounded-full bg-white/10 px-2 py-0.5 text-xs">✕</button>
</div>)}
<input ref={uploadRef} type="file" accept="image/*" className="hidden"
onChange={(e) => { const f = e.target.files?.[0]; if (f) { setAttach(f); setAttachUrl(URL.createObjectURL(f)); } e.target.value = ""; }} />
<textarea ref={inputRef} value={input} rows={1} maxLength={200}
onChange={(e) => setInput(e.target.value)}
onKeyDown={(e) => { if (e.key === "Enter" &&!e.shiftKey) { e.preventDefault(); send();}}}
placeholder="发消息或按住说话"
className="max-h-32 min-h-[28px] w-full resize-none bg-transparent text-base outline-none placeholder:text-neutral-500" />
<div className="mt-2 flex items-center gap-2">
<button type="button" onClick={() => setDeepThink(!deepThink)} className={capsule(deepThink)}>
<span>⚛</span>深度思考
</button>
<button type="button" onClick={() => setSmartSearch(!smartSearch)} className={capsule(smartSearch)}>
<span>🌐</span>智能搜索
</button>
<div className="ml-auto flex items-center gap-2.5">
<button type="button" aria-label="选择模板" onClick={() => setPlusOpen(!plusOpen)}
className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 text-xl leading-none hover:bg-white/10">＋</button>
{input.trim()? (
<button type="button" aria-label="发送" onClick={() => send()}
className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-600 text-lg font-bold text-white">↑</button>
): (
<button type="button" aria-label="语音输入" onClick={startVoice}
className={`flex h-11 w-11 items-center justify-center rounded-full border text-base ${listening? "border-blue-500 bg-blue-600/20 text-blue-400": "border-white/25 hover:bg-white/10"}`}>
🎙
</button>
)}
</div>
</div>
</div>
<p className="mt-1.5 text-center text-[11px] text-neutral-600">
{sending ? "生成中…" : voiceTip || `${mode === "text" ? (providers.deepseek ? "DeepSeek 已接入" : "演示模式·未填 DeepSeek 密钥") : mode === "image" ? (providers.mj ? "MJ 已接入" : "演示模式·未填图片密钥") : (providers.seedance || providers.kling || providers.bailian ? "视频模型已接入" : "演示模式·未填视频密钥")} · ` + `${MODES.find((m) => m.id === mode)?.label}${activeSkill ? ` · Skill「${activeSkill.name}」` : ""} · ${TYPES.find((t) => t.id === type)?.label}模板${deepThink? " · 深度思考 v4-pro": ""}${smartSearch? " · 搜热门提示词库": ""} · 回车发送`}
</p>
</div>
</div>
</section>
{skillEditor && (
<div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-3 sm:items-center" onClick={() => setSkillEditor(null)}>
<div className="w-full max-w-lg rounded-3xl bg-[#1c1c1e] p-5" onClick={(e) => e.stopPropagation()}>
<h2 className="text-base font-medium">{skills.some((k) => k.id === skillEditor.id) ? "编辑 Skill" : "新建 Skill"}</h2>
<input value={skillEditor.name} maxLength={40} placeholder="Skill 名称，如：舞蹈提示词"
onChange={(e) => setSkillEditor({ ...skillEditor, name: e.target.value })}
className="mt-3 min-h-11 w-full rounded-xl bg-black/50 px-3.5 py-2.5 text-base outline-none placeholder:text-neutral-500" />
<textarea value={skillEditor.content} rows={6} maxLength={4000} placeholder="系统提示词：告诉 AI 它是谁、按什么格式输出…"
onChange={(e) => setSkillEditor({ ...skillEditor, content: e.target.value })}
className="mt-2.5 w-full resize-none rounded-xl bg-black/50 px-3.5 py-2.5 text-base outline-none placeholder:text-neutral-500" />
<p className="mt-1.5 text-[11px] text-neutral-500">存浏览器 localStorage，可导出 JSON 备份；选中后对话自动带此设定。</p>
<div className="mt-4 flex justify-end gap-2">
<button type="button" onClick={() => setSkillEditor(null)} className="min-h-11 rounded-full bg-neutral-800 px-4 py-2 text-sm hover:bg-neutral-700">取消</button>
<button type="button" onClick={saveSkill} className="min-h-11 rounded-full bg-blue-600 px-4 py-2 text-sm font-medium text-white">保存并启用</button>
</div>
</div>
</div>
)}
</main>
);
}
