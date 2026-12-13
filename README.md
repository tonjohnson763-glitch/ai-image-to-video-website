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

## 部署到香港服务器（国内直连可打开，免 ICP 备案）

Cloudflare `workers.dev` 域名国内直连打不开（已实测），正式给国内用户用时
部署到香港服务器：香港节点不需要 ICP 备案，国内直连可访问。
推荐组合（2026-12-11 核查，价格以购买页实时结算为准）：
阿里云香港轻量应用服务器 2核2G（30Mbps 峰值、60GB ESSD、2TB/月流量，
约 34 元/月、408 元/年）+ 阿里云万网域名（.com 新客约 33-35 元首年、
续费约 95 元/年；.cn 新客约 8.8 元首年、续费约 42 元/年）。
阿里云国内站支持支付宝付款，域名和服务器都需要实名认证。

步骤：

1. 买域名：在阿里云万网查可用域名，先建实名信息模板（身份证，
   审核约 1-24 小时），再下单付款，开启 WHOIS 隐私保护和自动续费。
2. 买服务器：阿里云轻量应用服务器，地域选**中国香港**，
   配置 2核2G、系统选 Ubuntu 24.04 / Debian 12（Linux，不要选 Windows），
   支付宝付款。记下公网 IP，重置/设置 root 密码或绑定 SSH 密钥。
3. DNS 解析：域名控制台加 A 记录，主机记录 `@` 和 `www` 都指向服务器公网 IP。
4. SSH 登录服务器，安装 Docker：

```bash
curl -fsSL https://get.docker.com | sh
docker --version && docker compose version
```

5. 拉代码并配置：

```bash
git clone https://github.com/tonjohnson763-glitch/ai-image-to-video-website.git
cd ai-image-to-video-website
cp .env.example .env.local
# 编辑 .env.local 填 KLING_ACCESS_KEY / KLING_SECRET_KEY 等（演示模式可不填密钥）
# 编辑 Caddyfile，把 example.com 改成你的域名
```

6. 启动（Caddy 自动申请 HTTPS 证书）：

```bash
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:3000/api/mode   # 在 web 容器网络内验证，或直接浏览器打开域名
```

   注意：compose 里 web 只 expose 3000 给 Caddy，不直接对外；
   服务器安全组/防火墙只放行 80、443 和 SSH 22，不要放行 3000。
7. 浏览器打开 `https://你的域名` 和 `https://你的域名/canvas`，
   关掉 VPN 用国内流量实测能打开，再算部署成功。
8. 更新代码：

```bash
git pull
docker compose up -d --build
docker compose logs -f web
```

环境变量清单（`.env.local`，不要提交 Git）：
`KLING_ACCESS_KEY`、`KLING_SECRET_KEY`、`KLING_API_BASE_URL`、
`KLING_MODEL=kling-v3`、`KLING_SOUND=on`。没填密钥时是演示模式。

已知限制：任务状态仍在进程内内存 Map，容器重启会丢任务详情；
正式收费前换数据库。香港服务器免备案，但以后迁回国内服务器时
域名需要 ICP 备案（需个体户执照）。

## 多模型创作台升级（2026-12-11）

借鉴市面多模型聚合站的通用 UX（模型列表 + 积分标价 + 底部导航），
本站原创界面与文案，未复制任何竞品品牌、文字或素材：

- 底部导航：视频 `/`、图片 `/image`、助手 `/assistant`、无限画布 `/canvas`
- 视频模型列表（积分⚡为演示标价，未接支付不扣费）：
  Seedance 2.5 15⚡/5秒（推荐，720p 有音频）、Seedance 2.5 Flash 10⚡/5秒、
  Kling 3.0 Standard 9⚡/5秒、Wan2.2 开源档 3⚡/5秒（无声，筹备中）
- 图片页：文生图 Relax 0.3⚡ / Fast 0.5⚡ / Turbo 0.7⚡ 每张，
  演示模式返回本地占位图并明确标注，不是 AI 生成、不是 MidJourney 官方服务
