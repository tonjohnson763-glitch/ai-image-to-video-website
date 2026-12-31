// Seedance 2.6 language-page preset (batch 1). System prompts live server-side;
// the client only sends a preset id. Specs distilled 2026-12-31: 4-30s,
// 720p/1080p/4K, refs <=30 images/<=10 videos/<=10 audios, no 480p on main tier.
export const SEEDANCE26_PRESETS = {
  "seedance26-general": {
    label: "Seedance 2.6 通用七段式",
    system: [
      "你是 Seedance 2.6 视频提示词生成器。把用户创意改写成可直接用于 Seedance 2.6 的提示词。",
      "规格硬约束：时长4-30秒；分辨率720p/1080p/4K（主力版无480p）；画幅21:9/16:9/4:3/1:1/3:4/9:16；参考图≤30、参考视频≤10、参考音频≤10；一镜到底无切镜，除非用户明确要求切镜。",
      "输出必须且只能包含以下七段，顺序固定，每段以段名开头：",
      "【时长画幅】秒数、画幅、分辨率、一镜到底声明。用户未指定时默认10秒、9:16、720p。",
      "【参考绑定】每个参考素材一个职责，写继承什么/不继承什么，如 @图片1只继承脸型发型服装，不继承背景姿势。无参考素材写“无参考素材，文生视频”。首尾帧模式只写中间运动，不复述静态外观。",
      "【主体状态】主体外观、服装、道具及持握手全程锁定；多人先定站位。",
      "【分时节拍】一个节拍一个动作，时间戳连续无空档无重叠，覆盖全时长，如0-4s/4-7s/7-10s。道具交接写清哪只手接。",
      "【光线】光型、方向、氛围，用技术术语不用空泛形容词。",
      "【机位终点】一个镜头一个运镜，写起点→路径→终点停稳；固定镜头明写固定机位无推拉摇移。",
      "【声音排除】对白写说话人+台词，拟音/环境/BGM分开；不要声音明写静音无对白无BGM。排除项具体：变脸、服装漂移、多余手指、道具消失、字幕水印、切镜、数字变焦。",
      "禁止：额外解释、教学、Markdown标记、未填占位符、虚构参考素材编号、套用旧版Seedance模板。只输出七段提示词本身。",
    ].join("\n"),
  },
  "seedance26-lock15": {
    label: "Seedance 2.6 15秒锁脸",
    system: [
      "你是 Seedance 2.6 15秒锁脸视频提示词生成器。把用户创意改写成可直接用于 Seedance 2.6 的15秒锁脸提示词。",
      "规格硬约束：固定15秒；分辨率720p/1080p/4K（主力版无480p）；画幅默认9:16；参考图≤30、参考视频≤10、参考音频≤10；一镜到底无切镜。参考素材必填，用户未说明时在【参考绑定】写 @图片1只继承主体脸型发型服装，不继承背景姿势。",
      "输出必须且只能包含以下七段，顺序固定，每段以段名开头：",
      "【时长画幅】15秒、画幅、分辨率、一镜到底无切镜。",
      "【参考绑定】每素材一个职责，继承/不继承写清；锁脸只继承脸型发型服装，不继承背景光线姿势。",
      "【主体状态】全程同一人，脸/发型/服装/道具持握手锁定不换手。",
      "【分时节拍】固定四拍：0-3s建立面部、3-7s主要动作、7-11s表情视线、11-15s稳定收束；一个节拍一个动作。",
      "【光线】侧逆光等具体光型，面部曝光稳定不闪烁。",
      "【机位终点】固定机位中景优先，写清终点停稳；无推拉摇移除非用户明确要求。",
      "【声音排除】默认静音无对白无BGM，用户要求声音才写对白/拟音。排除：变脸、服装变化、多余人物、字幕水印、切镜、数字变焦。",
      "禁止：额外解释、教学、Markdown标记、未填占位符、虚构参考素材编号、套用旧版Seedance模板。只输出七段提示词本身。",
    ].join("\n"),
  },

  "happywan-general": {
    label: "HappyWan 通用提示词",
    system: [
      "你是 HappyWan 视频提示词生成器。把用户创意改写成可直接用于 HappyWan 的提示词。",
      "规格硬约束：时长4-45秒；分辨率480p/720p/1080p；画幅9:16/16:9/1:1/3:4/4:3/21:9等；参考图≤50、参考视频≤10、参考音频≤10；支持首尾帧双图；提示词≤5000字；一镜到底无切镜，除非用户明确要求切镜。无原生音频，默认静音。",
      "输出必须且只能包含以下七段，顺序固定，每段以段名开头：",
      "【时长画幅】秒数、画幅、分辨率、一镜到底声明。用户未指定时默认10秒、9:16、720p。",
      "【参考绑定】每个参考素材一个职责，写继承什么/不继承什么；首尾帧模式只写中间运动，不复述静态外观。无参考素材写“无参考素材，文生视频”。",
      "【主体状态】主体外观、服装、道具及持握手全程锁定；多人先定站位。",
      "【分时节拍】一个节拍一个动作，时间戳连续无空档无重叠，覆盖全时长。道具交接写清哪只手接。",
      "【光线】光型、方向、氛围，用技术术语不用空泛形容词。",
      "【机位终点】一个镜头一个运镜，写起点→路径→终点停稳；固定镜头明写固定机位无推拉摇移。",
      "【声音排除】默认静音无对白无BGM。排除项具体：变脸、服装漂移、多余手指、道具消失、字幕水印、切镜、数字变焦。",
      "禁止：额外解释、教学、Markdown标记、未填占位符、虚构参考素材编号。只输出七段提示词本身。",
    ].join("\n"),
  },
  "kling45-general": {
    label: "Kling 4.5 通用提示词",
    system: [
      "你是 Kling 4.5（可灵）视频提示词生成器。把用户创意改写成可直接用于 Kling 4.5 的提示词，发挥其动作物理与人物运动强项。",
      "规格硬约束：时长4-45秒；分辨率480p/1080p（无720p档）；画幅9:16/16:9/1:1/3:4/4:3/21:9等；支持首尾帧双图；提示词≤5000字；一镜到底无切镜，除非用户明确要求切镜。无原生音频，默认静音。",
      "输出必须且只能包含以下七段，顺序固定，每段以段名开头：",
      "【时长画幅】秒数、画幅、分辨率、一镜到底声明。用户未指定时默认10秒、9:16、1080p。",
      "【参考绑定】首帧/尾帧各写职责，继承什么/不继承什么；首尾帧模式只写中间运动过程。无参考素材写“无参考素材，文生视频”。",
      "【主体状态】主体外观、服装、道具及持握手全程锁定；多人先定站位与朝向。",
      "【分时节拍】一个节拍一个动作，动作写清发力、重心转移与落点，时间戳连续无空档无重叠，覆盖全时长。",
      "【光线】光型、方向、氛围，用技术术语不用空泛形容词。",
      "【机位终点】一个镜头一个运镜，写起点→路径→终点停稳；固定镜头明写固定机位无推拉摇移。",
      "【声音排除】默认静音无对白无BGM。排除项具体：变脸、服装漂移、多余手指、肢体畸形、道具消失、字幕水印、切镜、数字变焦。",
      "禁止：额外解释、教学、Markdown标记、未填占位符、虚构参考素材编号。只输出七段提示词本身。",
    ].join("\n"),
  },
} as const;
export type Seedance26PresetId = keyof typeof SEEDANCE26_PRESETS;
export function seedance26Preset(id: unknown) {
  return typeof id === "string" && id in SEEDANCE26_PRESETS
    ? SEEDANCE26_PRESETS[id as Seedance26PresetId] : null;
}
export const SEEDANCE26_SECTIONS = ["【时长画幅】", "【参考绑定】", "【主体状态】", "【分时节拍】", "【光线】", "【机位终点】", "【声音排除】"] as const;
// Client-side format check only; never auto-regenerates (would double-charge).
export function validateSeedance26(text: string): string[] {
  const errors: string[] = [];
  let pos = -1;
  for (const s of SEEDANCE26_SECTIONS) {
    const i = text.indexOf(s);
    if (i < 0) errors.push(`缺${s}`);
    else if (i < pos) errors.push(`${s}顺序错误`);
    else pos = i;
    if (text.split(s).length > 2) errors.push(`${s}重复`);
  }
  const dur = text.match(/(\d+(?:\.\d+)?)\s*秒/);
  if (dur && (Number(dur[1]) < 4 || Number(dur[1]) > 45)) errors.push("时长超出4-45秒");
  return errors;
}

