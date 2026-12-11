# 图生视频网站 · 免费版骨架

AI 云端图生视频网站的免费版 MVP：上传图片 + 提示词 → 生成短视频。
用现成 API（可灵 Kling）最快上线，不自训模型、不自建 GPU。

## 现在能做什么

- 首页（中文）：上传图片（点选 / 拖放，带预览）、提示词（500 字以内）、
  时长 5 秒 / 10 秒、比例 9:16 竖屏 / 16:9 横屏
- 点「生成视频」后轮询进度（进度条 + 百分比），完成后播放 + 下载
- 历史记录：最近 10 条存在浏览器 localStorage
- 免费额度：每个浏览器每天 3 次（localStorage 计数，没有账号，换浏览器会重置）
- 两种运行模式（页面右上角有标注）：
  - **演示模式**（默认，没配密钥）：不调任何外部接口、不花钱，
    约 25 秒后返回本地公开示例视频 `public/demo.mp4`
    （MDN CC0 花朵延时视频，只是占位成片，不是 AI 生成的）
  - **真实模式**：配置 Kling 密钥后，调用可灵图生视频 API 生成真实视频

## 本地运行

```bash
cd website
npm install
npm run dev
# 打开 http://localhost:3000
```

> 注意：GitHub 仓库里没有 `public/demo.mp4` 和 `src/app/favicon.ico` 这两个二进制文件，
> 因为本次上传用的是 GitHub 快照推送（snapshot push），它只能推送 UTF-8 文本文件，
> 不能推送二进制文件。从 GitHub 克隆后，演示模式需要自己放一个视频到
> `public/demo.mp4`（任意 5 秒左右的 MP4 即可，原版是 MDN 的 CC0 花朵延时视频），
> 否则演示模式完成时会 404；`favicon.ico` 缺失不影响运行，浏览器只会少一个图标。
> 真实模式（配了 Kling 密钥）不需要 `demo.mp4`。

生产构建验证：

```bash
npm run build
npm start
```

## 从演示模式切到真实模式

1. 去可灵开发者控制台申请 API 凭证：**Access Key + Secret Key**
   （可灵官方 API 用 AK/SK 签发 HS256 JWT，不是普通 Bearer API Key；
   申请入口在 kling.ai / app.klingai.com 的开发者页面）
2. 复制环境变量文件并填入：

```bash
cp .env.example .env.local
```

```env
KLING_ACCESS_KEY=你的 Access Key
KLING_SECRET_KEY=你的 Secret Key
KLING_API_BASE_URL=https://api-singapore.klingai.com
KLING_MODEL=kling-v2-1
```

3. 重启 `npm run dev`，页面右上角变成「真实模式 · Kling …」即生效。

**千万不要把真实密钥提交到 Git。** `.env*` 已在 `.gitignore` 里，
仓库里只有 `.env.example`（空值占位）。

注意：付款 / 调用前务必在可灵开发者控制台核对两件事——
你账号可用的 `model_name`（默认 `kling-v2-1`；kling.ai 网页端的
“Kling 3.0”品牌名和 API 的 model_name 不一定一一对应），以及当时的
计价和预付资源包规则（网页订阅的积分不能用于 API，API 要单独预付）。

## 成本参考（付款前务必再核实）

按 2026 年 11 月核查的公开价格，Kling 3.0 官方 API 大约：

- 720p 无声约 $0.084/秒，1080p 无声约 $0.112/秒
- 带声音约 $0.126/秒（720p）/ $0.168/秒（1080p）

即一条 5 秒 720p 约 $0.42，10 秒约 $0.84。价格经常变，
**以可灵官网当时页面为准**，不要按本 README 的数字做预算。

## 部署到 Vercel

1. 把代码推到 GitHub 仓库
2. Vercel → Add New Project → 选该仓库，框架选 Next.js，默认设置即可
3. 在 Vercel 的 Environment Variables 里填 `KLING_ACCESS_KEY` /
   `KLING_SECRET_KEY`（不要填进代码里）；不填就是演示模式
4. Deploy

**Vercel 部署的已知限制（MVP 阶段）：**
- 任务状态存在 `data/tasks.json`，Vercel Serverless 的文件系统是临时的、
  多实例之间不共享，`setTimeout` 轮询也可能随函数实例回收而中断。
  所以 Vercel 上部署的只是“能打开、能走通演示流程”的版本，
  真实模式要稳定跑，必须先接 Supabase + 队列 / Webhook（见下节）。
- 本地 `npm run dev` / `npm start` 是完整可用的，轮询和 Mock 都正常。

## 技术栈与结构

- Next.js 16（App Router）+ TypeScript + React 19 + Tailwind CSS 4
- 没有额外依赖（除脚手架自带的 next / react / tailwind）

```
src/app/page.tsx              首页（上传、提示词、时长/比例、进度、播放下载、历史）
src/app/layout.tsx            布局与标题（中文）
src/app/api/generate/route.ts POST /api/generate（multipart，创建任务）
src/app/api/status/[id]/route.ts GET /api/status/[id]（查任务状态）
src/app/api/mode/route.ts     GET /api/mode（演示/真实模式）
src/lib/tasks.ts              任务存储（本地 data/tasks.json，MVP 专用）
src/lib/kling.ts              可灵客户端（JWT 签发、提交、查询、轮询）
src/lib/mock.ts               演示模式模拟进度
public/demo.mp4               演示模式占位视频（MDN CC0）
data/tasks.json               运行时生成的任务记录（已忽略，不提交）
```

## 还没做的事（下一步清单）

- [ ] 账号系统 + Supabase（替代 `data/tasks.json`，做用户隔离、持久化、备份）
- [ ] 真实模式的稳定任务推进：用队列 / Webhook 代替 `setTimeout` 轮询
- [ ] 微信支付 / 支付宝商户号（要先办个体工商户执照，现在没有执照开不了商户号）
- [ ] 积分 / 套餐收费（按成本 2-3 倍定价，失败的生成不扣用户钱）
- [ ] ICP 备案（服务器放国内才需要）
- [ ] 内容审核（上传图片与提示词的合规检查）
- [ ] 多模型切换（海螺 / Seedance / Veo 等，只在需要时再加，第一版只接 Kling）
