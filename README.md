# JARVIS

本地优先的个人记忆与数字分身智能体。支持多人物隔离、多模态资料导入、本地向量检索与重排、3D 记忆树可视化、语音交互、手势控制，以及加密备份恢复。

![记忆可视化](docs/home.png)

![记忆检索](docs/search.png)

> 截图中的人物「林澈」及全部内容均为内置的虚构演示数据。

## 特性

- **本地优先与隐私保护**：所有原始资料、向量索引、设置文件均存储在本地 `data/` 目录；使用云端模型时，作答所需的记忆片段会发给所配置的模型服务；导入时勾选「只留本机」的资料例外，只由本机 Ollama 读取，也不参与画像、联网搜索和云端朗读；HTTP 服务仅监听 `127.0.0.1`，拦截跨域请求。
- **多人物与双模式对话**：支持创建多个独立人物（Persona），可切换「JARVIS 助手」与「本人分身」两种对话模式。
- **多源资料导入**：
  - 文本 / Markdown / PDF / DOCX / XLSX / HTML / 聊天记录 / 压缩包
  - 图片（macOS 原生 OCR + 可选本机模型画面描述）
  - 音视频（macOS `mlx-whisper` 本地转写；对话时的麦克风用更快的 `Qwen3-ASR`）
  - macOS 本机数据连接（iMessage、通话记录、Chrome 历史，按需手动触发）
  - 交给 AI 导入：在「导入」页复制说明，发给这台电脑上的 AI（如 Claude Code、Codex），由它取数据、预检，经你同意后通过本机接口写入；接入新平台不用改代码
  - 内置虚构演示人物与模拟数据，零门槛体验
- **本地混合检索**：`fastembed`（`bge-small-zh`）+ `usearch` 向量索引 + `jieba` 分词 + `bge-reranker-base` 重排。
- **AI 搜索**：模型结合本地记忆与联网结果作答，逐条标注来源，可存回记忆。联网步骤只收到搜索词，不收到记忆原文；需要模型服务支持 Responses API 的 `web_search`。
- **从星球到记忆树**：打开页面先在轨道上看到虚构星球「澜栖」，滚轮、双指或双手拉开即可降落到水边，再让种子长成记忆树；一直缩小或按 P 回到星球，按 Esc 直接到树下。
- **3D 记忆树与交互**：基于 Three.js 的发光灵树（冷蓝古木、荧光树冠与垂丝、星河和浮岛），一片叶子是一段记忆，一团叶子是一个主题，一条树根是一种记忆类型，地面年轮是年份和月份；支持 MediaPipe 摄像头手势操作（移动手瞄准，捏一下点击，捏住拖动，双手捏合缩放），按钮、面板和卡片都能用手操作；支持本地/云端语音问答。
- **真人声朗读**：Apple Silicon 上用 Qwen3-TTS 在本机合成（`mlx-audio`），要朗读的文字不离开电脑；5 种声音在设置里切换，另装 VoxCPM2 可多一种「知性从容」，也可改用系统声音或云端语音。
- **语音通话**：点「通话」后直接说话，说完自动回答，随时可以插话打断；断句和语音识别都在本机完成。
- **音效**：守汐聚拢、脸打开与合上，记忆树生长、检索、翻开记忆时有对应的声音，全部由 Web Audio 实时合成，不含任何采样素材；输入框旁的「音效」按钮可关闭。
- **灵活的模型接入**：支持任意 OpenAI 兼容 API，或完全离线的本机 Ollama。
- **加密备份**：一键导出/恢复 AES-GCM 加密的 `.jarvis` 人物备份包。

## 环境要求

