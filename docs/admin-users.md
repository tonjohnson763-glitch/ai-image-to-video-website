# Keylife 注册用户后台 V1.0 复核记录

分支 `feat/admin-registered-users`，基线 `0d985f1082e14c378ef3e9e1c09f6e975d2a126b`。实现提交 `1f8859338cc6b7a87583232bf6afd0d7bb9a01ad`，补充测试 `4462c6729c8eefed889144a5d11dc708b7da460b`。仅本地合成数据与模拟依赖。未合并，未访问生产库，未执行远端迁移，未发布。

[35 项验收清单](Acceptance.csv) · [基线表列、索引、触发器及入口](admin-users-baseline.txt) · [查询计划和五分钟采样](admin-users-performance.txt)

## 改动及权限边界

|范围|实现及复核点|
|---|---|
|后台|原有 /admin 的概览和用户标签接入 users.tsx、users.css。六项统计按北京时间计算。邮箱搜索只发 POST。按需加载资料、流水、生成、兑换、审计。客户内容默认隐藏。|
|鉴权|admin-session.ts 与原后台及操作记录共用管理员会话。ADMIN_USERS_MODE 缺省 off，read 不授权写，write 仍要求会话、来源、同源头、JSON、确认、版本及幂等。OPS_MODE 独立。每会话每分钟读 60、写 10。共享主体 admin:console 无法证明具体自然人。|
|查询|admin-user-read.ts 只取当前页，按用户与引用合并。wan_jobs、generation_tasks、eva_calls、独立 image_tasks 四源。图片以 EVA 主单结算，错配只提示。旧演示不计总数。未知金额保留空值。游标签名覆盖查询条件和归属。|
|写入|原 POST /api/admin 调用 adminAction。admin-user-write.ts 核查账本、回执、触发器和管理员有效期，D1 或 SQLite 事务写入。仅通过账本触发器调积分。旧 ±100 请求缺快照或确认会被拒。审计与回执只追加。|
|会话与业务|auth.ts 按密码验证时的版本条件签发。禁用沿用 revoke_disabled，启用及重置要求重登。失效 Cookie 不降为游客。演示落库、生成提交、两种兑换和队列均纳入复核。已发单保留回查。活跃事件按五分钟和跨日边界合并，历史为空。画布只接收显式手动标志，现有自动同步不计活跃。|
|基线兼容|旧包测试仍断言已从公开接口移除的供应商字段，改为验证字段隐藏、公开模型可用性和价格。旧调账测试加完整迁移、管理员会话和确认字段。首页预设导入改为可取消的微任务，解决基线 lint 错误。未改变计价、供应商或生产配置。|

## 本地验证

Node 24.22.3，npm 11.19.1。命令无独立计数时仅按整条命令退出码记录。早期失败包括工作区残留类型、旧接口断言、SQLite 调账误查 D1、流水参数顺序和兑换联表歧义，均修复后复测。隔离测试没有调用真实供应商或发送真实邮件。

|命令|退出码|证据|
|---|---:|---|
|npm ci|0|同一 package.json 与 lockfile 的临时目录，使用可写 npm 缓存|
|npm run check:migrations|0|0001 至 0037 连续|
|npx --no-install next typegen|0|移出旧 .next 后重建|
|npx --no-install tsc --noEmit|0|无类型错误|
|npm run lint|0|0 错误，3 条既有警告，涉及 model-diff、hot-prompts、language|
|npm test|0|455 项，454 通过，0 失败，1 项长测单跑|
|ADMIN_PERF=1 node --test --test-name-pattern='A30 synthetic' tests/paid.test.mjs|0|1 通过，0 失败，0 跳过。301 秒，六次 5.52–34.08 ms。此为查询层本地样本，非网络时延。|
|npm run build|0|Next 生产构建|
|npm run test:upgrade|0|Wrangler 本地旧数据升级；另有 A31 覆盖 0036 → 0037、重复检查及缺列拒写|
|npm run test:cloudflare|0|本地迁移、并发、队列、预算竞争、结算对账|
|npm run build:worker|0|OpenNext 本地配置打包|
|npm run test:default|0|0007、登录、演示、历史及受限付费入口|
|npm run test:package|0|完整 Worker、D1 用户搜索与调账重放、禁用启用、EVA、模拟对象存储和队列|
|node tests/admin-users-browser.mjs|0|五视口及 A29。使用独立 Chromium、临时 SQLite、随机本地凭据。脚本依赖 playwright-core 1.66.1，可通过 NODE_PATH 指定安装目录，CHROMIUM 指定可执行文件。|

D1 合成库首页 20 人，三条查询分别读取 1、21、579 行，不含会话鉴权和限流。五分钟采样使用同等规模本地 SQLite。搜索分页的行号上界排除后续插入；已有账户的余额与活跃仍可变化。账户切换与资金操作应以重新加载的资料为准。

## 小贾签收前

1. 未验证项保持阻塞。核对本次 PR 最终提交和主站、HK 当前构建，确认可恢复点、代理、Cookie 隔离与实际数据库绑定。显式 SQLITE_PATH 可能指向独立 SQLite。任何一站读到不同数据都不得开启写入。
2. 在获授权的发布窗口，先检查每个实际库的迁移历史。对比用户数、余额、冻结、未结任务、兑换、流水和审计基线。只由迁移工具顺序执行未应用项，每个实际库一次。0037 仅新增 last_seen_at、查询索引及不可变回执。勿手动重放 ALTER。核对外键、积分及结构指纹。触发器定义漂移会拒绝写入。
3. 先 read，主站与 HK 分别重新登录并强刷 /admin，双向比对资料、任务、余额、流水及审计。确认无缓存串户后才由小贾按授权开启 write。仅用专用账户做 +0.1 和 −0.1，冻结不变、可用恢复原值、回执各一。禁用和重置会撤销会话，启用后必须重新登录。记录两站时间、版本和脱敏证据。
4. 如发生越权、敏感信息泄漏、余额或冻结不符、跨站不一致或异常 503，立即双站设 off，必要时封闭后台写入口并撤销管理会话。保留现场与审计，回退至已验证的应用构建。旧版有不识别此开关的调账入口，回退时继续封闭该入口。保留加法迁移与回执，禁止删除历史、清零冻结或直接改余额；差错按授权使用独立编号的补偿流水。恢复前重新对账并核实在途任务。

只读核对示例

```sql
SELECT name FROM d1_migrations ORDER BY id;
PRAGMA foreign_key_check;
SELECT count(*),sum(round(credits*10)),sum(round(frozen*10)) FROM users;
SELECT count(*) FROM credit_check
 WHERE round(credits*10)<>round(ledger_available*10)
    OR round(frozen*10)<>round(ledger_frozen*10);
SELECT count(*) FROM admin_user_receipts r LEFT JOIN admin_audit a USING(request_id)
 WHERE a.request_id IS NULL;
```

## 待同步文案

未获得现有后台的可写非生产会话。未切换 OPS_MODE，未改生产数据。由小贾在既有“注册用户后台操控端”待办补录本 PR、最终 SHA、0037、主站与 HK 检查项、阻塞项及回退标记。发布验收后再写更新日志并同步到现有 Keylife 空间，不新建空间。

更新日志草案（待签收）　后台新增注册用户查询、账户状态、生成与积分对账、兑换和操作审计。支持按 0.1 积分调整、禁用启用与会话重置。发布记录附实际版本、双站验收结果和回退状态，排除客户信息和内部操作原因。
