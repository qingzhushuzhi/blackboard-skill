import { randomUUID } from 'node:crypto';
export interface TtsConfig {
  apiKey: string;
  resourceId?: string;
  speaker: string;
}
import {
  VOLC_EVENT,
  decodeVolcFrame,
  encodeConnectionEvent,
  encodeSessionEvent,
} from './volc-protocol.ts';

export const VOLC_BIDIRECTION_URL = 'wss://openspeech.bytedance.com/api/v3/tts/bidirection';

export type VolcAudioHandler = (pcm: Buffer) => void;

export type SubtitleWord = {
  word: string;
  startTime: number;
  endTime: number;
};

export type VolcSubtitleHandler = (words: SubtitleWord[]) => void;

/** TTSSubtitle / 句末帧里的字级时间戳。时间单位秒，相对这一次 session。 */
export function readSubtitleWords(payload: unknown): SubtitleWord[] {
  if (!payload || typeof payload !== 'object') return [];
  const words = (payload as { words?: unknown }).words;
  if (!Array.isArray(words)) return [];
  const out: SubtitleWord[] = [];
  for (const item of words) {
    if (!item || typeof item !== 'object') continue;
    const row = item as { word?: unknown; startTime?: unknown; endTime?: unknown };
    if (typeof row.word !== 'string' || row.word.length === 0) continue;
    const start = typeof row.startTime === 'number' ? row.startTime : Number(row.startTime);
    const end = typeof row.endTime === 'number' ? row.endTime : Number(row.endTime);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    out.push({ word: row.word, startTime: start, endTime: end });
  }
  return out;
}

export type VolcSocket = {
  send(data: Buffer): void;
  close(): void;
  onMessage(handler: (data: Buffer) => void): void;
  onClose(handler: () => void): void;
};

export type ConnectVolcSocket = (url: string, headers: Record<string, string>) => Promise<VolcSocket>;

export async function connectVolcWebSocket(url: string, headers: Record<string, string>): Promise<VolcSocket> {
  const { WebSocket } = await import('ws');
  const ws = new WebSocket(url, { headers });
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      ws.off('open', ok);
      ws.off('error', onError);
      ws.off('unexpected-response', onUnexpected);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        ws.terminate();
      } catch {
        /* ignore */
      }
      reject(error);
    };
    const ok = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onUnexpected = (_req: unknown, res: { statusCode?: number; resume?: () => void }) => {
      try {
        res.resume?.();
      } catch {
        /* ignore */
      }
      fail(new Error(`Unexpected server response: ${res.statusCode ?? 0}`));
    };
    const onError = (error: Error) => fail(error);
    // 必须听 unexpected-response：ws 默认 abortHandshake，未监听的 error
    // 会变成未处理异常，Fastify 可能把它写成教学 SSE `{error}`。
    ws.once('open', ok);
    ws.on('error', onError);
    ws.on('unexpected-response', onUnexpected);
  });
  // 握手后仍可能 error；没有监听会变成未处理异常，把整条教学 SSE 打挂。
  ws.on('error', () => undefined);
  return {
    send(data) {
      ws.send(data);
    },
    close() {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      try {
        ws.terminate();
      } catch {
        /* ignore */
      }
    },
    onMessage(handler) {
      ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
        handler(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
      });
    },
    onClose(handler) {
      ws.on('close', handler);
    },
  };
}

function sessionMeta(config: TtsConfig, sessionId: string, uid: string) {
  return {
    user: { uid },
    req_params: {
      speaker: config.speaker,
      // TTS 2.0 在 enable_latex_tn=true 时整段不回字幕，且接口不报错。
      // 公式仍交给 latex_parser v2 朗读；汉字和英文靠 enable_subtitle 对齐。
      audio_params: { format: 'pcm', sample_rate: 24000, enable_subtitle: true },
      additions: JSON.stringify({
        disable_markdown_filter: true,
        latex_parser: 'v2',
        section_id: sessionId,
      }),
    },
  };
}

/**
 * 等 SessionFinished 的时间。握手仍是 12 秒；收尾要等整段合成完。
 * 固定 12 秒会在几乎同一处把长讲稿的后半段掐掉。
 * 20 秒打底，之后大约每字再给 250 毫秒，上限 3 分钟。
 */
export function sessionFinishTimeoutMs(textChars: number): number {
  const chars = Number.isFinite(textChars) && textChars > 0 ? Math.floor(textChars) : 0;
  return Math.min(180_000, Math.max(20_000, 20_000 + chars * 250));
}

/**
 * 官方双向流式会自己把长文本整理成句子，短讲稿保持一次 TaskRequest，读起来更连贯。
 * 单次过长会回 40402003（TTSExceededTextLimit）。超长才按句读标点拆开，
 * 仍走同一个 session，不另开连接。
 */
export function chunkTtsText(text: string, limit = 480): string[] {
  const source = text.trim();
  if (!source) return [];
  if (source.length <= limit) return [source];
  const parts: string[] = [];
  let start = 0;
  while (start < source.length) {
    const end = nextTtsChunkEnd(source, start, limit);
    const piece = source.slice(start, end).trim();
    if (piece) parts.push(piece);
    start = end;
    while (start < source.length && /\s/u.test(source[start] ?? '')) start += 1;
  }
  return parts.length > 0 ? parts : [source];
}

