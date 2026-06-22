# 部署说明

本文档面向技术人员，用于把当前 JellyAI 客户测试版部署到新服务器。

## 运行环境

建议：

- Node.js 23+
- npm
- PostgreSQL
- Nginx
- Linux 服务器

## 用户端和 Hermes 后端

安装依赖：

```bash
npm install
```

开发启动：

```bash
npm run dev
```

构建：

```bash
npm run build
```

生产部署时，前端构建产物和后端启动方式需要结合服务器进程管理工具配置。

## JellyAI 网关和管理后台

进入网关目录：

```bash
cd services/jelly-gateway
npm install
```

复制环境变量模板：

```bash
cp .env.example .env
```

然后由服务器管理员填写真实配置。不要把真实 `.env` 提交或重新打包。

开发启动：

```bash
npm run dev
```

生产构建：

```bash
npm run build
npm run start:prod
```

## 数据库

数据库迁移文件在：

```text
services/jelly-gateway/migrations
```

新服务器需要创建 PostgreSQL 数据库，并按迁移文件顺序初始化。

如果需要迁移线上客户、积分、工单、授权码、企业微信配置，需要从旧服务器单独导出数据库。源码包不包含生产数据库。

## 腾讯云示例

腾讯云部署示例在：

```text
deploy/tencent-cloud
```

其中包含：

- `docker-compose.yml`
- Nginx 配置示例
- `.env.example`
- README

真实证书、真实 `.env`、数据库备份不包含在源码包中。

## 部署后检查

建议检查：

1. 用户端可以打开
2. 授权码可以登录
3. 管理后台可以打开
4. 工单反馈列表正常
5. 报价表更新入口正常跳转
6. 模型路由显示已配置
7. 企业微信配置项存在
