-- Manual after review, requires 0034. UTC merge times, not production verification.
-- Re-run to resume after interruption. Preserve existing completed records.
WITH releases(code,title,stamp,url) AS (VALUES
  ('PR-146', 'PR #146 · 已验证邮箱注册时显示正确提示', '2027-01-01T11:02:02.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/146'),
  ('PR-147', 'PR #147 · 账号菜单增加注销入口', '2027-01-01T11:54:58.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/147'),
  ('PR-148', 'PR #148 · 修复画布缩放卡住', '2027-01-01T12:03:24.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/148'),
  ('PR-149', 'PR #149 · 音频按秒计费', '2027-01-01T12:19:48.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/149'),
  ('PR-150', 'PR #150 · 补充配音与动作音效说明', '2027-01-01T12:33:17.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/150'),
  ('PR-151', 'PR #151 · 修复音频场景参数与结果解析', '2027-01-01T12:42:00.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/151'),
  ('PR-152', 'PR #152 · 解除已交付对话的等待状态', '2027-01-01T13:17:50.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/152'),
  ('PR-153', 'PR #153 · 前端隐藏上游标识', '2027-01-01T13:26:42.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/153'),
  ('PR-154', 'PR #154 · 修正按秒报价精度和旧画布模型编号', '2027-01-01T13:41:25.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/154'),
  ('PR-155', 'PR #155 · 每分钟检查价格同步', '2027-01-01T14:17:32.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/155'),
  ('PR-156', 'PR #156 · 清除过期的人机验证重试提示', '2027-01-01T14:39:16.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/156'),
  ('PR-157', 'PR #157 · 修复音频计费幂等性', '2027-01-01T14:39:21.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/157'),
  ('PR-159', 'PR #159 · 新增 /api/health 健康检查接口', '2027-01-01T14:58:20.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/159'),
  ('PR-160', 'PR #160 · 新增中文 404、错误重试与加载页', '2027-01-01T15:08:31.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/160'),
  ('PR-161', 'PR #161 · 新增根级 global-error 兜底页', '2027-01-01T15:14:55.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/161'),
  ('PR-162', 'PR #162 · 未知 /api/* 返回 JSON 404', '2027-01-01T15:44:23.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/162'),
  ('PR-163', 'PR #163 · 服务端请求错误脱敏结构化日志', '2027-01-01T15:53:04.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/163'),
  ('PR-164', 'PR #164 · /api 根路径返回 JSON 404', '2027-01-01T15:58:53.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/164'),
  ('PR-165', 'PR #165 · 补 Permissions-Policy 并隐藏 X-Powered-By', '2027-01-01T16:08:04.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/165'),
  ('PR-166', 'PR #166 · 新增 /.well-known/security.txt 安全上报入口', '2027-01-01T16:15:54.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/166'),
  ('PR-167', 'PR #167 · 补 Cross-Origin-Opener-Policy 防 opener 劫持', '2027-01-01T16:22:25.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/167'),
  ('PR-168', 'PR #168 · API 请求注入 x-request-id 便于日志串联', '2027-01-01T16:29:43.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/168'),
  ('PR-169', 'PR #169 · 新增 /.well-known/change-password 改密入口', '2027-01-01T16:35:42.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/169'),
  ('PR-170', 'PR #170 · API 响应补 Cross-Origin-Resource-Policy', '2027-01-01T16:42:16.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/170'),
  ('PR-171', 'PR #171 · 根布局新增跳到主要内容链接', '2027-01-01T16:48:02.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/171'),
  ('PR-172', 'PR #172 · 补 Origin-Agent-Cluster 按源隔离', '2027-01-01T16:55:14.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/172'),
  ('PR-173', 'PR #173 · 新增 /api/version 版本接口', '2027-01-01T17:01:58.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/173'),
  ('PR-174', 'PR #174 · 补全站基础 Content-Security-Policy', '2027-01-01T17:09:24.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/174'),
  ('PR-175', 'PR #175 · Permissions-Policy 关闭广告追踪权限', '2027-01-01T17:16:58.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/175'),
  ('PR-176', 'PR #176 · 新增 /api/time 服务器时间接口', '2027-01-01T17:23:13.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/176'),
  ('PR-177', 'PR #177 · 新增 /offline 中文离线兜底页', '2027-01-01T17:39:34.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/177'),
  ('PR-178', 'PR #178 · 新增 iOS 主屏幕图标 apple-icon', '2027-01-01T17:46:55.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/178'),
  ('PR-179', 'PR #179 · 新增 512px 通用高清图标 icon', '2027-01-01T17:53:10.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/179'),
  ('PR-181', 'PR #181 · 音频页增加个人历史、播放下载和账号余额', '2027-01-01T18:26:20.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/181'),
  ('PR-182', 'PR #182 · 语言页仅为 7 个已确认模型开放图片附件并按用量结算', '2027-01-01T23:01:55.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/182'),
  ('PR-183', 'PR #183 · 视频页按线路限制多图预览，保留真实首尾帧并移除模拟帧模式', '2027-01-01T23:02:11.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/183'),
  ('PR-189', 'PR #189 · 语言批：接入15条Claude模型（未真测）', '2027-01-02T00:36:41.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/189'),
  ('PR-190', 'PR #190 · 图片批：接入7条图片模型（未真测）', '2027-01-02T00:37:11.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/190'),
  ('PR-191', 'PR #191 · 视频批：接入23条视频模型（未真测）', '2027-01-02T00:37:29.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/191'),
  ('PR-192', 'PR #192 · 音频接入 27 个模型，按单位结算并支持多轨与转写历史', '2027-01-02T00:38:14.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/192'),
  ('PR-193', 'PR #193 · Wan3 AC 标暂不可用（上游已下线）', '2027-01-02T01:02:18.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/193')
)
INSERT INTO ops_todos(id,code,title,description,status,created_at,updated_at,completed_at)
SELECT 'todo-' || code,code,title,url,'done',stamp,stamp,stamp FROM releases WHERE true
ON CONFLICT(code) DO UPDATE SET status='done',completed_at=excluded.completed_at,
  updated_at=max(ops_todos.updated_at,excluded.updated_at),version=ops_todos.version+1
