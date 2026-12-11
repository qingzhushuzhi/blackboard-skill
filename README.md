<div align="center">

# 🧑‍🏫 Blackboard Skill（AI 黑板课堂）

**给你的 Claude Code / Codex / WorkBuddy / Cursor 装上一块本地沉浸式 AI 黑板**

粉笔逐行板书 · 彩色手绘圈画 · 确定性数学 CAS 验算 · 2D 几何约束作图 · 可插拔高拟真语音

[![npm version](https://img.shields.io/npm/v/blackboard-skill?color=2f6f4e&label=npm)](https://www.npmjs.com/package/blackboard-skill)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![agents](https://img.shields.io/badge/Agents-Claude%20Code%20%7C%20Codex%20%7C%20WorkBuddy%20%7C%20Cursor-purple.svg)](#一-句话让你的-agent-自动安装推荐)

**100% 本地运行 · 使用你自己的宿主 Agent 额度 · 零登录 · 零额外 API Key · 零 Python 依赖**

</div>

---

## ⚡ 一句话让你的 Agent 自动安装（推荐）

不用自己折腾命令行！点击下方代码块右上角的 **复制按钮**，直接发给你的 **WorkBuddy / Claude Code / Codex / Cursor**，让它全自动帮你装包、装 Skill 并验通：

```text
请帮我安装并配置 blackboard-skill（AI 黑板课堂 Skill）：
1. 检查本机 Node.js（需要 >= 20），运行 `npm i -g blackboard-skill --registry=https://registry.npmjs.org` 安装 CLI（如果全局安装无权限，改用 `npx -y blackboard-skill`）；
2. 运行 `blackboard-skill install-skill` 把 Skill 自动安装到我当前使用的 Agent 工具目录；
3. 运行 `blackboard-skill --help` 确认安装成功，然后告诉我可以直接开始用黑板讲题了。
```

### 或者在终端手动一行安装

```bash
npx -y blackboard-skill install-skill
```

<details>
<summary>只安装到指定 Agent 工具（展开查看）</summary>

```bash
npx -y blackboard-skill install-skill --target workbuddy
npx -y blackboard-skill install-skill --target claude
npx -y blackboard-skill install-skill --target agents      # Codex / Open Agent Skills
npx -y blackboard-skill install-skill --target cursor
```

</details>

---

## 💬 装完后，试试直接对你的 Agent 说

新建一个对话，直接发下面任意一句即可开课：

```text
用黑板课堂给我讲一下：已知 a + b = 5，ab = 6，求 a² + b² 的值。
```

```text
用黑板课堂给我讲一道几何题：在直角三角形 ABC 中，∠C = 90°，AC = 3，BC = 4，求斜边 AB 上的高。
```

```text
用黑板课堂给我讲讲为什么二分查找的时间复杂度是 O(log n)。
```

> **首次开课智能引导**：第一次使用时，Agent 会先简短询问你的 **年级/学段、当前水平节奏、语音偏好** 并记住（保存在 `~/.blackboard-skill/profile.json`），后续讲题自动适配术语深浅与节拍，不再重复打扰。

---

## 🌟 为什么不是又一个纯文本 Prompt？

市面上大多数教学 Skill 只是在聊天框里输出一长段文字。`blackboard-skill` 把**确定性数学引擎 + 真实黑板渲染器 + 导演时间轴**搬到了你本地：

| 维度 | 普通对话 / 文本 Skill | `blackboard-skill` |
| --- | --- | --- |
| **讲解形态** | 一整屏静态文字与公式墙 | 16:9 墨绿粉笔黑板，逐行书写、彩色粉笔圈画/下划线/箭头指点、两行跟随字幕 |
| **数学正确性** | 靠 LLM 心算，容易一本正经胡说 | 内置 **CAS 恒等式自验** 与 **选择/填空等价判分**，算错自动打回重写 |
| **几何作图** | 靠 ASCII 或模型手写坐标，图形错位 | 内置 **2D 几何约束求解器**（`FigureProgram`），支持折叠/动点动画与辅助线渐进显隐 |
| **互动与举手** | 被动看答案 | 每 2–3 拍穿插预测/选择/判断/填空卡；随时点板书或「✋ 举手」带锚点提问，同一块黑板 SSE 热更新续播 |
| **语音朗读** | 无声或简陋浏览器机械音 | 默认 **Edge-TTS 神经语音**（免 Key 零算力），支持 **Kokoro-82M 纯本地开源离线**、OpenAI 兼容与火山豆包 |
| **适用范围** | — | **数学专精 + 万物可讲**：非数学题（算法、物理、技术概念）自动跳过 CAS 验算，照样黑板讲透 |

---

## 🏗️ 工作原理（双端协同，100% 本地）

```mermaid
flowchart LR
  U[用户在 Agent 对话框提问] --> A[宿主 Agent 走你的额度<br/>按 SKILL.md 生成结构化课稿]
  A --> C[blackboard-skill check<br/>CAS 数学自验 + 几何约束校验 + 节拍修复]
  C -->|校验不通过自动重试| A
  C -->|通过| S[blackboard-skill serve<br/>本地轻量 HTTP + SSE 服务]
  S --> B[黑板播放器 127.0.0.1:4321<br/>粉笔动画 · 本地判分 · 两行字幕 · 0.75x–3x · TTS]
  B -.->|点击板书 / ✋ 举手复制锚点| U
  A -.->|blackboard-skill insert --after| S
```

- **专为 WorkBuddy / 内置浏览器分屏优化**：`serve` 默认只启动本地服务，不重复弹出外部系统浏览器（纯终端用户可加 `--open` 自动打开浏览器）。

---

## 🔊 语音配置（TTS）

支持在黑板右上角 **🔊 语音配置** 面板可视化切换，也支持命令行配置（持久化在 `~/.blackboard-skill/tts.json`）：

| 引擎 | 类型 | 特点 | 配置命令 |
| --- | --- | --- | --- |
| **Edge-TTS**（默认） | 免 Key 神经语音 | 零算力、开箱即响，自动按简/繁/英切音色（晓晓/曉臻/Aria），断网自动回退浏览器朗读 | `blackboard-skill tts set --provider edge --edge-voice auto` |
| **Kokoro-82M** | **纯本地开源离线**（Apache-2.0） | 82M 参数 CPU / Apple Silicon 实时跑，中英双语自然；首次引导时 Agent 可直接帮你用终端装好 | `blackboard-skill tts set --provider kokoro --kokoro-url http://127.0.0.1:8880/v1` |
| **OpenAI 兼容** | 云端 / 本地网关 | 兼容 OpenAI、本地 **CosyVoice 2**、**Fish-Speech**、**ChatTTS** 等 `/v1/audio/speech` 接口 | `blackboard-skill tts set --provider openai --openai-base-url ... --openai-key ...` |
| **火山 / 豆包 TTS** | 商业高拟真 | 支持字节火山双向流式语音合成 | `blackboard-skill tts set --provider volcano --volc-key ... --volc-speaker ...` |
| **Webhook / 本地命令** | 完全自定义 | 对接任意 HTTP 接口或本地二进制（如 `piper`、`sherpa-onnx`、`say`） | 见 [`skill/references/tts-config.md`](./skill/references/tts-config.md) |
| **静音（`off`）** | 仅字幕 | 专注看黑板与两行跟随字幕 | `blackboard-skill tts set --provider off` |

---

## 🛠️ CLI 命令速查

```bash
# 一键安装 Skill 到本机 Agent 工具
blackboard-skill install-skill [--target claude|agents|workbuddy|cursor]

# 一键升级到最新版本（自动更新全局 CLI + 同步最新 Skill 文件）
blackboard-skill update

# 查看当前版本并检查更新（日常使用每 24 小时也会无感检查一次）
blackboard-skill --version

# 启动内置样板课快速体验
blackboard-skill demo --open

# 校验并自动修复课程 JSON（数学 + 几何 + 节拍）
blackboard-skill check lesson.json

# 启动本地黑板服务（端口已运行时自动热推送新课）
blackboard-skill serve lesson.json [--port 4321] [--open]

# 向当前黑板插入举手插讲拍并自动跳转续播
blackboard-skill insert followup.json --after b3

# 查看 / 修改 / 重置学习者画像（~/.blackboard-skill/profile.json）
blackboard-skill profile show
blackboard-skill profile set --grade "高一" --level standard --language zh-CN
blackboard-skill profile reset

# 查看 / 配置 / 验通语音（~/.blackboard-skill/tts.json）
blackboard-skill tts show
blackboard-skill tts test
```

---

## 🤝 本地开发

```bash
git clone https://github.com/qingzhushuzhi/blackboard-skill.git
cd blackboard-skill
npm install
npm run typecheck
npm run build
npm test
```

## 📄 License

[MIT](./LICENSE)