function nextTtsChunkEnd(text: string, start: number, limit: number): number {
  const hard = Math.min(text.length, start + limit);
  if (hard >= text.length) return text.length;
  const window = text.slice(start, hard);
  const sentence = lastMarkAt(window, /[。！？；!?\n]/gu, 80);
  if (sentence > 0) return start + sentence;
  const comma = lastMarkAt(window, /[，,]/gu, 80);
  if (comma > 0) return start + comma;
  return hard;
}

function lastMarkAt(window: string, pattern: RegExp, minAt: number): number {
  let last = -1;
  for (const match of window.matchAll(pattern)) {
    const at = (match.index ?? 0) + match[0].length;
    if (at >= minAt) last = at;
  }
  return last;
}

export class VolcBidirectionClient {
  private socket: VolcSocket | null = null;
  private sessionId = '';
  private pendingChars = 0;
  private waiters = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
  private closed = false;
  private readonly config: TtsConfig;
  private readonly connect: ConnectVolcSocket;
  private readonly onAudio: VolcAudioHandler;
  private readonly uid: string;
  private readonly sectionId: string;
  onSubtitle: VolcSubtitleHandler | null = null;

  constructor(
    config: TtsConfig,
    connect: ConnectVolcSocket,
    onAudio: VolcAudioHandler,
    uid: string,
    sectionId: string,
  ) {
    this.config = config;
    this.connect = connect;
    this.onAudio = onAudio;
    this.uid = uid;
    this.sectionId = sectionId;
  }

  async start(): Promise<void> {
    this.socket = await this.connect(VOLC_BIDIRECTION_URL, {
      'X-Api-Key': this.config.apiKey,
      'X-Api-Resource-Id': this.config.resourceId || 'seed-tts-2.0',
      'X-Api-Connect-Id': randomUUID(),
    });
    this.socket.onMessage((data) => this.handle(data));
    this.socket.onClose(() => this.failWaiters(new Error('tts socket closed')));
    this.send(encodeConnectionEvent(VOLC_EVENT.StartConnection, {}));
    await this.wait(VOLC_EVENT.ConnectionStarted);
  }

  async startSession(): Promise<string> {
    this.pendingChars = 0;
    this.sessionId = randomUUID().replace(/-/g, '').slice(0, 16);
    this.send(encodeSessionEvent(
      VOLC_EVENT.StartSession,
      this.sessionId,
      sessionMeta(this.config, this.sectionId, this.uid),
    ));
    await this.wait(VOLC_EVENT.SessionStarted);
    return this.sessionId;
  }

  sendText(text: string): void {
    if (!this.sessionId || !text) return;
    this.pendingChars += text.length;
    this.send(encodeSessionEvent(VOLC_EVENT.TaskRequest, this.sessionId, {
      event: VOLC_EVENT.TaskRequest,
      req_params: { text },
    }));
  }

  async finishSession(): Promise<void> {
    if (!this.sessionId) return;
    const timeoutMs = sessionFinishTimeoutMs(this.pendingChars);
    this.pendingChars = 0;
    this.send(encodeSessionEvent(VOLC_EVENT.FinishSession, this.sessionId, {}));
    await this.wait(VOLC_EVENT.SessionFinished, timeoutMs);
    this.sessionId = '';
  }

  cancelSession(): void {
    if (!this.sessionId) return;
    this.pendingChars = 0;
    this.send(encodeSessionEvent(VOLC_EVENT.CancelSession, this.sessionId, {}));
    this.sessionId = '';
    this.failWaiters(new Error('tts canceled'));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.sessionId) this.cancelSession();
      this.send(encodeConnectionEvent(VOLC_EVENT.FinishConnection, {}));
    } catch {
      // ignore
    }
    this.socket?.close();
    this.socket = null;
    this.failWaiters(new Error('tts closed'));
  }

  private send(frame: Buffer): void {
    if (!this.socket) throw new Error('tts not connected');
    this.socket.send(frame);
  }

  private wait(event: number, timeoutMs = 12_000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(event);
        reject(new Error(`tts wait timeout (${event})`));
      }, timeoutMs);
      this.waiters.set(event, {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  private failWaiters(error: Error): void {
    for (const waiter of this.waiters.values()) waiter.reject(error);
    this.waiters.clear();
  }

  private handle(raw: Buffer): void {
    const frame = decodeVolcFrame(raw);
    if (!frame) return;
    if (frame.kind === 'audio') {
      if (frame.pcm.length) this.onAudio(frame.pcm);
      return;
    }
    if (frame.kind === 'error') {
      this.failWaiters(new Error(frame.message || 'tts error'));
      return;
    }
    const words = readSubtitleWords(frame.json);
    if (words.length > 0) this.onSubtitle?.(words);
    if (frame.event === VOLC_EVENT.SessionFailed || frame.event === VOLC_EVENT.ConnectionFailed) {
      this.failWaiters(new Error('tts session failed'));
      return;
    }
    const waiter = this.waiters.get(frame.event);
    if (waiter) {
      this.waiters.delete(frame.event);
      waiter.resolve();
    }
  }
}
