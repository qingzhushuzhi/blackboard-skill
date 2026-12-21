<div align="center">

# Blackboard Skill · AI 黑板课堂

**让 Claude Code、Codex、WorkBuddy 或 Cursor 在浏览器里，一步一步把题讲给你听。**

[![npm](https://img.shields.io/npm/v/blackboard-skill?color=2f6f4e)](https://www.npmjs.com/package/blackboard-skill)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-417e50)](https://nodejs.org/)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

[体验样板课](#体验样板课) · [安装 Skill](#安装-skill) · [课堂截图](#课堂截图) · [自己写一节课](#自己写一节课) · [本地开发](#本地开发)

</div>

![折叠求角样板课，左侧是题目与角度推导，右侧是矩形折叠图，下方邀请学生思考两角的关系](./docs/screenshots/folding.jpg)

图中的折痕为什么能平分那个角？你可以回放折叠过程，点选黑板上的等式，带着这一步的上下文回到 Agent 追问。Agent 补充讲解后，原来的黑板会接着播。

## 体验样板课

准备好 [Node.js 20 或更高版本](https://nodejs.org/)，在终端运行下面的命令。体验内置课程无需配置 Agent 或 API Key。

```bash
npx -y blackboard-skill demo --open
```

浏览器会打开 [本地黑板](http://127.0.0.1:4321)。从左上角选择课程，点击「开始上课」。在内置浏览器中使用时可以省略 `--open`，直接打开上面的链接。按 `Ctrl+C` 停止服务。

| 想体验的功能 | 选这节课 | 可以试试 |
| --- | --- | --- |
| 动态几何 | 折叠求角 | 回看第 4 步，观察折痕两边的角怎样重合 |
| 动手操作 | 嵌套正方形 | 第 5 步拖动滑块，把外层四角折进来 |
| 图像与代数 | 二次函数的区间最值 | 第 4 步拖动参数，再到第 7 步选出最小值的位置 |
| 逐行推导 | 简便运算 | 第 9 步写出约分结果，也可以输入等价算式 |

> 本页截图和操作说明对应仓库当前代码。`npx` 运行 npm 已发布版。想直接体验仓库里的更新，请按[本地开发](#本地开发)运行。

## 安装 Skill

复制这段话交给你正在使用的 Agent。

```text
请帮我安装 blackboard-skill（AI 黑板课堂）。
检查 Node.js 版本是否至少为 20。运行 npx -y blackboard-skill install-skill，
然后用 npx -y blackboard-skill --help 验证 CLI，告诉我 Skill 安装到了哪个目录。
如果需要重新打开对话才能使用，请提醒我。
```

也可以直接在终端安装。安装器会查找本机已有的 Agent 目录。若没有识别到，默认写入 `~/.agents` 和 `~/.claude` 下的 `skills` 目录。

```bash
npx -y blackboard-skill install-skill
```

<details>
<summary>仅安装到指定 Agent，或全局安装 CLI</summary>

```bash
# 任选一条
npx -y blackboard-skill install-skill --target agents      # Codex / Open Agent Skills
npx -y blackboard-skill install-skill --target claude      # Claude Code
npx -y blackboard-skill install-skill --target workbuddy   # WorkBuddy
npx -y blackboard-skill install-skill --target cursor      # Cursor

# 常用 CLI 时可选全局安装
npm install -g blackboard-skill
blackboard-skill --help
```

</details>

在新对话里试试下面任意一句。第一次开课时，Agent 会询问学段、讲解节奏和语音偏好。

```text
用黑板课堂讲这道题。已知 a + b = 5，ab = 6，求 a² + b²。先让我试着展开完全平方公式。
```

```text
用黑板课堂画图讲一下，直角三角形两条直角边长 3 和 4，怎么求斜边上的高？
```

```text
用黑板课堂演示二分查找。每一步都把剩下的搜索范围写出来，最后讲讲为什么是 O(log n)。
```

## 课堂截图

### 看图、作答和回看

左图中，粉色虚线表示抛物线的对称轴，绿色点标出了指定区间上的最低点。右图展示窄屏单栏布局，可以直接拖动滑块折叠四个角。

<p align="center">
  <img src="./docs/screenshots/quadratic.jpg" width="71%" alt="二次函数区间最值，观察顶点落在区间外时的选择题">
  <img src="./docs/screenshots/squares-phone.jpg" width="26%" alt="竖屏单栏中的嵌套正方形，四个角随滑块向内翻折">
</p>

- **控制进度**　空格暂停或继续，点底部分段进度条跳到任一步。「重讲」可以重新做这一题。
- **查看板书**　用滚轮、上下键或上下滑动翻页。放大后可以拖动画面，点「回到老师」恢复跟随。
- **调整显示**　可切换黑板、柔和、浅色三种主题和简中、繁中、英文界面。课程原文保持不变。

### 举手追问

例如，看到 `(a+b)²` 展开后出现两个交叉项，想知道它们是怎么来的。

1. 点一下对应的板书或图形，也可以直接点「举手」。课堂会暂停。
2. 写下问题，点「复制提问」，把 `[Blackboard Follow-up]` 开头的内容粘贴到 Agent 对话中。浏览器不允许访问剪贴板时，可以手动复制。
3. 保持本地服务运行。Agent 插入补充讲解后，提问框会关闭，黑板从新增的步骤续播。

<p align="center">
  <img src="./docs/screenshots/follow-up.jpg" width="49%" alt="选中展开式，询问交叉相乘为什么会得到两个 ab">
  <img src="./docs/screenshots/algebra.jpg" width="49%" alt="插讲后增加蓝色板书 ab 加 ba 等于 2ab，右栏得出平方和为 13">
</p>

提问内容包含题目、当前讲稿、选中的板书和问题。**复制后需要你主动粘贴给 Agent**，网页不会自动发送聊天消息。插讲保存在当前服务的内存里，切换课程后仍能回看，停止服务后清空。

## 自己写一节课

Agent 按 [SKILL.md](./skill/SKILL.md) 生成 JSON 课稿。每一步称为一「拍」，由口语讲稿 `say`、板书动作 `actions` 和课堂互动 `interaction` 组成。讲稿里的 `[[1]]` 与动作的 `at: 1` 对应，播放器负责排版和翻页。

仓库提供了上图的[完整课稿](./examples/sum-of-squares.json)和[补充讲解](./examples/followup.json)。按[本地开发](#本地开发)构建后，在仓库根目录运行以下命令。

```bash
node bin/cli.mjs check examples/sum-of-squares.json
node bin/cli.mjs serve examples/sum-of-squares.json --open
```

在第 3 步看到完全平方公式后，另开终端运行下面的命令，就能在没有 Agent 的情况下体验一次插讲。

```bash
node bin/cli.mjs insert examples/followup.json --after b3 --lesson sum-of-squares
```

- `check` 把校验报告和修复后的课稿打印到标准输出，保留源文件。查看 `repairNotes` 可以知道哪些动作或题型被修改过。
- `serve` 启动本地服务。如果同端口已有课堂，则推送新课。`push` 仅向已经运行的服务推送。校验失败时，两者都会保留原来的课堂。
- `insert` 需要用 `--after` 指定当前课稿中的步骤 ID。建议同时用 `--lesson` 确认课程，避免切课后插错位置。自定义端口时，给 `serve`、`push` 和 `insert` 加上相同的 `--port`。

**验算范围**　数学课稿可附带 `math`，列出步骤结果和待检验的等式。引擎对常量求值，对变量使用固定样本做数值比较，并核对选择题和填空题的答案是否与步骤结果一致。无法核对的判分题会转为「想一想」。这些检查不能替代数学证明，也无法判断讲稿里的每一句推理。概念课可以省略 `math`。

继续阅读 [课稿字段与互动类型](./skill/references/lesson-schema.md) · [几何作图指令](./skill/references/figure-dsl.md)

## 语音和数据

黑板服务默认运行在本机 `127.0.0.1:4321`。CLI 仅支持 `127.0.0.1` 和 `localhost`，浏览器通过同源接口访问服务。板书渲染、几何计算和答题判分在本地完成。

生成新课使用你的 Agent 账户和额度。**默认的 Edge-TTS 会将朗读文本发送给在线语音服务**。只需要板书和字幕时，可在开始上课前点击右上角的语音按钮，选择「静音」并保存。

| 语音引擎 | 使用方式 |
| --- | --- |
| `edge` | 默认在线朗读，无需密钥。合成失败时尝试浏览器朗读 |
| `off` | 静音，保留字幕和所有互动 |
| `browser` | 使用浏览器提供的语音，是否联网取决于所选音色 |
| `kokoro` | 连接自行启动的本地 Kokoro 服务 |
| `openai` / `volcano` | 连接 OpenAI 兼容接口或火山引擎，费用由服务商决定 |
| `webhook` / `command` | 调用自定义 HTTP 服务或本机可执行程序，只配置你信任的服务和命令 |

学习偏好保存在 `~/.blackboard-skill/profile.json`，语音配置保存在 `~/.blackboard-skill/tts.json`。后者可能包含明文密钥，请勿分享。配置示例见[语音设置指南](./skill/references/tts-config.md)。

<details>
<summary>学习偏好、语音和更新命令</summary>

以下命令假设已全局安装 CLI。如果只安装了 Skill，可把 `blackboard-skill` 换成 `npx -y blackboard-skill`。

```bash
blackboard-skill profile show
blackboard-skill profile set --grade "高一" --level standard --language zh-CN
blackboard-skill profile reset

blackboard-skill tts show
blackboard-skill tts set --provider off
blackboard-skill tts set --provider edge --edge-voice auto
blackboard-skill tts test

blackboard-skill --version
blackboard-skill update
```

`check`、`serve`、`demo` 和 `profile` 会检查 npm 最新版本，成功查询后缓存 24 小时。设置环境变量 `BLACKBOARD_SKILL_NO_UPDATE_CHECK=1` 可关闭版本查询。

</details>

## 本地开发

```bash
git clone https://github.com/qingzhushuzhi/blackboard-skill.git
cd blackboard-skill
npm ci
npm run typecheck
npm run build
npm test
node bin/cli.mjs demo --open
```

开发播放器时，保留上面的服务，在另一个终端运行 `npm run dev`。Vite 会把 `/api` 代理到 `127.0.0.1:4321`。修改 CLI 后运行 `npm run build:cli` 并重启服务。

## 许可

[MIT](./LICENSE)
