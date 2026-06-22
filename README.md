# JellyAI Product v1.0 Clean Source

这是 JellyAI 物流产品客户测试版 1.0 的干净源码目录。

本目录只保留当前版本需要的用户端、Hermes 后端、JellyAI 管理后台/网关、物流报价 Skill、腾讯云部署示例和交付文档。历史压缩包、旧分支目录、本地运行数据库、日志、依赖目录和编译产物均未放入。

## 目录说明

```text
packages/client/              用户端前端，基于 hermes-web-ui 修改
packages/server/              Hermes Web UI 后端
packages/skills/logistics-quote/
                              物流报价 Skill
services/jelly-gateway/       JellyAI 管理后台和云端网关
deploy/tencent-cloud/         腾讯云部署示例配置
scripts/                      构建、打包、检查脚本
docs/                         架构、功能映射、部署、发版说明
```

## 技术先看这几份文档

1. `docs/ARCHITECTURE.md`：用户端、后端、管理后台之间的关系
2. `docs/FEATURE_MAP.md`：当前 JellyAI 功能对应的文件
3. `docs/DEPLOYMENT.md`：新服务器部署说明
4. `docs/RELEASE_PROCESS.md`：以后如何打包，哪些内容不能进包

## 本地开发

```bash
npm install
npm run dev
```

JellyAI 管理后台/网关：

```bash
cd services/jelly-gateway
npm install
npm run dev
```

## 打包干净源码

```bash
bash scripts/package-source.sh
```

脚本会生成一个源码 zip，并自动检查是否误放入数据库、日志、真实环境变量、依赖目录或历史压缩包。

## 注意

- 不要把真实 `.env`、数据库、日志、证书、服务器密码放进源码包。
- 不要把 `node_modules`、`dist`、`release` 放进源码包。
- 客户演示版优先通过前端隐藏、mock、配置层实现，不建议大改底层架构。
