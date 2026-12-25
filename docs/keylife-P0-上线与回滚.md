# keylife.cyou 上线与恢复预案（未执行）

本文件仅供审批。每一阶段分别由 Jordan 授权，记录操作者、时间、版本、核查结论。生产真实链路仍被代码锁定。严禁发布测试包、测试变量或开放测试域名。

## 1. 只读预检及备份

先确认账号、环境、Worker 路由、DB 绑定及库 ID，保存旧 Worker 版本号、绑定、兼容日期、消费者和定时器配置。在获准的 D1 控制台只读执行下列查询，记录聚合结果。若迁移表缺失或版本和 schema 不符，先逐项核对，特别检查 0007 已由运行时补列的情况。禁止盲目重跑 ALTER。

```sql
SELECT name,type FROM sqlite_schema WHERE type IN ('table','view','trigger') ORDER BY name;
SELECT name,applied_at FROM d1_migrations ORDER BY id;
PRAGMA table_info(users);
PRAGMA foreign_key_check;
PRAGMA quick_check;
SELECT count(*),sum(email_verified_at IS NOT NULL) FROM users;
SELECT count(*) FROM generation_tasks;
SELECT count(*) FROM sessions;
SELECT count(*) FROM auth_tokens;
```

确认停写窗口，冻结兑换、调账、注册、生成和清理，排空或暂停消费者，确认没有活动写入再做最终快照。记录 D1 Time Travel 时间和 bookmark，确认恢复窗口。待批准的操作命令仅限受控运维机，导出文件加密、限权、校验哈希，不入 Git。

```sh
npx wrangler d1 time-travel info DB --config wrangler.jsonc
npx wrangler d1 export DB --remote --config wrangler.jsonc --output="$SECURE_DIR/before.sql"
sha256sum "$SECURE_DIR/before.sql"
npx wrangler d1 migrations list DB --remote --config wrangler.jsonc
```

在隔离库恢复演练并核对行数、触发器和约束。已有积分表时先保存各类流水数量与金额、用户余额合计、任务状态分布、未完成订单和成本记录。迁移前另存加密在途清单，0009 会处理旧任务，0010 清除临时链接，只允许凭供应商 ID 重新查询。无法重查的旧单须先核查。

## 2. 增量及放行条件

确认已完成至 0007，只允许待执行列表为下列连续后缀。0008_credits.sql 创建积分和任务，0009_paid_safety.sql 迁移快照与风控，0010_delivery.sql 添加到期时间、成本视图和审计。任一步失败立即停止，核对迁移记录及实际结构再处理，禁止跳号。审批后在固定提交执行一次下列命令，已执行项不重放。

```sh
npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc
```

复查上方 SQL 并逐项对比。以下聚合在对应表已存在时迁移前后均执行，视图校验分别从 0009 和 0010 起执行。冻结与流水差异、重复终态、外键错误均须为零，解释期初流水变动。逐笔复核跨日任务、旧单及异常成本。实际成本为空表示未知，不能按零处理。确认时间不代表实际扣费时间，以供应商账单为准。

```sql
SELECT sum(credits),sum(frozen) FROM users;
SELECT sum(disabled) FROM users; -- 0009 起
SELECT kind,count(*),sum(amount) FROM credit_ledger GROUP BY kind;
SELECT state,count(*),sum(credits) FROM wan_jobs GROUP BY state;
SELECT count(*) FROM credit_check WHERE credits<>ledger_available OR frozen<>ledger_frozen;
SELECT ref FROM credit_ledger WHERE kind IN ('settle','refund') GROUP BY ref HAVING count(*)>1;
SELECT count(*) FROM admin_audit;
SELECT day,sum(budget_fen),sum(actual_cost_fen IS NULL),sum(delta_fen>0) FROM wan_cost_check GROUP BY day;
SELECT count(*) FROM wan_jobs WHERE state='completed' AND video_expires_at IS NULL;
SELECT paused,failures,pause_version FROM wan_health;
```

## 3. 资源、密钥及开关

