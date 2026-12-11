# 图生视频网站 · 免费版骨架

AI 云端图生视频网站的免费版 MVP：上传图片 + 提示词 → 生成短视频。
用现成 API（可灵 Kling）最快上线，不自训模型、不自建 GPU。

## 现在能做什么

- 首页（中文）：上传图片（点选 / 拖放，带预览）、提示词（500 字以内）、
  时长 5 秒 / 10 秒、比例 9:16 竖屏 / 16:9 横屏
- 点「生成视频」后轮询进度（进度条 + 百分比），完成后播放 + 下载
- 提示词预设（人物竖屏/产品带货/风景氛围，点选填入可改）、运镜选择
  （固定/推进/拉远/环绕/跟随/上摇，拼到提示词末尾）、负面提示词
  （真实模式以 Kling `negative_prompt` 字段发送，未实测）、生成前成本预估、
  图片尺寸与比例不一致提醒、提示词写法小贴士
- 历史记录：最近 10 条存在浏览器 localStorage，可复用/复制提示词、下载、删除、清空
- 无限画布（`/canvas`，首页有入口）：自研轻量实现（div 节点 + SVG 连线 +
  transform 平移/缩放，不引入 React Flow 等重依赖）。图片/提示词/视频三类节点，
  拖背景平移、滚轮/双指缩放、拖标题栏移动节点、点端口连线、复制/删除/清空、
  适应全部；提示词节点复用预设/运镜/负面提示词/时长/比例，生成复用同一套
  `/api/generate` + `/api/status/[id]`，免费额度与首页共用每天 3 次。
  画布状态存 localStorage 刷新恢复；图片压缩到最长边 1024px 后保存，
  图片太多可能超出浏览器存储上限，页面会提示保存失败
- 免费额度：每个浏览器每天 3 次（localStorage 计数，没有账号，换浏览器会重置）
- 两种运行模式（页面右上角有标注）：
  - **演示模式**（默认，没配密钥）：不调任何外部接口、不花钱，
    约 25 秒后返回 MDN 的 CC0 公开示例视频（花朵延时，公开地址
    `https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4`，
    只是占位成片，不是 AI 生成的）
  - **真实模式**：配置 Kling 密钥后，调用 **Kling 3.0 Standard（720p，有音频）**
    图生视频 API 生成真实视频（`model_name=kling-v3`、`mode=std`、`sound=on`）。
    目前没有密钥、真实模式尚未实测，页面会明确标注演示模式

## 本地运行

```bash
cd website
npm install
npm run dev
# 打开 http://localhost:3000
```

> 注意：GitHub 仓库里没有 `public/demo.mp4` 和 `src/app/favicon.ico` 这两个二进制文件
> （GitHub 快照推送只能推 UTF-8 文本）。演示模式现在直接用上面的 MDN CC0 公开地址，
> 不依赖本地 `demo.mp4`，从 GitHub 导入部署也不会 404；
> `favicon.ico` 缺失不影响运行，浏览器只会少一个图标。

生产构建验证：

```bash
npm run build
npm start
```

## 从演示模式切到真实模式（Kling 3.0 Standard · 有音频）

真实模式配置目标：**Kling 3.0 Standard，720p，有音频**
（官方 API 参数 `model_name=kling-v3`、`mode=std`、`sound=on`；
Kling 3.0 支持 3-15 秒，本站 UI 目前只提供 5/10 秒）。
没配密钥时始终是演示模式，不调接口、不花钱。

1. 去可灵开发者控制台申请 API 凭证：**Access Key + Secret Key**
   （官方 API 用 AK/SK 签发 HS256 JWT，不是普通 Bearer API Key；
   申请入口在 kling.ai / app.klingai.com 的开发者页面）。
   **注意：网页订阅积分不能用于 API，API 要单独购买预付资源包。**
2. 确认你注册的是哪个站，地址必须和密钥所在站一致，两边账号/密钥分开、不能混用：
   - 全球站：`https://api-singapore.klingai.com`
   - 中国大陆站：`https://api-beijing.klingai.com`
3. 本地运行：复制环境变量文件并填入：

```bash
cp .env.example .env.local
```

```env
KLING_ACCESS_KEY=你的 Access Key
KLING_SECRET_KEY=你的 Secret Key
KLING_API_BASE_URL=https://api-singapore.klingai.com
KLING_MODEL=kling-v3
KLING_SOUND=on
```

4. 线上 Cloudflare：打开 Workers 项目 `ai-image-to-video-website` →
   **Settings → Variables and Secrets**：
   - 以 **Secret** 类型添加 `KLING_ACCESS_KEY`、`KLING_SECRET_KEY`
   - 以普通 **Variable** 添加 `KLING_MODEL=kling-v3`、`KLING_SOUND=on`、
     `KLING_API_BASE_URL=`（填你注册站对应的地址，见上）
   - 保存后重新部署（Deployments 里 Retry/Redeploy，或推一次代码触发自动部署）
5. 重启/重新部署后打开首页，右上角变成
   「真实模式 · Kling 3.0 Standard · 720p · 有音频」即生效；
   也可以访问 `/api/mode`，应返回 `mode:"kling"`、`model:"kling-v3"`、
   `tier:"std"`、`sound:"on"`。