WHERE ops_todos.status IN ('pending','doing','blocked','testing','ready');

WITH releases(code,title,stamp,url) AS (VALUES
  ('PR-146', 'PR #146 · 已验证邮箱注册时显示正确提示', '2027-01-01T11:02:02.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/146'),
  ('PR-147', 'PR #147 · 账号菜单增加注销入口', '2027-01-01T11:54:58.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/147'),
  ('PR-148', 'PR #148 · 修复画布缩放卡住', '2027-01-01T12:03:24.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/148'),
  ('PR-149', 'PR #149 · 音频按秒计费', '2027-01-01T12:19:48.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/149'),
  ('PR-150', 'PR #150 · 补充配音与动作音效说明', '2027-01-01T12:33:17.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/150'),
  ('PR-151', 'PR #151 · 修复音频场景参数与结果解析', '2027-01-01T12:42:00.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/151'),
  ('PR-152', 'PR #152 · 解除已交付对话的等待状态', '2027-01-01T13:17:50.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/152'),
  ('PR-153', 'PR #153 · 前端隐藏上游标识', '2027-01-01T13:26:42.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/153'),
  ('PR-154', 'PR #154 · 修正按秒报价精度和旧画布模型编号', '2027-01-01T13:41:25.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/154'),
  ('PR-155', 'PR #155 · 每分钟检查价格同步', '2027-01-01T14:17:32.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/155'),
  ('PR-156', 'PR #156 · 清除过期的人机验证重试提示', '2027-01-01T14:39:16.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/156'),
  ('PR-157', 'PR #157 · 修复音频计费幂等性', '2027-01-01T14:39:21.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/157'),
  ('PR-159', 'PR #159 · 新增 /api/health 健康检查接口', '2027-01-01T14:58:20.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/159'),
  ('PR-160', 'PR #160 · 新增中文 404、错误重试与加载页', '2027-01-01T15:08:31.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/160'),
  ('PR-161', 'PR #161 · 新增根级 global-error 兜底页', '2027-01-01T15:14:55.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/161'),
  ('PR-162', 'PR #162 · 未知 /api/* 返回 JSON 404', '2027-01-01T15:44:23.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/162'),
  ('PR-163', 'PR #163 · 服务端请求错误脱敏结构化日志', '2027-01-01T15:53:04.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/163'),
  ('PR-164', 'PR #164 · /api 根路径返回 JSON 404', '2027-01-01T15:58:53.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/164'),
  ('PR-165', 'PR #165 · 补 Permissions-Policy 并隐藏 X-Powered-By', '2027-01-01T16:08:04.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/165'),
  ('PR-166', 'PR #166 · 新增 /.well-known/security.txt 安全上报入口', '2027-01-01T16:15:54.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/166'),
  ('PR-167', 'PR #167 · 补 Cross-Origin-Opener-Policy 防 opener 劫持', '2027-01-01T16:22:25.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/167'),
  ('PR-168', 'PR #168 · API 请求注入 x-request-id 便于日志串联', '2027-01-01T16:29:43.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/168'),
  ('PR-169', 'PR #169 · 新增 /.well-known/change-password 改密入口', '2027-01-01T16:35:42.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/169'),
  ('PR-170', 'PR #170 · API 响应补 Cross-Origin-Resource-Policy', '2027-01-01T16:42:16.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/170'),
  ('PR-171', 'PR #171 · 根布局新增跳到主要内容链接', '2027-01-01T16:48:02.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/171'),
  ('PR-172', 'PR #172 · 补 Origin-Agent-Cluster 按源隔离', '2027-01-01T16:55:14.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/172'),
  ('PR-173', 'PR #173 · 新增 /api/version 版本接口', '2027-01-01T17:01:58.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/173'),
  ('PR-174', 'PR #174 · 补全站基础 Content-Security-Policy', '2027-01-01T17:09:24.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/174'),
  ('PR-175', 'PR #175 · Permissions-Policy 关闭广告追踪权限', '2027-01-01T17:16:58.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/175'),
  ('PR-176', 'PR #176 · 新增 /api/time 服务器时间接口', '2027-01-01T17:23:13.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/176'),
  ('PR-177', 'PR #177 · 新增 /offline 中文离线兜底页', '2027-01-01T17:39:34.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/177'),
  ('PR-178', 'PR #178 · 新增 iOS 主屏幕图标 apple-icon', '2027-01-01T17:46:55.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/178'),
  ('PR-179', 'PR #179 · 新增 512px 通用高清图标 icon', '2027-01-01T17:53:10.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/179'),
  ('PR-181', 'PR #181 · 音频页增加个人历史、播放下载和账号余额', '2027-01-01T18:26:20.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/181'),
  ('PR-182', 'PR #182 · 语言页仅为 7 个已确认模型开放图片附件并按用量结算', '2027-01-01T23:01:55.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/182'),
  ('PR-183', 'PR #183 · 视频页按线路限制多图预览，保留真实首尾帧并移除模拟帧模式', '2027-01-01T23:02:11.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/183'),
  ('PR-189', 'PR #189 · 语言批：接入15条Claude模型（未真测）', '2027-01-02T00:36:41.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/189'),
  ('PR-190', 'PR #190 · 图片批：接入7条图片模型（未真测）', '2027-01-02T00:37:11.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/190'),
  ('PR-191', 'PR #191 · 视频批：接入23条视频模型（未真测）', '2027-01-02T00:37:29.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/191'),
  ('PR-192', 'PR #192 · 音频接入 27 个模型，按单位结算并支持多轨与转写历史', '2027-01-02T00:38:14.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/192'),
  ('PR-193', 'PR #193 · Wan3 AC 标暂不可用（上游已下线）', '2027-01-02T01:02:18.000Z', 'https://github.com/tonjohnson763-glitch/ai-image-to-video-website/pull/193')
)
INSERT INTO ops_changelog(id,todo_id,title,body,kind,created_at)
SELECT 'log-' || r.code,t.id,r.title,r.url,'release',r.stamp
FROM releases r JOIN ops_todos t ON t.code=r.code
WHERE t.status='done' AND NOT EXISTS (
  SELECT 1 FROM ops_changelog c WHERE c.kind='release'
    AND (c.todo_id=t.id OR c.body=r.url OR c.title=r.title)
);
