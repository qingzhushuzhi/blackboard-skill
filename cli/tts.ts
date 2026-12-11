import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { VolcBidirectionClient, chunkTtsText, connectVolcWebSocket } from './volc-client.ts';

const execFileAsync = promisify(execFile);

export type TtsProvider = 'edge' | 'kokoro' | 'browser' | 'off' | 'openai' | 'volcano' | 'webhook' | 'command';

export interface UserTtsConfig {
  provider: TtsProvider;
  /** Default speech rate multiplier (0.5 - 2.0). */
  rate?: number;
  /** Browser Web Speech voice name (optional). */
  browserVoice?: string;
  edge?: {
    /** Neural voice name or "auto" (picks Xiaoxiao / HsiaoChen / Aria by text language). */
    voice: string;
  };
  kokoro?: {
    /** Local Kokoro OpenAI-compatible endpoint (e.g. Kokoro-FastAPI or mlx-audio). */
    baseUrl: string;
    voice: string;
    model?: string;
  };
  openai?: {
    baseUrl: string;
    apiKey: string;
    model: string;
    voice: string;
    format?: 'mp3' | 'wav' | 'opus';
  };
  volcano?: {
    apiKey: string;
    resourceId?: string;
    speaker: string;
  };
  webhook?: {
    url: string;
    headers?: Record<string, string>;
  };
  command?: {
    /** Executable binary name (e.g. "piper", "kokoro-tts", "sh"). */
    bin: string;
    /** Args array; "{{text}}" and "{{rate}}" placeholders are replaced. Must write audio bytes to stdout. */
    args: string[];
    contentType?: string;
  };
}

export interface PublicTtsConfig {
  provider: TtsProvider;
  rate: number;
  browserVoice: string;
  edge: { voice: string };
  kokoro: { baseUrl: string; voice: string; model: string };
  openai: { baseUrl: string; model: string; voice: string; format: string; hasApiKey: boolean };
  volcano: { resourceId: string; speaker: string; hasApiKey: boolean };
  webhook: { url: string; hasHeaders: boolean };
  command: { bin: string; args: string[]; contentType: string };
}

export const DEFAULT_TTS_CONFIG: UserTtsConfig = {
  provider: 'edge',
  rate: 1,
  browserVoice: '',
  edge: {
    voice: 'auto',
  },
  kokoro: {
    baseUrl: 'http://127.0.0.1:8880/v1',
    voice: 'zf_xiaobei',
    model: 'kokoro',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini-tts',
    voice: 'alloy',
    format: 'mp3',
  },
  volcano: {
    apiKey: '',
    resourceId: 'seed-tts-2.0',
    speaker: 'zh_female_shuangkuaisisi_moon_bigtts',
  },
  webhook: {
    url: '',
    headers: {},
  },
  command: {
    bin: '',
    args: [],
    contentType: 'audio/wav',
  },
};

export function ttsConfigPath(): string {
  return process.env.BLACKBOARD_SKILL_TTS_CONFIG
    || process.env.SOCRAMIND_TTS_CONFIG
    || join(homedir(), '.blackboard-skill', 'tts.json');
}

function mergeConfig(base: UserTtsConfig, patch: Partial<UserTtsConfig>): UserTtsConfig {
  return {
    provider: patch.provider ?? base.provider,
    rate: typeof patch.rate === 'number' ? patch.rate : base.rate,
    browserVoice: patch.browserVoice ?? base.browserVoice,
    edge: { ...DEFAULT_TTS_CONFIG.edge!, ...base.edge, ...patch.edge },
    kokoro: { ...DEFAULT_TTS_CONFIG.kokoro!, ...base.kokoro, ...patch.kokoro },
    openai: { ...DEFAULT_TTS_CONFIG.openai!, ...base.openai, ...patch.openai },
    volcano: { ...DEFAULT_TTS_CONFIG.volcano!, ...base.volcano, ...patch.volcano },
    webhook: { ...DEFAULT_TTS_CONFIG.webhook!, ...base.webhook, ...patch.webhook },
    command: { ...DEFAULT_TTS_CONFIG.command!, ...base.command, ...patch.command },
  };
}

