# 发版和打包规则

## 目标

每次交付给技术或客户前，只从干净源码目录打包，避免把历史版本、运行数据、依赖目录和敏感配置混进去。

## 禁止进入源码包的内容

```text
node_modules/
dist/
release/
.git/
.env
*.db
*.db-shm
*.db-wal
*.log
*.pid
*.zip
*.tar.gz
.jellyai-home/
data/
packages/server/data/
services/jelly-gateway/data/
services/jelly-gateway/node_modules/
services/jelly-gateway/dist/
```

## 推荐打包方式

在本目录执行：

```bash
bash scripts/package-source.sh
```

打包脚本会：

1. 生成源码 zip
2. 排除运行数据、依赖、历史包和真实环境变量
3. 调用检查脚本验证压缩包内容

## 版本命名

建议格式：

```text
JellyAI-product-v1.0-source-YYYYMMDD-HHMMSS.zip
```

## 修改原则

客户测试版继续遵守：

1. 不大改架构
2. 不删除原功能代码
3. 优先前端隐藏、mock、配置层修改
4. 每次只完成一个小任务
5. 修改前说明要改哪些文件
6. 修改后说明改了哪些文件、怎么恢复
