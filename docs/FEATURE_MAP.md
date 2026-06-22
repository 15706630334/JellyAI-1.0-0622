# JellyAI 功能文件映射

这份文档用于帮助技术快速定位当前客户测试版的功能入口。

## 用户端导航

主要文件：

- `packages/client/src/components/layout/AppSidebar.vue`
- `packages/client/public/jellyai-demo.js`
- `packages/client/public/jellyai-demo.css`

当前展示：

- 对话
- 搜索
- 频道
- 记忆
- 设置
- 报价表更新
- 工单反馈

## 报价表更新

主要文件：

- `packages/client/public/jellyai-demo.js`
- `packages/client/public/jellyai-demo.css`

说明：

- 当前客户测试版以前端展示和跳转为主。
- 报价表上传、物流知识问答库上传会跳转到独立后台地址。
- 不要在前端代码中写入后台密码。

## 工单反馈

用户端相关：

- `packages/client/public/jellyai-demo.js`
- `packages/client/public/jellyai-demo.css`
- `packages/client/src/components/hermes/chat/ChatInput.vue`
- `packages/client/src/components/hermes/chat/MessageItem.vue`

管理后台相关：

- `services/jelly-gateway/public/admin.js`
- `services/jelly-gateway/public/admin.css`
- `services/jelly-gateway/src/routes/tickets.ts`
- `services/jelly-gateway/migrations/009_feedback_tickets.sql`
- `services/jelly-gateway/migrations/010_feedback_ticket_numbers.sql`

说明：

- 用户选择对话后才能提交工单反馈。
- 工单号从 `0001` 开始生成。
- 管理后台可以查看并修改待处理、处理中、已处理状态。

## 技能按钮

主要文件：

- `packages/client/src/components/hermes/chat/ChatInput.vue`
- `packages/skills/logistics-quote`

说明：

- 当前按钮用于在用户输入内容前追加预设提示词，引导 Hermes 调用物流报价 Skill。

## 用户授权登录

用户端：

- `packages/client/src/views/LoginView.vue`
- `packages/client/src/api/jelly.ts`
- `packages/client/src/config/jellyai.ts`

网关：

- `services/jelly-gateway/src/routes/auth.ts`
- `services/jelly-gateway/src/auth.ts`
- `services/jelly-gateway/src/entitlements.ts`

说明：

- 授权码、租户、积分和设备绑定由网关控制。
- 真实密钥和数据库不放入源码包。

## 管理后台

页面：

- `services/jelly-gateway/public/admin.html`
- `services/jelly-gateway/public/admin.js`
- `services/jelly-gateway/public/admin.css`

接口：

- `services/jelly-gateway/src/routes/admin.ts`
- `services/jelly-gateway/src/routes/auth.ts`
- `services/jelly-gateway/src/routes/model-proxy.ts`
- `services/jelly-gateway/src/routes/tickets.ts`
- `services/jelly-gateway/src/routes/wecom.ts`

## 企业微信 WeCom

主要文件：

- `services/jelly-gateway/src/routes/wecom.ts`
- `services/jelly-gateway/migrations/007_wecom_channels.sql`
- `services/jelly-gateway/migrations/008_wecom_customer_service_bot.sql`
- `packages/server/src/controllers/hermes/weixin.ts`
- `packages/server/src/routes/hermes/weixin.ts`

说明：

- 企业微信能否回复取决于 Bot ID、Secret、回调配置、home channel、模型网关和远程 agent 状态。

## 不建议随意改的区域

- `packages/server/src/db`
- `packages/server/src/services/hermes/agent-bridge`
- `services/jelly-gateway/src/db.ts`
- `services/jelly-gateway/migrations`
- `packages/client/src/stores/hermes`

这些区域影响数据结构、会话状态、模型调用或数据库迁移。客户演示版的小修改优先放在前端展示层或配置层。