- 助手页：文字模式 DeepSeek 真对话（`DEEPSEEK_API_KEY`，深度思考切 v4-pro，
  无 Key 回退本地模板；游客 20 条/IP/天），「我的 Skill」本地存储
  （新建/编辑/删除、导出/导入 JSON，预置舞蹈/带货/短剧），模板拼提示词（舞蹈/带货/短剧/风景/文生图），
  可复制或带到视频/图片页，不调外部接口
- 后端按所选模型选 provider：Seedance 走火山方舟适配层
  `src/lib/seedance.ts`（`ARK_API_KEY`，模型默认
  `doubao-seedance-2-5-260628`，未实测 stub），Kling 走原适配层，
  Wan2.2 暂无后端；没配对应密钥一律演示模式返回示例视频，不花钱
- `/api/mode` 新增 `providers` 与模型目录，旧字段保持兼容

真实生成下一步：火山方舟实名 + 余额满 ¥200 开通 Seedance，
把 `ARK_API_KEY` 填到 Cloudflare Secret（勿发聊天、勿提交 Git）；
国内直连仍需香港服务器（见上文部署节），收费需个体户执照 + 微信/支付宝商户号。

## 热门提示词栏 + Cloudflare D1 数据库（2026-12-12）

- 首页新增「🔥 热门提示词」横向滚动卡片栏：封面、排名、标题、分类、作者、
  时长/比例标签，点击把提示词（截断到 500 字）、时长（5/10 秒）、比例
  （9:16/16:9）填入生成表单并滚动到提示词框；卡片带「原帖」外链。