export async function loadTtsConfig(): Promise<UserTtsConfig> {
  let cfg = mergeConfig(DEFAULT_TTS_CONFIG, {});
  try {
    const raw = await readFile(ttsConfigPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<UserTtsConfig>;
    cfg = mergeConfig(cfg, parsed);
  } catch {
    // Missing config file falls back cleanly to defaults.
  }

  const envProvider = process.env.SOCRAMIND_TTS_PROVIDER as TtsProvider | undefined;
  if (envProvider) cfg.provider = envProvider;
  if (process.env.SOCRAMIND_TTS_EDGE_VOICE) cfg.edge!.voice = process.env.SOCRAMIND_TTS_EDGE_VOICE;
  if (process.env.SOCRAMIND_TTS_KOKORO_URL) cfg.kokoro!.baseUrl = process.env.SOCRAMIND_TTS_KOKORO_URL;
  if (process.env.SOCRAMIND_TTS_KOKORO_VOICE) cfg.kokoro!.voice = process.env.SOCRAMIND_TTS_KOKORO_VOICE;
  if (process.env.SOCRAMIND_TTS_OPENAI_BASE_URL) cfg.openai!.baseUrl = process.env.SOCRAMIND_TTS_OPENAI_BASE_URL;
  if (process.env.SOCRAMIND_TTS_OPENAI_API_KEY) cfg.openai!.apiKey = process.env.SOCRAMIND_TTS_OPENAI_API_KEY;
  if (process.env.SOCRAMIND_TTS_OPENAI_MODEL) cfg.openai!.model = process.env.SOCRAMIND_TTS_OPENAI_MODEL;
  if (process.env.SOCRAMIND_TTS_OPENAI_VOICE) cfg.openai!.voice = process.env.SOCRAMIND_TTS_OPENAI_VOICE;
  if (process.env.SOCRAMIND_TTS_VOLC_API_KEY) cfg.volcano!.apiKey = process.env.SOCRAMIND_TTS_VOLC_API_KEY;
  if (process.env.SOCRAMIND_TTS_VOLC_SPEAKER) cfg.volcano!.speaker = process.env.SOCRAMIND_TTS_VOLC_SPEAKER;
  if (process.env.SOCRAMIND_TTS_WEBHOOK_URL) cfg.webhook!.url = process.env.SOCRAMIND_TTS_WEBHOOK_URL;
  return cfg;
}

export async function saveTtsConfig(patch: Partial<UserTtsConfig>): Promise<UserTtsConfig> {
  const current = await loadTtsConfig();
  if (patch.openai && !patch.openai.apiKey && current.openai?.apiKey) {
    patch = { ...patch, openai: { ...patch.openai, apiKey: current.openai.apiKey } };
  }
  if (patch.volcano && !patch.volcano.apiKey && current.volcano?.apiKey) {
    patch = { ...patch, volcano: { ...patch.volcano, apiKey: current.volcano.apiKey } };
  }
  const next = mergeConfig(current, patch);
  const path = ttsConfigPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

export function toPublicTtsConfig(cfg: UserTtsConfig): PublicTtsConfig {
  return {
    provider: cfg.provider,
    rate: cfg.rate ?? 1,
    browserVoice: cfg.browserVoice ?? '',
    edge: {
      voice: cfg.edge?.voice ?? 'auto',
    },
    kokoro: {
      baseUrl: cfg.kokoro?.baseUrl ?? DEFAULT_TTS_CONFIG.kokoro!.baseUrl,
      voice: cfg.kokoro?.voice ?? DEFAULT_TTS_CONFIG.kokoro!.voice,
      model: cfg.kokoro?.model ?? 'kokoro',
    },
    openai: {
      baseUrl: cfg.openai?.baseUrl ?? DEFAULT_TTS_CONFIG.openai!.baseUrl,
      model: cfg.openai?.model ?? DEFAULT_TTS_CONFIG.openai!.model,
      voice: cfg.openai?.voice ?? DEFAULT_TTS_CONFIG.openai!.voice,
      format: cfg.openai?.format ?? 'mp3',
      hasApiKey: Boolean(cfg.openai?.apiKey),
    },
    volcano: {
      resourceId: cfg.volcano?.resourceId ?? 'seed-tts-2.0',
      speaker: cfg.volcano?.speaker ?? DEFAULT_TTS_CONFIG.volcano!.speaker,
      hasApiKey: Boolean(cfg.volcano?.apiKey),
    },
    webhook: {
      url: cfg.webhook?.url ?? '',
      hasHeaders: Boolean(cfg.webhook?.headers && Object.keys(cfg.webhook.headers).length > 0),
    },
    command: {
      bin: cfg.command?.bin ?? '',
      args: cfg.command?.args ?? [],
      contentType: cfg.command?.contentType ?? 'audio/wav',
    },
  };
}

function pickEdgeVoice(configured: string, text: string): string {
  if (configured && configured !== 'auto') return configured;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (cjk < 3) return 'en-US-AriaNeural';
  if (/[題圖設驗證講課點線這個們]/.test(text)) return 'zh-TW-HsiaoChenNeural';
  return 'zh-CN-XiaoxiaoNeural';
}

function pickKokoroVoice(configured: string, text: string): string {
  if (configured && configured !== 'auto') return configured;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return cjk >= 3 ? 'zf_xiaobei' : 'af_heart';
}

function pcm16ToWav(pcm: Buffer, sampleRate = 24000): Buffer {
  const header = Buffer.alloc(44);
  const dataSize = pcm.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcm]);
}

