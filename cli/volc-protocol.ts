/** 火山双向 TTS v3 二进制帧（大端）。 */

export const VOLC_EVENT = {
  StartConnection: 1,
  FinishConnection: 2,
  ConnectionStarted: 50,
  ConnectionFailed: 51,
  ConnectionFinished: 52,
  StartSession: 100,
  CancelSession: 101,
  FinishSession: 102,
  SessionStarted: 150,
  SessionCanceled: 151,
  SessionFinished: 152,
  SessionFailed: 153,
  TaskRequest: 200,
  TTSSentenceStart: 350,
  TTSSentenceEnd: 351,
  TTSResponse: 352,
  TTSSubtitle: 364,
} as const;

const HEADER = Buffer.from([0x11, 0x14, 0x10, 0x00]); // v1, full-client+event, JSON, no gzip
const AUDIO_HEADER_HINT = 0xb4; // audio-only + event
const ERROR_HINT = 0xf0;

export type VolcFrame =
  | { kind: 'event'; event: number; id: string; payload: Buffer; json?: unknown }
  | { kind: 'audio'; event: number; id: string; pcm: Buffer }
  | { kind: 'error'; code: number; message: string };

function u32(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0);
  return buf;
}

function i32(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeInt32BE(value);
  return buf;
}

export function encodeServerFrame(
  event: number,
  id: string,
  payload: Buffer | unknown = {},
  audio = false,
): Buffer {
  const header = Buffer.from([0x11, audio ? 0xb4 : 0x94, audio ? 0x00 : 0x10, 0x00]);
  const idBuf = Buffer.from(id, 'utf8');
  const body = Buffer.isBuffer(payload) ? payload : jsonPayload(payload);
  return Buffer.concat([header, i32(event), u32(idBuf.length), idBuf, u32(body.length), body]);
}

function jsonPayload(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value ?? {}), 'utf8');
}

/** 连接类上行：event + payload，无 id。 */
export function encodeConnectionEvent(event: number, payload: unknown = {}): Buffer {
  const body = jsonPayload(payload);
  return Buffer.concat([HEADER, i32(event), u32(body.length), body]);
}

/** 会话类上行：event + session id + payload。 */
export function encodeSessionEvent(event: number, sessionId: string, payload: unknown = {}): Buffer {
  const id = Buffer.from(sessionId, 'utf8');
  const body = jsonPayload(payload);
  return Buffer.concat([HEADER, i32(event), u32(id.length), id, u32(body.length), body]);
}

export function decodeVolcFrame(raw: Buffer): VolcFrame | null {
  if (raw.length < 8) return null;
  const msgType = raw[1] ?? 0;
  if (msgType === ERROR_HINT) {
    if (raw.length < 12) return null;
    const code = raw.readInt32BE(4);
    const size = raw.readUInt32BE(8);
    const payload = raw.subarray(12, 12 + size);
    let message = payload.toString('utf8');
    try {
      const json = JSON.parse(message) as { message?: string };
      if (json.message) message = json.message;
    } catch {
      // keep raw
    }
    return { kind: 'error', code, message };
  }
  const event = raw.readInt32BE(4);
  let offset = 8;
  let id = '';
  if (event !== VOLC_EVENT.StartConnection && event !== VOLC_EVENT.FinishConnection) {
    if (raw.length < offset + 4) return null;
    const idLen = raw.readUInt32BE(offset);
    offset += 4;
    id = raw.subarray(offset, offset + idLen).toString('utf8');
    offset += idLen;
  }
  if (raw.length < offset + 4) return null;
  const size = raw.readUInt32BE(offset);
  offset += 4;
  const payload = raw.subarray(offset, offset + size);
  if ((msgType & 0xf0) === AUDIO_HEADER_HINT || event === VOLC_EVENT.TTSResponse) {
    return { kind: 'audio', event, id, pcm: payload };
  }
  let json: unknown;
  try {
    json = JSON.parse(payload.toString('utf8') || '{}');
  } catch {
    json = undefined;
  }
  return { kind: 'event', event, id, payload, json };
}