- macOS（推荐 Apple Silicon，完整支持 `mlx-whisper` 与 `ocrmac`；其他系统可运行核心文本与检索功能）
- Python `3.12` + [uv](https://docs.astral.sh/uv/)
- Node.js（用于构建 `web/` 前端）
- `ffmpeg`（音视频处理）
- 可选：[Ollama](https://ollama.com/)（完全离线运行对话模型）

## 快速开始

### 1. 安装依赖与预下载本地模型

```bash
./jarvis setup
```

该命令会自动执行：
1. `uv sync --python 3.12` 安装后端依赖
2. `cd web && npm install` 安装前端依赖
3. 下载本地向量、重排、语音识别（macOS）、真人声朗读（Apple Silicon，约 3 GB）和手势模型到 `models/` 与 `web/public/mp/`
4. 构建前端静态资源到 `web/dist/`

默认使用国内镜像（PyPI 清华源、npmmirror、hf-mirror）。如需改用官方源，用以下命令代替 `./jarvis setup`：

```bash
export HF_ENDPOINT=https://huggingface.co      # 启动服务时也需要保留
uv sync --python 3.12 --default-index https://pypi.org/simple
(cd web && npm install --registry=https://registry.npmjs.org --replace-registry-host=always)
.venv/bin/python -m server.setup_models
(cd web && npm run build)
```

其中 `uv sync` 会改写本地 `uv.lock` 里的下载地址，提交代码时请不要带上这处改动。

### 2. 启动服务

```bash
./jarvis start
```

默认监听 `http://127.0.0.1:8787` 并自动打开浏览器（macOS 也可直接双击 `JARVIS.command`）。

可通过环境变量自定义：

- `JARVIS_PORT`：自定义端口（默认 `8787`）
- `JARVIS_DATA`：自定义数据目录（默认 `./data`）
- `JARVIS_NO_OPEN=1`：启动时不自动打开浏览器

### 3. 配置模型

在网页端右上角进入「设置」：
- **OpenAI 兼容 API**：填写 `base_url`、模型名与 API Key（未填 Key 时自动回退到本机 Ollama）。
- **本机 Ollama**：切换为「本机 Ollama」并选择已拉取的模型。

## 命令行工具

服务运行后，可通过 `./jarvis <命令>` 管理人物与记忆：

```bash
./jarvis status                      # 查看模型状态、人物与记忆量
./jarvis new 名字 --alias 昵称1 昵称2  # 新建人物
./jarvis use 名字                     # 切换当前人物
./jarvis import ./notes ./chat.txt   # 导入文件或目录
./jarvis guide                       # 打印交给 AI 的导入说明
./jarvis note "记下一条想法"          # 快速记录文字
./jarvis search "关键词"              # 检索记忆
./jarvis ask "总结一下最近的想法"     # 向 JARVIS 提问（加 --twin 切换分身模式）
./jarvis people --me 本人昵称         # 查看聊天人物并标记本人
./jarvis mock                        # 注入模拟销售场景数据（--clear 清除）
```

## 开发与测试

```bash
.venv/bin/python -m pytest       # 使用临时数据目录和假模型，不联网，不读取 data/
(cd web && npm test)             # 前端单元测试
(cd web && npm run build)        # 类型检查与打包
```

## 目录结构

```text
.
├── jarvis              # 统一入口脚本（setup / start / CLI）
├── JARVIS.command      # macOS 双击启动脚本
├── pyproject.toml      # Python 依赖配置（uv）
├── server/             # FastAPI 后端、检索、解析、媒体与 CLI
│   ├── app.py          # HTTP API 与安全中间件
│   ├── brain.py        # LLM 调用、对话/画像生成与 AI 搜索
│   ├── store.py        # SQLite + usearch 向量存储与混合检索
│   ├── ingest.py       # 异步导入队列与本机数据源接入
│   ├── handoff.py      # 交给 AI 的导入说明与结构化导入接口
│   ├── parsers.py      # 多格式文档与聊天记录解析
│   ├── media.py        # 语音识别、朗读与图像/视频理解
│   ├── tts.py          # 本机真人声合成（Qwen3-TTS）
│   ├── atlas.py        # 记忆图谱聚合
│   ├── pack.py         # .jarvis 加密导出与恢复
│   ├── config.py       # 路径与默认配置
│   ├── cli.py          # 命令行客户端
│   ├── demo.py         # 虚构演示人物
│   └── mock.py         # 模拟场景数据
├── web/                # Vite + TypeScript + Three.js 前端
├── docs/               # README 截图与视觉、手势设计笔记
└── tests/              # pytest 测试
```

## 开源协议

[MIT License](LICENSE)

树皮和地面贴图（`web/public/scene/`）来自 [Poly Haven](https://polyhaven.com)，CC0 授权。
