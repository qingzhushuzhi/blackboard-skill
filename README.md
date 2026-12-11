# AI 黑板课堂 Skill（`blackboard-skill`）

把你的 **Claude Code / Codex / WorkBuddy / Cursor** 变成一位**本地沉浸式 AI 黑板老师**：粉笔板书逐行书写、彩色手绘圈画批注、确定性数学 CAS 验算、2D 几何约束作图、课堂互动卡、两行跟随字幕、0.75×–3× 倍速播放与可插拔语音（Edge-TTS / Kokoro-82M 本地离线 / OpenAI 兼容 / 火山豆包）。

**100% 本地运行，完全使用你自己的宿主 Agent 额度，零登录、零服务器账单。**

---

## 一键安装（30 秒上手）

> 环境要求：Node.js `>= 20`（无需 Python）

在终端运行一条命令，自动检测并安装 Skill 到你本机的 **Claude Code / Codex / WorkBuddy / Cursor**：

```bash
npx blackboard-skill install-skill
```

也可以只安装到指定工具：
```bash
npx blackboard-skill install-skill --target workbuddy
npx blackboard-skill install-skill --target claude,agents
```

安装完成后，在你的 Agent 工具里新建对话，直接说：
- 「用黑板课堂给我讲一下：已知 $a+b=5, ab=6$，求 $a^2+b^2$」
- 「用黑板课堂给我讲一道几何题：直角三角形 $ABC$ 中，$\angle C=90^\circ, AC=3, BC=4$，求斜边上的高」
- 「用黑板课堂给我讲讲为什么二分查找的时间复杂度是 $O(\log n)$」

首次开课时，Agent 会先简短询问你的**年级/学段、当前水平与语音偏好**并记住（保存在 `~/.blackboard-skill/profile.json`），后续开课自动适配节奏与术语，不再重复打扰。

---

## 快速体验内置样板课

```bash
npx blackboard-skill demo --open
```

---

## 核心特性

- **确定性数学验算 + 2D 几何约束作图**：数学题自动校验恒等式（`math-check`）、步骤结果与填空/选择 CAS 等价性；几何题通过约束求解器（`FigureProgram`）精确作图并支持辅助线渐进显隐。
- **数学核心 + 通用黑板降级**：非数学题（算法、物理、概念讲解）自动跳过 CAS 验算，照样享受粉笔板书、批注导演与互动卡。
- **主动举手热更新**：播放中随时点击「✋ 举手」或点击板书上的某一行，一键复制带锚点的提问上下文发回宿主对话框，Agent 生成插讲拍后同一块黑板 SSE 实时热更新续播。
- **开箱高拟真语音 + 纯本地开源可插拔**：
  - 默认内置 **Edge-TTS 神经语音**（零算力、免 API Key，自动按简/繁/英切换音色，断网自动回退浏览器朗读）；
  - 内置 **Kokoro-82M** 纯本地开源离线通道（支持 Agent 终端一键帮装 Docker / Apple Silicon MLX）；
  - 支持 **OpenAI 兼容接口**（兼容本地 CosyVoice / Fish-Speech / ChatTTS 网关）、**火山/豆包 TTS**、自定义 **Webhook** 与**本地命令**。
- **沉浸播放控制**：两行自动滚动字幕、`0.75× / 1× / 1.25× / 1.5× / 2× / 3×` 音画同步倍速、黑板/柔和/浅色三档主题、滚轮缩放与拖拽。

---

## CLI 命令一览

```bash
# 安装 Skill 到本机 Agent 工具
blackboard-skill install-skill [--target claude|agents|workbuddy|cursor]

# 校验并自动修复课程 JSON（数学 + 几何 + 节拍）
blackboard-skill check lesson.json

# 启动本地黑板服务（默认监听 http://127.0.0.1:4321；若已运行则自动热推送）
blackboard-skill serve lesson.json [--port 4321] [--open]

# 向正在运行的黑板插入举手插讲拍
blackboard-skill insert followup.json --after b3

# 查看 / 修改学习者画像（~/.blackboard-skill/profile.json）
blackboard-skill profile show
blackboard-skill profile set --grade "高一" --level standard --language zh-CN

# 查看 / 配置 / 验通语音（~/.blackboard-skill/tts.json）
blackboard-skill tts show
blackboard-skill tts set --provider edge --edge-voice auto
blackboard-skill tts set --provider kokoro --kokoro-url http://127.0.0.1:8880/v1 --kokoro-voice auto
blackboard-skill tts test
```

---

## 本地开发与发布

```bash
npm install
npm run typecheck
npm run build
npm test
npm pack --dry-run
npm publish
```

## License

MIT
