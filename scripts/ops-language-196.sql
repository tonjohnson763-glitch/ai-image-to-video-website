-- Manual handoff only. No migration, production assertion, or completion event.
-- May be re-run. Preserve any existing status and all prior history.
INSERT INTO ops_todos(id,code,title,description,priority,status,created_at,updated_at)
VALUES('todo-KL-LANGUAGE-196','KL-LANGUAGE-196','语言页切回后发送恢复及双站实机验收',
  '切页后模型与附件丢失，挂起核查阻塞追问。#196 修复草稿恢复、原键核查、流和锁清理。小贾核实 0044、切流、记录双站版本和真机结果。见 docs/language-resume-196.md。',
  'P1','pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
ON CONFLICT(code) DO NOTHING;

INSERT INTO ops_changelog(id,todo_id,title,body,kind,created_at)
SELECT 'log-KL-LANGUAGE-196-local',id,'语言页切换恢复和 13 项隔离回归',
  'PR #196 修复模型和附件恢复、核查超时、旧回调覆盖及重复发送。Chromium 与 SQLite 已验证切页、刷新、流式追问、原键结算、退款、验证码、触屏模拟、音频报价与后台口令。交接时尚未部署，双站、Edge 和手机实机未验证。https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/196',
  'note',strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM ops_todos WHERE code='KL-LANGUAGE-196'
ON CONFLICT(id) DO NOTHING;

INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
SELECT 'evt-KL-LANGUAGE-196-local',id,'changelog:note','PR #196 本地测试和上线交接',
  '{"changelogId":"log-KL-LANGUAGE-196-local"}','KL-LANGUAGE-196-local',strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM ops_todos WHERE code='KL-LANGUAGE-196'
ON CONFLICT(idempotency_key) DO NOTHING;
