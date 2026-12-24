# AGENTS.md

## 项目定位

JARVIS 是一个本地优先的个人记忆与数字分身智能体：Python（FastAPI + SQLite + usearch + fastembed）后端配合 TypeScript（Vite + Three.js + MediaPipe）前端，所有个人数据默认落盘在 `data/`，服务仅监听 `127.0.0.1`。

## 目录约定

- `server/`：后端全部模块（`app.py` 入口、`brain.py` 模型调用、`store.py` 检索与存储、`ingest.py` 导入队列、`handoff.py` 交给 AI 的导入说明与接口、`parsers.py` 解析器、`media.py` 语音与视觉、`tts.py` 本机真人声、`config.py` 配置与路径）。
- `web/`：前端 Vite + TypeScript 源码在 `web/src/`，构建产物在 `web/dist/`（已忽略，不入库）。
- `data/`、`models/`、`.build/`、`web/public/mp/`：运行时数据、本地模型与构建日志，全部在 `.gitignore` 中，禁止提交。
- `tests/`：pytest 测试目录。

## 常用命令

```bash
# 安装依赖、下载模型并构建前端
./jarvis setup

# 启动本地服务（默认 127.0.0.1:8787）
./jarvis start

# 仅构建前端与类型检查
(cd web && npm run build)

# 前端单元测试
(cd web && npm test)

# 后端语法与测试检查
.venv/bin/python -m py_compile server/*.py
.venv/bin/python -m pytest
```

## 开发与安全规范

- **隐私边界**：禁止向公开仓库提交真实密钥、私人中转站域名、个人数据或 `data/settings.json`。
- **本地安全**：`server/app.py` 仅监听本机回环并校验 Host/Origin，不得放宽为对外监听或通配 CORS。
- **联网搜索**：联网步骤只能收到 `brain.py` 中 `public_queries` 过滤后的搜索词，不得传入记忆原文；汇总作答步骤不得带工具，防止网页内容诱导外泄。
- **前端样式**：修改 `web/src/` 后需运行 `cd web && npm run build` 校验 TypeScript 类型与打包。

## 任务进度（跨窗口续接）

- 开工先读根目录的 `PROGRESS.md`（若存在），再用 `git status`、`git log` 核对，从「当前位置」继续。
- 每完成一项、改变方案或准备中断前，立即更新它：当前位置、待办、已完成（附验证结果）、踩坑。
- 该文件仅限本地，已被 `.gitignore` 忽略，不得提交，也不要写入密钥或个人信息。
