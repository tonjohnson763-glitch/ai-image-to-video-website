// 提示词预设与运镜模板（本站原创文案）
// 思路参考 GitHub 上公开的图生视频提示词合集的“分类 + 运镜”组织方式
// （如 songguoxs/awesome-video-prompts、cliprise/awesome-image-to-video-prompts，
// 均无明确许可证），但下面的具体文字均为本站自己编写，未复制任何仓库内容。
// 预设只负责把文字填进提示词框，用户可再改；运镜是拼到提示词末尾的一句话，
// 不是模型参数，这样演示模式和真实模式行为一致。

export interface PromptPreset {
  name: string;
  prompt: string;
}

export interface PresetCategory {
  category: string;
  presets: PromptPreset[];
}

export const PROMPT_PRESETS: PresetCategory[] = [
  {
    category: "人物 · 竖屏",
    presets: [
      {
        name: "舞蹈律动",
        prompt:
          "人物随着轻快的节奏自然律动，肩膀和手臂动作流畅，发丝轻轻摆动，表情放松微笑，背景保持不变，画面稳定清晰",
      },
      {
        name: "回眸一笑",
        prompt:
          "人物先低头，随后缓缓抬头回眸看向镜头，浅浅微笑，微风吹动发梢，眼神明亮，背景柔和虚化",
      },
      {
        name: "夜景自拍",
        prompt:
          "夜晚暖黄灯光下，人物轻轻歪头微笑，手指拨开耳边碎发，城市灯光在背景中化成光斑，氛围温柔真实",
      },
      {
        name: "走秀转身",
        prompt:
          "人物自信地向前走两步，随后优雅转身，衣摆随动作飘起，目光看向镜头，步伐有节奏感",
      },
    ],
  },
  {
    category: "产品 · 带货",
    presets: [
      {
        name: "产品环绕",
        prompt:
          "产品在干净的台面上缓慢旋转展示，表面光泽流动，背景简洁明亮，突出质感与细节，画面高级干净",
      },
      {
        name: "开箱揭晓",
        prompt:
          "双手缓缓打开包装盒，产品从盒中升起并微微发光，镜头聚焦产品特写，氛围有仪式感",
      },
      {
        name: "使用场景",
        prompt:
          "产品在真实使用场景中被自然拿起使用，动作连贯真实，光线柔和，画面贴近日常生活",
      },
    ],
  },
  {
    category: "风景 · 氛围",
    presets: [
      {
        name: "云雾山间",
        prompt:
          "云雾在山间缓缓流动，阳光穿过云层洒下光束，远山层层叠叠，画面宁静辽阔",
      },
      {
        name: "海浪拍岸",
        prompt:
          "海浪一波波涌向沙滩，泡沫在阳光下闪烁，海鸥从画面上方飞过，海风感十足",
      },
      {
        name: "城市夜色",
        prompt:
          "城市夜景灯火渐次亮起，车流化作流动的光带，天空由深蓝过渡到夜色，繁华而有序",
      },
      {
        name: "宠物萌动",
        prompt:
          "小动物好奇地歪头看向镜头，耳朵轻轻抖动，随后小跑两步停下，动作自然可爱",
      },
    ],
  },
];

export interface CameraMotion {
  name: string;
  /** 拼到提示词末尾的运镜描述；空字符串表示不加 */
  suffix: string;
}

export const CAMERA_MOTIONS: CameraMotion[] = [
  { name: "固定镜头", suffix: "，镜头固定不动，画面稳定" },
  { name: "缓慢推进", suffix: "，镜头缓慢向前推进，逐渐靠近主体" },
  { name: "缓慢拉远", suffix: "，镜头缓慢向后拉远，展现更多环境" },
  { name: "环绕主体", suffix: "，镜头围绕主体平滑环绕半圈" },
  { name: "跟随移动", suffix: "，镜头平稳跟随主体移动" },
  { name: "由下上摇", suffix: "，镜头从低处缓缓上摇，带出主体全貌" },
  { name: "不指定运镜", suffix: "" },
];

/** 默认负面提示词：真实模式时通过 Kling 的 negative_prompt 字段发送（未实测）。 */
export const DEFAULT_NEGATIVE_PROMPT =
  "模糊，变形，多余的手指，面部扭曲，画面抖动，水印，文字，低清晰度";

/** 写提示词的小提示（原创），帮助第一次用的用户少浪费免费次数。 */
export const PROMPT_TIPS: string[] = [
  "先写主体在做什么，再写表情和氛围，最后选一个运镜，效果最稳。",
  "一张图只做一个主要动作，动作太多容易变形；5 秒适合一个动作，10 秒适合两个连贯动作。",
  "竖屏视频请用竖图，横图硬裁成 9:16 会丢画面；图片越清晰，生成越稳。",
  "不想出现的画面写进「负面提示词」，比如水印、文字、变形的手。",
];