- 审批后配置私有 VIDEOS 桶，禁用公开访问和早于业务清理的生命周期规则。ASSETS 静态目录、DB、WAN_QUEUE 生产者和消费者、失败队列和积压告警、每分钟 Cron 分别核验。先保持消费者及 Cron 暂停。生产 main 待授权指向 worker.js，保留 OpenNext 导出，核对 nodejs_compat、兼容日期、压缩体积及平台配额。私有 API 不设缓存规则，关闭带查询串日志，禁存临时链接。
- Secret 仅由授权人员配置。DASHSCOPE_API_KEY 用于同地域百炼，ADMIN_SECRET 用于独立管理鉴权，RESEND_API_KEY 用于邮件，TURNSTILE_SECRET_KEY 用于人机验证。非密配置检查 DASHSCOPE_WORKSPACE_ID、DASHSCOPE_REGION、SITE_URL、MAIL_FROM、Turnstile 站点配置、WAN_ADMISSION。不得将任何密钥编入前端。
- 先设置 WAN_ADMISSION=closed。当前 transportEnabled 仅允许隔离夹具。真实传输需另审代码、移除测试路径、配置经核验的精确 HTTPS 主机并重新构建，要求生产开关显式授权才允许下单。严禁传入离线编译常量。先部署关闭接单版本，验证认证、报价、私有缓存和回滚，核对迁移后历史到期清单再启用消费者、Cron。确认三次故障暂停可用。最后才在独立访问限制下放行测试账号，解除模型暂停不能替代接单开关。
- 停止时先关闭接单并核实 HTTP 503，保留查询、转存和对账。未发送单按未提交处理，sending 不明单转核查，不重投付费创建。正常排空后暂停消费者和 Cron。发生重复下单风险时立即暂停二者，保留队列、失败队列和 D1 快照。修复后先按 ID 对账，再恢复消费。不可清空消息或按超时自动退款。

## 4. 首笔授权验证及停止规则

仅批准一次 480P 首帧 5 秒。香港专属域名、happywan、first_frame、adaptive、异步头，拒绝默认时长和公共域名。确认账号权限、余额、预算余量、冻结前基线与输入临时 URL 可达性。测试账号仅提交一次，核对 75 积分、300 分模型估算、360 分预占，记录任务号后立即关闭新单。观察每约 15 秒查询原单。未知文件域名只核查主机和任务号，向官方确认归属、访问范围、重定向和 DNS 安全，另审白名单后重查原单。不得重建订单。检查私有 R2、本人下载、他人拒绝、到期和唯一结算。

逐项对账输入秒数、输出秒数、地域、模型、费率及税费。按输入 0 秒和输出 5 秒估算模型费 150 分，实际以账单为准。后台填写已核实分值及原因，复核差额和审计。重复费用、超过预占、无法识别域名、账单缺失、交付失败或状态不一致均保持关闭并上报。720P 或追加花费需重新审批。

## 5. 故障恢复

关闭接单、暂停清理和相关写入，保存故障后第二份加密快照、当前 bookmark、队列深度和对象清单。经授权在 Workers 版本面板回滚至已记录的兼容版本，单独核对绑定、路由、消费者和 Cron。旧代码不兼容新库时只提供维护页，禁用旧写路径，优先向前修复。Worker 回滚不会回滚数据库或 R2。

先在隔离库恢复迁移前导出，按已审修复迁移升级。以快照间差异提取新增用户、兑换占用、流水 ref、任务幂等键、供应商 ID、真实费用及审计，逐笔与 R2 和账单核对。按依赖顺序仅重放缺失业务事件一次，避免触发器与余额双写，禁止重复提交供应商。重跑一致性 SQL 并由两人核对后另批切换。确需 Time Travel 原库恢复时先保全全部增量和回退点，停写恢复后完成同样的差异回放再放流。无法对齐的记录隔离人工核查，禁止删除新表、覆盖新账本或恢复已过期下载。

## D-2 本地入口验证与生产配置