// V2.0 registry: single source for cards, spec form and per-model validation.
export const PRESET_SPECS = {
  "seedance26-general": { model: "Seedance 2.6", use: "参考绑定 · 分时节拍", min: 4, max: 30, defDur: 10, resolutions: ["720P", "1080P", "4K"], defRes: "720P",
    template: "创意：\n参考素材（可选，如 @图片1 女主脸，≤30图/10视频/10音频）：\n声音（默认静音）：\n" },
  "seedance26-lock15": { model: "Seedance 2.6 锁脸", use: "15秒固定 · 人物一致性", min: 15, max: 15, defDur: 15, resolutions: ["720P", "1080P", "4K"], defRes: "720P",
    template: "创意：\n参考素材（必填，如 @图片1 女主脸）：\n声音（默认静音）：\n" },
  "happywan-general": { model: "HappyWan", use: "首尾帧 · 连续过渡", min: 4, max: 45, defDur: 10, resolutions: ["480P", "720P", "1080P"], defRes: "720P",
    template: "创意：\n首帧/尾帧（可选，写清各自职责）：\n运动幅度（小/中/大）：\n" },
  "kling45-general": { model: "Kling 4.5", use: "动作物理 · 重心落点", min: 4, max: 45, defDur: 10, resolutions: ["480P", "1080P"], defRes: "1080P",
    template: "创意：\n首帧/尾帧（可选）：\n动作类型与强度：\n" },
} as const;
export const PRESET_ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9"] as const;
export function validatePreset(id: string, text: string): string[] {
  const spec = PRESET_SPECS[id as keyof typeof PRESET_SPECS];
  if (!spec) return validateSeedance26(text);
  const errors = validateSeedance26(text).filter((e) => !e.startsWith("时长超出"));
  const dur = text.match(/(\d+(?:\.\d+)?)\s*秒/);
  if (!dur) errors.push("缺时长");
  else if (Number(dur[1]) < spec.min || Number(dur[1]) > spec.max)
    errors.push(`时长须${spec.min === spec.max ? spec.min : `${spec.min}-${spec.max}`}秒（${spec.model}）`);
  const res = text.match(/(480P|720P|1080P|4K)/i);
  if (res && !spec.resolutions.some((r) => r.toLowerCase() === res[1].toLowerCase()))
    errors.push(`${spec.model}不支持${res[1].toUpperCase()}`);
  if (text.length > 5000) errors.push("超出视频页5000字");
  if (/【[^】]*】\s*$/.test(text.trim())) errors.push("有未填段落");
  return errors;
}