- 数据来源：GitHub 仓库
  [apimodels/muse-video-prompts](https://github.com/apimodels/muse-video-prompts)，
  标题/分类整理为 CC BY 4.0，署名 apimodels.app；提示词归原作者，
  **商用前必须核对原帖授权**，UI 已展示每条的作者与原帖链接。
  静态兜底数据在 `src/lib/hot-prompts.ts`（12 条：MV101、MV103、MV100、
  MV099、MV093、MV115、MV129、MV055、MV052、MV141、MV152、MV170）。
- 数据库：Cloudflare D1 `ai-image-to-video-db`，`wrangler.jsonc` 里 binding 为
  `DB`。表：`generation_tasks`（生成任务持久化）、`hot_prompts`
  （热门提示词，含 author/source_url/poster_url/code 列）。
  接入代码在 `src/lib/db.ts`：本地 dev / Docker / 无绑定时自动兜底
  （内存 Map + 静态热门提示词），不抛错、不影响生成主流程。
- 接口：`GET /api/hot-prompts` 优先读 D1，空表/无库返回静态兜底
  （`source: "d1" | "fallback"`）；生成任务创建/状态变化同步写 D1，
  状态查询内存找不到时先查 D1；`/api/mode` 新增 `database: boolean`。
- Migration 用法（在 `website/` 目录，需先 `npx wrangler login`）：

```bash
npx wrangler d1 migrations apply ai-image-to-video-db --remote   # 线上库建表+种子
npx wrangler d1 migrations apply ai-image-to-video-db --local    # 本地预览库
npx wrangler d1 execute ai-image-to-video-db --remote --command "SELECT rank,title FROM hot_prompts ORDER BY rank"
```

  `migrations/0001_init.sql` 含建表、补列（author/source_url/poster_url/code）
  和 12 条种子（uses 为递减演示值）。注意：线上库已先行建好基础表，
  首次跑 migration 前确认 wrangler 的 migration 记录状态，避免重复执行
  ALTER TABLE 补列报错；代码读取已对旧表缺列做降级容错。

## 阿里云香港 Docker 部署：SQLite 持久化（2026-12-12）

搬到阿里云香港服务器（Docker standalone）后没有 Cloudflare D1 绑定，
`src/lib/db.ts` 自动切到第二后端：Node 内置 `node:sqlite` 本地文件库。

- 运行时要求 Node 24（`node:sqlite` 在 Node 22 仍需实验标志），
  Dockerfile 三个阶段已升到 `node:24-alpine`。
- 数据库文件：env `SQLITE_PATH`，Docker 里默认 `/app/data/app.db`；
  本地默认 `./data/app.db`。首次访问自动建目录、建表
  （`generation_tasks` / `hot_prompts`，与 `migrations/0001_init.sql` 一致），
  `hot_prompts` 为空时用静态 12 条种子填充。
- 持久化：`docker-compose.yml` 给 web 挂命名卷 `web_data:/app/data`，
  容器重建/升级代码数据不丢；`docker compose down -v` 会删卷，慎用。
- 接口行为不变：`GET /api/hot-prompts` 在 Docker 下返回
  `source: "sqlite"`；`/api/mode` 的 `database` 为 `true`；
  生成任务创建/状态变化写 SQLite，重启后仍可查。
- 备份：`docker cp ai-video-web:/app/data/app.db ./app-backup.db`
  （WAL 模式下另有 `app.db-wal`，稳妥做法是停容器再拷，或用
  `sqlite3 app.db ".backup backup.db"`）。恢复时把文件拷回卷内同路径。
- 与 Cloudflare D1 的区别：两边是两套独立数据库，数据不互通；
  热门提示词种子相同，但生成任务、后续在 D1 里改的热门条目
  不会自动同步到香港服务器，反之亦然。正式切到香港后以 SQLite 为准，
  Cloudflare 演示站只作备用。

## MJ 出图接入（BeatAPI 第三方接口，2026-12-12）

图片页已接入 Midjourney V8.2，经第三方 BeatAPI 接口（**非 Midjourney 官方
API**，官方无公开 API；第三方服务有停服/封号风险，正式收费前备选官方出图模型）。

- 接口：`POST https://api.beatapi.io/v1/images/tasks`（model `mj-v8.2`，
  action `generate` 一次出 4 张 / `upscale` 放大单张），
  `GET /v1/tasks/{id}` 轮询，中位完成约 93 秒，结果图 7 天后删除。
- 价格（2026-12-12 文档）：relax / relax_hd $0.055/次、fast $0.08/次、
  fast_hd $0.11/次、upscale $0.02/次；失败/被拒不扣费。
- 本站接口：`POST /api/image/generate`、`GET /api/image/status/[id]`、
  `POST /api/image/upscale`、`GET /api/image/history`（登录云端历史）；
  任务存 `image_tasks` 表（`migrations/0003_image.sql`，D1 与 SQLite 同结构）；
  `/api/mode` 的 `providers.mj` 表示是否已配密钥。
- 无密钥时演示模式：返回 4 张本地占位图并标注，不花钱。

### Jordan 开通步骤

1. 打开 https://beatapi.io 注册账号，充值（美元预付余额，建议先充 $5-10 试）。
2. 在 BeatAPI Dashboard 创建 API Key（只显示一次，妥善保存，勿发聊天）。
3. Cloudflare 后台 → Workers → `ai-image-to-video-website` → Settings →
   Variables and Secrets → 新增 Secret：名称 `BEATAPI_API_KEY`，值填刚创建的密钥，
   保存后重新部署（或等下次 push 自动部署）。
4. 打开 https://keylife.cyou/api/mode 确认 `providers.mj` 为 `true`，
   再到图片页生成一张测试（relax 一次约 $0.055）。
5. 本地/Docker 测试：把密钥填进 `.env.local` 的 `BEATAPI_API_KEY=`（勿提交 Git）。

## 阿里云百炼 Wan 接入（2026-12-14）

Wan 档已接入阿里云百炼官方 DashScope 异步 API（`src/lib/bailian.ts`）：
默认 `wan2.2-i2v-flash` 720P、固定 5 秒、无声，480P ¥0.10/秒、720P ¥0.20/秒
（以百炼控制台为准）；可选 env `DASHSCOPE_WAN_MODEL=wan2.6-i2v-flash`
（2-15 秒，本站显式关音频按无声计费）。无 Key 时 Wan 档演示模式。

### Jordan 开通步骤

1. 打开 https://bailian.console.aliyun.com ，用阿里云账号登录，开通百炼服务并实名。
2. 控制台创建 API Key（北京地域，只显示一次，勿发聊天）。
3. Cloudflare 后台 → Workers → `ai-image-to-video-website` → Settings →
   Variables and Secrets → 新增 Secret：名称 `DASHSCOPE_API_KEY`，保存后重新部署。
4. 打开 https://keylife.cyou/api/mode 确认 `providers.bailian` 为 `true`，
   选 Wan 档生成一条测试（5 秒 720P 约 ¥1.00）。
