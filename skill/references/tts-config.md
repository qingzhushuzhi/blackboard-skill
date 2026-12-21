# Pluggable TTS Configuration & Local Open-Source Setup

Config file path: `~/.blackboard-skill/tts.json` (override with `BLACKBOARD_SKILL_TTS_CONFIG`).
Every provider can be switched via CLI (`blackboard-skill tts set ...`) or inside the blackboard's **🔊 Voice** settings drawer.

## 1. Edge-TTS Neural Voice (`edge`, Built-in Default)
Online service. Sends narration text to Microsoft and requires no API key. Uses natural neural voices (`zh-CN-XiaoxiaoNeural`, `zh-CN-YunxiNeural`, `zh-TW-HsiaoChenNeural`, `en-US-AriaNeural`), with a browser Web Speech fallback when synthesis fails. Browser voices may also require a network connection.
```bash
blackboard-skill tts set --provider edge --edge-voice auto
blackboard-skill tts test
```

## 2. Kokoro-82M (`kokoro`, Pure Local Open-Source, Apache-2.0)
82M-parameter open-source bilingual (Chinese + English) TTS that runs smoothly on CPU or Apple Silicon.

### Quick local setup (agent can run this for the user):
- **Option A — Docker (CPU, cross-platform)**:
  ```bash
  docker run -d --name kokoro-tts -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
  ```
- **Option B — Apple Silicon MLX (`mlx-audio`)**:
  ```bash
  uvx --from mlx-audio mlx_audio.server --port 8880
  ```
Then point Blackboard Skill at it and verify:
```bash
blackboard-skill tts set --provider kokoro --kokoro-url http://127.0.0.1:8880/v1 --kokoro-voice auto
blackboard-skill tts test
```
Popular voices: `zf_xiaobei` (zh female), `zf_xiaoni` (zh female), `zm_yunjian` (zh male), `af_heart` (en female), `bf_emma` (en-GB female).

## 3. OpenAI-compatible (`/v1/audio/speech`)
Works with OpenAI, local **CosyVoice 2**, **Fish-Speech**, **ChatTTS** OpenAI gateways, etc.:
```bash
blackboard-skill tts set --provider openai --openai-base-url https://api.openai.com/v1 --openai-key sk-... --openai-model gpt-4o-mini-tts --openai-voice alloy
blackboard-skill tts test
```

## 4. Volcano / Doubao TTS (`volcano`)
```bash
blackboard-skill tts set --provider volcano --volc-key <key> --volc-speaker zh_female_shuangkuaisisi_moon_bigtts
blackboard-skill tts test
```

## 5. Custom HTTP Webhook (`webhook`) or Local Command (`command`)
- `webhook`: POSTs `{ "text": "...", "rate": 1 }` and expects `audio/*` bytes.
- `command`: Runs any local binary (e.g. `piper`, `sherpa-onnx`, `say`) with `{{text}}` / `{{rate}}` placeholders writing audio to stdout.
- `browser`: Built-in browser Web Speech API.
- `off`: Silent subtitles only.