| 项目 | 旧库兼容测试入口 | 完整入口（部署需另批） |
|---|---|---|
| main | .open-next/worker.js | worker.js，继续导出并调用同一 OpenNext 模块 |
| 基础资源 | ASSETS 指向 .open-next/assets，测试库迁移至 0007 | 沿用同环境 ASSETS、DB，确认 0008 至 0013 及关键约束齐全 |
| 交付资源 | 不要求 R2、Queues 或定时器 | 私有 B2 或绑定私有 R2 VIDEOS 桶、WAN_QUEUE 生产者及同名队列消费者。生产批量 1、重试 5，另审失败队列和告警 |
| 定时任务 | 无 | 每分钟一次，恢复原任务并小批清理。启用前先复核待删清单 |
| 接单 | WAN_ADMISSION=closed | 切换和回滚期间同样保持 closed，真实传输另有代码锁 |
| 本地验证 | npm run test:default | npm run test:package |

先运行 `npm run build:worker`。两项测试复用构建产物，对照 `wrangler.jsonc` 核验完整入口、兼容日期和兼容标志。各自从 `wrangler.local.json` 生成临时配置，使用独立本地 D1。旧库测试关闭接单，禁用出站，不定义离线供应商标记，不启用队列和定时器。完整包在内存打包时定义测试标记，使用本地 R2、队列和模拟供应商，禁止发布该包。

两组测试都显式使用内部访问和单个测试邮箱白名单。游客、未验证用户、已验证普通用户在 `/api/mode` 看到演示模式，下单分别返回 401、403、403。已验证白名单用户仅在完整离线包中可模拟下单。旧库保留演示历史，付费能力返回 503，不自动建表。

预览、生产分别配置 APP_ORIGIN。只允许运维核验过的 HTTPS 站点源，如预览环境独立的固定域名，禁止跨环境共用桶、队列、DB 或生产回读地址。不得从请求 Host、转发头、SITE_URL 或任意客户端字段推断。未验证的分支预览应留空并关闭接单。首帧路径含短时授权参数，检查平台访问日志、错误采集和代理脱敏策略，禁止记录查询串。应用不输出首帧令牌。真实付费前另验外部可达性。

数据库能力不足时保留演示和旧历史，关闭积分兑换和真实下单。D1 结构变更只走批准的迁移。管理员登录按 Cloudflare 来源地址的带密钥摘要计数，15 分钟内连续失败 5 次后窗口内拒绝登录，成功清零。未提供可信来源的本地请求共用一个计数。此策略不代替边缘防护。

客户端需与接口同步更新。480P 使用 happywan480，720P 使用 happywan-720，均为 5 秒，供应商侧模型仍为 happywan。旧 wan2.2 和未知 ID 返回 400，Seedance 只允许演示。切换时提示旧页面刷新，避免过期的模型 ID。

## 3. 生产交付能力与迁移核查（配置已补，未创建资源）
- `wrangler.jsonc` 声明入口 `worker.js`、队列 `WAN_QUEUE=keylife-wan`、每分钟 Cron 和 D1 `DB`。`previews:{}` 不继承生产绑定。默认存储由同一 Worker 环境的 `B2_ENDPOINT`、`B2_BUCKET`、`B2_KEY_ID`、`B2_APPLICATION_KEY` 配置。无法从标准端点推断区域时需提供 `B2_REGION`。可选私有 R2 绑定 `VIDEOS` 优先。配置本身不创建资源。
- 接单与在途分离：`XPIVOT_ADMISSION/WAN_ADMISSION=closed` 只停新单/未提交任务（退款），已提交上游的 polling/copying 任务继续查询、下载、结算；`XPIVOT_ENABLED=false` 才停在途处理（转人工核查）。
- 真实访问隔离：默认 `PAID_ACCESS=internal`，仅 `PAID_INTERNAL_USER_IDS/PAID_INTERNAL_EMAILS` 白名单已验证用户可下真实单，空名单全拒；公开须显式 `PAID_ACCESS=public`。
- 迁移只读核查：`npm run check:migrations`（本地序列+期望 `d1_migrations` 清单）；`node scripts/check-migrations.mjs --remote` 只读列远端 `d1_migrations` 对比，禁止据此自动 apply。期望连续 0001–0013，无跳号、无额外记录；0007 运行时补列须单独核对。