**千万不要把真实密钥提交到 Git，也不要发到聊天里。** `.env*` 已在
`.gitignore` 里，仓库里只有 `.env.example`（空值占位）。
付款/调用前务必在可灵开发者控制台核对 `model_name`、计价和预付包规则，
以官方控制台为准。`negative_prompt` 为旧版文档字段，部分第三方文档称
3.0 可能不支持，本站只在非空时发送，真实模式尚未实测。

## 成本参考（付款前务必再核实）

按 2026-12-11 核查的公开价格，Kling 3.0 官方 API 大约：

- **Standard（720p）有音频约 $0.126/秒** ← 本站真实模式默认档位
- Standard（720p）无声约 $0.084/秒；1080p 有音频约 $0.168/秒

即一条 5 秒约 **$0.63**，10 秒约 **$1.26**（有音频）。价格经常变，
**以可灵官方控制台当时页面为准**，不要按本 README 的数字做预算。

## 部署到 Cloudflare（Workers，OpenNext 适配器）

Vercel 手机号验证卡住后改走 Cloudflare。本项目用官方推荐的
`@opennextjs/cloudflare` 适配器跑在 Cloudflare Workers 上
（Cloudflare 现在把 Next.js 全栈应用部署到 Workers，而不是旧的 Pages 静态托管）。

从 GitHub 导入（演示模式不需要任何环境变量）：

1. 登录 Cloudflare 控制台 → **Workers & Pages** → **Create** →
   **Workers** → **Connect to Git**（如界面显示 Pages 入口，选连接 Git 仓库的那个）
2. 授权 GitHub，选仓库 `tonjohnson763-glitch/ai-image-to-video-website`，分支 `main`
3. 项目名填 `ai-image-to-video-website`（要和 `wrangler.jsonc` 里的 `name` 一致）
4. 构建设置：
   - Build command: `npx opennextjs-cloudflare build`
   - Deploy command: `npx wrangler deploy`
   （如果界面只有一栏构建命令、部署走 wrangler 配置，就只填构建命令；
   根目录留空 / `.`，不要选静态站的输出目录）
5. 点部署。演示模式不填环境变量即可；真实模式（Kling 3.0 Standard 有音频）
   按上面「从演示模式切到真实模式」一节，在 Settings → Variables and Secrets
   里加 AK/SK（Secret）和 `KLING_MODEL=kling-v3`、`KLING_SOUND=on`、
   `KLING_API_BASE_URL`（Variable），保存后重新部署，千万不要提交进 Git。

本地验证 Workers 运行时：

```bash
npm run preview   # opennextjs-cloudflare build + preview（本地 Workers 运行时）
# 或已构建后：npx wrangler dev
```

**Cloudflare 演示版的已知限制（MVP 阶段）：**
- 任务状态存在进程内内存 Map（`src/lib/tasks.ts`），不是数据库：
  演示模式的进度按创建时间现算、任务 id 编码了创建时间，所以跨实例也能查；
  但 prompt 等详情在实例回收后会丢，正式版必须换 D1 / KV / Supabase。
- 没有后台定时器：演示进度按时间戳算，真实模式在状态接口被轮询时实时查可灵。
  真实模式没有密钥、尚未实测。
- 服务端每天 200 个任务的计数只在本实例内有效，不是真正的全站限流。

## 技术栈与结构

- Next.js 16（App Router）+ TypeScript + React 19 + Tailwind CSS 4
- Cloudflare 适配：`@opennextjs/cloudflare` + `wrangler`（devDependency）

```
src/app/page.tsx              首页（上传、提示词、时长/比例、进度、播放下载、历史）
src/app/canvas/page.tsx       无限画布（图片/提示词/视频节点、连线、平移缩放、本地保存）
src/app/layout.tsx            布局与标题（中文）
src/app/api/generate/route.ts POST /api/generate（multipart，创建任务）
src/app/api/status/[id]/route.ts GET /api/status/[id]（查任务状态）
src/app/api/mode/route.ts     GET /api/mode（演示/真实模式）
src/lib/tasks.ts              任务存储（进程内内存 Map，演示专用；正式版换 D1/KV/Supabase）
src/lib/kling.ts              可灵客户端（JWT 签发、提交、单次查询；状态接口轮询时实时查）
src/lib/mock.ts               演示模式按时间戳算进度 + MDN CC0 示例视频公开地址
src/lib/presets.ts            原创中文提示词预设 / 运镜 / 负面提示词 / 写法小贴士
                              （组织思路参考 GitHub 提示词合集，文字为本站原创）
wrangler.jsonc                Cloudflare Workers 配置（nodejs_compat）
open-next.config.ts           OpenNext Cloudflare 适配器配置
```

## 还没做的事（下一步清单）

- [ ] 账号系统 + D1/KV/Supabase（替代内存 Map，做用户隔离、持久化、备份）
- [ ] 真实模式实测（配 Kling 密钥后验证提交/查询）；量大后再考虑队列 / Webhook
- [ ] 微信支付 / 支付宝商户号（要先办个体工商户执照，现在没有执照开不了商户号）
- [ ] 积分 / 套餐收费（按成本 2-3 倍定价，失败的生成不扣用户钱）
- [ ] ICP 备案（服务器放国内才需要）
- [ ] 内容审核（上传图片与提示词的合规检查）
- [ ] 多模型切换（海螺 / Seedance / Veo 等，只在需要时再加，第一版只接 Kling）