async function synthesizeOpenAiCompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  voice: string,
  format: string,
  text: string,
  rate: number,
): Promise<{ audio: Buffer; contentType: string }> {
  const url = `${baseUrl.replace(/\/$/, '')}/audio/speech`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      voice,
      input: text,
      speed: Math.max(0.5, Math.min(2, rate)),
      response_format: format,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`TTS HTTP ${res.status}: ${detail.slice(0, 200)}`);
  }
  const audio = Buffer.from(await res.arrayBuffer());
  const contentType = format === 'wav' ? 'audio/wav' : format === 'opus' ? 'audio/ogg' : 'audio/mpeg';
  return { audio, contentType };
}

export async function synthesizeSpeech(
  cfg: UserTtsConfig,
  text: string,
  rate = 1,
): Promise<{ audio: Buffer; contentType: string }> {
  const clean = text.trim();
  if (!clean) throw new Error('Empty text');

  if (cfg.provider === 'edge') {
    const { MsEdgeTTS, OUTPUT_FORMAT } = await import('msedge-tts');
    const tts = new MsEdgeTTS();
    const voice = pickEdgeVoice(cfg.edge?.voice ?? 'auto', clean);
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const pct = Math.round((Math.max(0.5, Math.min(2, rate)) - 1) * 100);
    const rateStr = `${pct >= 0 ? '+' : ''}${pct}%`;
    const { audioStream } = tts.toStream(clean, { rate: rateStr });
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    tts.close();
    return { audio: Buffer.concat(chunks), contentType: 'audio/mpeg' };
  }

  if (cfg.provider === 'kokoro') {
    const k = cfg.kokoro ?? DEFAULT_TTS_CONFIG.kokoro!;
    const voice = pickKokoroVoice(k.voice, clean);
    return synthesizeOpenAiCompatible(
      k.baseUrl || 'http://127.0.0.1:8880/v1',
      '',
      k.model || 'kokoro',
      voice,
      'mp3',
      clean,
      rate,
    );
  }

  if (cfg.provider === 'openai') {
    const o = cfg.openai;
    if (!o?.baseUrl) throw new Error('OpenAI TTS baseUrl is not configured');
    return synthesizeOpenAiCompatible(
      o.baseUrl,
      o.apiKey || '',
      o.model || 'gpt-4o-mini-tts',
      o.voice || 'alloy',
      o.format || 'mp3',
      clean,
      rate,
    );
  }

  if (cfg.provider === 'volcano') {
    const v = cfg.volcano;
    if (!v?.apiKey || !v?.speaker) throw new Error('Volcano TTS apiKey and speaker are required');
    const chunks: Buffer[] = [];
    const client = new VolcBidirectionClient(
      { apiKey: v.apiKey, resourceId: v.resourceId || 'seed-tts-2.0', speaker: v.speaker },
      connectVolcWebSocket,
      (pcm: Buffer) => chunks.push(pcm),
      'local-user',
      `sec-${Date.now()}`,
    );
    try {
      await client.start();
      await client.startSession();
      for (const piece of chunkTtsText(clean)) client.sendText(piece);
      await client.finishSession();
    } finally {
      await client.close();
    }
    return { audio: pcm16ToWav(Buffer.concat(chunks), 24000), contentType: 'audio/wav' };
  }

  if (cfg.provider === 'webhook') {
    const w = cfg.webhook;
    if (!w?.url) throw new Error('Webhook TTS URL is not configured');
    const res = await fetch(w.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(w.headers ?? {}) },
      body: JSON.stringify({ text: clean, rate }),
    });
    if (!res.ok) throw new Error(`Webhook TTS HTTP ${res.status}`);
    const audio = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get('content-type') || 'audio/mpeg';
    return { audio, contentType };
  }

  if (cfg.provider === 'command') {
    const c = cfg.command;
    if (!c?.bin) throw new Error('Custom TTS command binary is not configured');
    const args = (c.args ?? []).map((a) => a.replaceAll('{{text}}', clean).replaceAll('{{rate}}', String(rate)));
    const { stdout } = await execFileAsync(c.bin, args, { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 });
    return { audio: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout), contentType: c.contentType || 'audio/wav' };
  }

  throw new Error(`Provider "${cfg.provider}" does not use server synthesis`);
}
