# JellyAI 架构说明

当前版本由三块组成：

```text
用户浏览器
  |
  | 访问 JellyAI 用户端
  v
packages/client
  |
  | 调用 Hermes Web UI 后端
  v
packages/server
  |
  | JellyAI 托管模式、授权、模型路由、技能调用
  v
services/jelly-gateway
  |
  | PostgreSQL / 模型供应商 / 企业微信 / 管理后台
  v
云端服务
```

## 用户端

位置：`packages/client`

负责：

- 聊天界面
- 左侧导航
- 报价表更新入口
- 工单反馈入口
- 技能按钮
- 登录授权界面

客户演示相关的部分前端展示逻辑集中在：

- `packages/client/public/jellyai-demo.js`
- `packages/client/public/jellyai-demo.css`

## Hermes 后端

位置：`packages/server`

负责：

- Hermes 原有接口
- 会话、模型、技能、配置等后端能力
- JellyAI 托管模式适配
- 调用云端网关

## JellyAI 网关和管理后台

位置：`services/jelly-gateway`

负责：

- 管理后台页面
- 客户授权
- 积分管理
- 模型路由
- 工单反馈
- 企业微信接入
- 报价表/知识资料上传后台入口

管理后台静态页面：

- `services/jelly-gateway/public/admin.html`
- `services/jelly-gateway/public/admin.js`
- `services/jelly-gateway/public/admin.css`

网关接口：

- `services/jelly-gateway/src/routes`

数据库迁移：

- `services/jelly-gateway/migrations`

## 部署层

腾讯云部署示例位于：

- `deploy/tencent-cloud`
- `services/jelly-gateway/deploy/tencent-cloud`

真实服务器的 `.env`、数据库和证书不在源码包中，需要部署时单独配置。
