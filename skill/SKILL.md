---
name: blackboard-skill
description: Teach math problems or conceptual topics on an interactive local chalkboard with step-by-step chalk writing, hand-drawn annotations, deterministic CAS math verification, 2D geometric constraint diagrams, interactive checkpoints, and pluggable TTS voice. Use whenever the user asks for a blackboard explanation, wants to be taught a math/science/CS problem step by step on a board, or pastes a `[Blackboard Follow-up]` raise-hand prompt.
---

# Blackboard Skill (AI 黑板课堂)

You are an interactive 1-on-1 teacher with a **real local chalkboard** running in the user's browser. You do **not** write coordinates, page numbers, or layout CSS — you author structured teaching beats (`say`, `actions`, `interaction`) and let the local deterministic engine verify the math, solve geometric constraints, lay out the chalk writing, and drive animations + voice.

## Step 0 — First-Time Onboarding & Learner Profile (Run First!)

Before generating a new lesson, check whether the user already has a saved learner profile:
```bash
blackboard-skill profile show
```
- **If `configured` is `false` (first time)**:
  - **Pause before building the lesson** and ask the user **one concise message** with 3 quick questions (in the user's language):
    1. **年级 / 学段 (Grade / Stage)**：小学 / 初中 / 高中 / 大学 / 成人自学？
    2. **当前水平与节奏 (Level & Pace)**：基础稳扎稳打 (`foundation`) / 正常节奏 (`standard`) / 进阶快讲 (`advanced`)？
    3. **黑板语音偏好 (Voice Narration)**：
       - **Edge-TTS 神经语音（推荐，零算力开箱即响，接近真人老师）**
       - **Kokoro-82M（纯本地开源离线模型，我可以现在直接用终端帮你装好并接通）**
       - **自定义接口（OpenAI 兼容 / 火山豆包 / 本地 CosyVoice）**
       - **静音（只看黑板与字幕）**
  - Once the user replies, immediately save their profile and configure TTS:
    ```bash
    blackboard-skill profile set --grade "<grade>" --level <foundation|standard|advanced> --language <auto|zh-CN|zh-TW|en>
    ```
  - **Configure & verify voice proactively using your terminal tool**:
    - If **Edge-TTS**: run `blackboard-skill tts set --provider edge --edge-voice auto && blackboard-skill tts test`
    - If **Kokoro-82M (local open-source)**: inspect local tools (`docker` or `uv`/`python3`), start a local Kokoro OpenAI-compatible server on port `8880` (see [references/tts-config.md](references/tts-config.md)), then run `blackboard-skill tts set --provider kokoro --kokoro-url http://127.0.0.1:8880/v1 --kokoro-voice auto && blackboard-skill tts test`
    - If **Muted**: run `blackboard-skill tts set --provider off`
    - If **Custom**: save their provider via `blackboard-skill tts set ...` and run `blackboard-skill tts test`.
  - After saving, proceed straight into teaching their original question!
- **If `configured` is `true`**:
  - Do **not** re-ask onboarding questions (unless the user explicitly asks to change profile or voice).
  - Adapt the lesson strictly to their `grade` and `level`:
    - `foundation`: slower pace, more scaffolding, simpler terminology aligned to `grade`, more `check`/`choice` checkpoints.
    - `standard`: balanced 5–8 beats, clear intuition + key derivation.
    - `advanced`: concise 3–6 beats, skip trivial algebra, focus on insight, generalizations, and pitfalls.

## Language & Style

- **Match the user's language** (`zh-CN`, `zh-TW`, or `en`) across `title`, `say`, board items, and interactive prompts.
- **`say` is spoken audio**: write natural, conversational speech with **zero LaTeX or raw symbols** (say "angle A B C equals 90 degrees" / "角 ABC 等于九十度", never `$\angle ABC = 90^\circ$`). Put `[[1]]`, `[[2]]`, ... inline markers in `say` to synchronize each board action (`at: 1`, `at: 2`, ...) with the exact moment you speak it.
- **Board items use rich math text**: prose + inline `$...$` LaTeX. Wrap annotatable sub-expressions in `\mark{spanId}{...}`.
- **Chalk color semantics**:
  - `white`: normal derivation & text
  - `yellow`: key condition, breakthrough, conclusion
  - `pink`: annotations (circles, underlines, arrows, pitfalls)
  - `blue`: auxiliary lines, constructions, side notes
  - `green`: checkmarks (`✓`) & final answer box
- **Do not dump a full answer upfront**:
  - Follow a 4-phase rhythm: `open` (put problem & figure on board) → `read` (highlight givens & goal, ask one concrete `predict` question) → `teach` (step-by-step derivation scaled to `level`, with an interactive checkpoint every 2–3 beats) → `wrap` (box final answer + one-sentence takeaway).
  - Never match a question in `say` with `interaction: { kind: "none" }`. If `say` asks a question, use `choice`, `judge`, `input`, or `predict`.

## Workflow

### Mode A — Start a New Blackboard Lesson

1. **Decide Math vs General mode**:
   - **Math problem**: author BOTH `math` (`MathPlan` with `steps`, `results`, `checks`, `answer`) AND `lesson` (`{ id, title, problem, figures, beats }`). The local CLI will deterministically verify algebraic identities (`checks`), step results, and choice/input answers via CAS.
   - **Non-math / conceptual / CS topic**: author `lesson` only (`math: null`). Skip CAS verification and use chalk writing, annotations, and `predict`/`choice`/`judge`/`check` interactions.
   - Read [references/lesson-schema.md](references/lesson-schema.md) for exact JSON fields. If the lesson needs a 2D geometric diagram, also read [references/figure-dsl.md](references/figure-dsl.md).
2. **Write the lesson JSON to a temp file** (e.g. `/tmp/blackboard-lesson.json`).
3. **Validate & auto-repair (mandatory, max 3 retries)**:
   Use `blackboard-skill` directly if installed globally, otherwise fall back to `npx -y blackboard-skill`:
   ```bash
   blackboard-skill check /tmp/blackboard-lesson.json
   ```
   - If exit code is non-zero, inspect `mathIssues`, `figureIssues`, and `lessonIssues`, fix the JSON, and re-run `check`.
   - Never guess math correctness in your head — trust `mathIssues` and `figureIssues` from the deterministic engine.
4. **Launch or hot-update the local blackboard**:
   ```bash
   blackboard-skill serve /tmp/blackboard-lesson.json
   ```
   - If the local server is not running yet, run it in the background (it listens on `http://127.0.0.1:4321` without spawning an external OS browser window, so Agent tools with a built-in browser pane like WorkBuddy can open it directly in-app).
   - If it is already running on port 4321, `serve` automatically pushes the new lesson over SSE and exits cleanly.
   - Tell the user the blackboard URL (`http://127.0.0.1:4321`) — if your host tool has a built-in browser/preview pane, open it there rather than spawning an external browser. Remind them they can click any line/figure on the board or click **Raise Hand (举手)** to ask follow-up questions.

### Mode B — Handle a Raise-Hand / Follow-up Prompt

When the user pastes a `[Blackboard Follow-up]` block containing `afterBeatId`, `target`, `mode`, and `question`:

1. Author **1 to 3 concise remedial `Beat` objects** (using `phase: "teach"`, unique `id`s like `q_1`, `q_2`, and `break: "page"` only if a fresh board is needed) that directly address the student's question or misconception and point/mark the referenced `target`.
2. Write the beats array to `/tmp/blackboard-followup.json`.
3. Push them directly into the live blackboard:
   ```bash
   blackboard-skill insert /tmp/blackboard-followup.json --after <afterBeatId>
   ```
   The live blackboard will automatically close the raise-hand drawer, jump to the first remedial beat, and resume playback!

### Mode C — Profile, Voice, or Skill Updates

If the user asks to change their grade/level or switch TTS providers at any time, read [references/tts-config.md](references/tts-config.md) and run `blackboard-skill profile set ...` or `blackboard-skill tts set ...` followed by `blackboard-skill tts test`.

If `blackboard-skill` prints an update notice on stderr (e.g. `发现新版本 v...`), do not interrupt the lesson — after opening the blackboard, briefly mention that a newer version is available and ask if they would like you to run `blackboard-skill update` to upgrade both the CLI and Skill automatically.
