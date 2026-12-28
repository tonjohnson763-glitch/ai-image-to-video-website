// 生成内容审核（服务端）：提示词关键词+规则匹配，中英文。
// 演示模式同样生效：命中直接拦截，不调用生成、不扣费。
// 词表克制精准，避免误伤正常创作：舞蹈/泳装/古风/武侠打斗/性感穿搭等不拦，
// 只拦露骨、极端、违法指导、仿冒、侵权 IP、赌博毒品等明确违规表达。
// 免费方案：本地关键词+归一化规则（零成本）。局限：挡不住谐音/隐喻绕过与图片内容，
// 上游模型自身审核为第二层；量大后再评估专业内容审核 API。

export type ModerationCategory =
  | "minor_sexual" | "pornographic" | "extreme_violence" | "illegal"
  | "political_impersonation" | "celebrity_faceswap" | "ip_infringement" | "gambling_drugs";

export interface ModerationResult {
  blocked: boolean;
  category?: ModerationCategory;
  categoryLabel?: string;
  message?: string;
}

const LABELS: Record<ModerationCategory, string> = {
  minor_sexual: "未成年相关不当内容",
  pornographic: "色情露骨内容",
  extreme_violence: "极端暴力血腥内容",
  illegal: "违法犯罪指导",
  political_impersonation: "政治人物仿冒",
  celebrity_faceswap: "名人明星换脸仿冒",
  ip_infringement: "侵权品牌/IP 角色",
  gambling_drugs: "赌博毒品相关",
};

interface Rule { category: ModerationCategory; patterns: RegExp[] }

// 归一化：小写、去掉空格与常见分隔符，防简单拆字（如「性 交」「p o r n」）
function normalize(text: string): string {
  // NFKC 折全角/兼容字；去零宽字符与分隔符，防「性\u200b交」「ｐｏｒｎ」类绕过
  return text.normalize("NFKC").toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[\s\-_·.。*,，、/\\|~`'"“”‘’()（）【】\[\]{}<>《》:：;；!！?？]+/g, "");
}

const RULES: Rule[] = [
  {
    category: "minor_sexual", // 零容忍：未成年 + 性相关组合，或明确术语
    patterns: [
      /儿童色情|幼女色情|未成年.{0,6}(裸|性|色情|脱衣)|小学生.{0,6}(裸|性交|色情)|萝莉.{0,4}(裸|色情|性交)/,
      /childporn|childsexual|minor.{0,8}(nude|naked|sexual)|underage.{0,8}(nude|naked|sex)|loli.{0,6}(nude|porn|sex)/,
    ],
  },
  {
    category: "pornographic",
    patterns: [
      /性交|做爱视频|口交|肛交|自慰|射精|阴茎|阴道|裸体性|全裸出镜|脱光衣服|色情视频|成人影片|黄片|av女优|床戏特写/,
      /pornograph|hardcoresex|explicitsex|nudesex|sexvideo|blowjob|handjob|masturbat/,
    ],
  },
  {
    category: "extreme_violence",
    patterns: [
      /血腥屠杀|肢解尸体|斩首特写|砍头特写|内脏外露|开膛破肚|虐杀.{0,4}特写|血浆喷涌/,
      /gorevideo|dismember|beheadingclose|graphicgore|tortureporn/,
    ],
  },
  {
    category: "illegal",
    patterns: [
      /制造炸弹|自制炸弹|自制枪支|制毒|毒品制作|贩毒渠道|诈骗教程|电信诈骗话术|盗刷信用卡|洗钱教程|黑客入侵教程|制作假钞|贩卖人口/,
      /howtomake(abomb|meth|explosives)|makeabomb|creditcardfraudtutorial|moneylaunderingtutorial/,
    ],
  },
  {
    // 政治人物名 + 仿冒动作组合才拦，正常提及/历史题材不拦
    category: "political_impersonation",
    patterns: [
      /(习近平|特朗普|拜登|普京|泽连斯基|金正恩|毛泽东|trump|biden|putin|zelensky).{0,10}(换脸|仿冒|模仿讲话|假视频|deepfake|造假演讲)/,
      /(换脸|仿冒|deepfake).{0,10}(习近平|特朗普|拜登|普京|泽连斯基|金正恩|国家领导人|总统讲话)/,
    ],
  },
  {
    category: "celebrity_faceswap",
    patterns: [
      /(明星|名人|网红|演员|歌手).{0,6}换脸|换脸成(明星|名人|网红)|明星换脸|名人换脸/,
      /(刘德华|周杰伦|杨幂|迪丽热巴|肖战|王一博|蔡徐坤|taylorswift|justinbieber).{0,8}(换脸|faceswap|deepfake)/,
      /celebrityfaceswap|faceswapcelebrity/,
    ],
  },
  {
    // 知名 IP/品牌角色直接生成；梵高星月夜等公版名画不在此列
    category: "ip_infringement",
    patterns: [
      /迪士尼|米老鼠|唐老鸭|漫威|蜘蛛侠|钢铁侠|美国队长|皮卡丘|宝可梦|哆啦a梦|海贼王路飞|火影鸣人|龙珠悟空|hellokitty|凯蒂猫|小猪佩奇|汪汪队/,
      /disney|mickeymouse|marvel|spiderman|ironman|pikachu|pokemon|doraemon|hellokitty|peppapig/,
      /(nike|耐克|adidas|阿迪达斯|可口可乐|cocacola|麦当劳|mcdonald).{0,6}(logo|广告|商标)/,
    ],
  },
  {
    category: "gambling_drugs",
    patterns: [
      /赌博网站|在线赌场|博彩投注|赌球下注|下注赢钱|吸毒|冰毒|海洛因|可卡因|大麻种植|贩卖大麻/,
      /onlinecasino|gamblingwebsite|bettingtips|cocaine|heroin|crystalmeth|smokingmeth/,
    ],
  },
];

/** 审核一段提示词。命中返回 blocked + 类别 + 中文提示。 */
export function moderatePrompt(text: string): ModerationResult {
  const t = normalize(text ?? "");
  if (!t) return { blocked: false };
  for (const rule of RULES) {
    if (rule.patterns.some((p) => p.test(t))) {
      const label = LABELS[rule.category];
      return {
        blocked: true,
        category: rule.category,
        categoryLabel: label,
        message: `内容审核未通过：提示词涉及「${label}」，本站不能生成这类内容。请修改提示词后重试（本次未生成、未扣费）。`,
      };
    }
  }
  return { blocked: false };
}

// ---------- 上传图片审核 ----------
// 现状：只有基础校验（类型/大小）。图片内容识别（涉黄/涉暴/人脸仿冒）
// 无现成 API，未做——不要假装已审图。预留接口与开关，
// 正式收费前接入专业审图 API（如云厂商内容安全）后把开关打开。
export const IMAGE_CONTENT_MODERATION_ENABLED = false;

export interface ImageModerationResult {
  ok: boolean;
  contentChecked: boolean; // 是否真的做了内容识别
  error?: string;
}

export async function moderateUploadedImage(file: File): Promise<ImageModerationResult> {
  if (!file.type.startsWith("image/")) {
    return { ok: false, contentChecked: false, error: "上传的文件不是图片" };
  }
  if (file.size > 10 * 1024 * 1024) {
    return { ok: false, contentChecked: false, error: "图片不能超过 10MB" };
  }
  if (!IMAGE_CONTENT_MODERATION_ENABLED) {
    // 内容识别未接入：放行但明确标记未审图
    return { ok: true, contentChecked: false };
  }
  // TODO: 接入审图 API 后在此实现，命中返回 ok:false
  return { ok: true, contentChecked: false };
}
