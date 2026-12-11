import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contextFromLesson, createRepairContext, repairBeat } from '../src/blackboard/beat-repair.ts';
import { DEMO_LESSONS } from '../src/blackboard/demo-lessons.ts';
import { figureIssues } from '../src/blackboard/figure-check.ts';
import { failedChecks, mathPlanIssues } from '../src/blackboard/math-check.ts';
import type { Beat, Lesson, MathPlan } from '../src/blackboard/types.ts';
import { lessonIssues, type LessonIssue } from '../src/blackboard/validate.ts';
import { loadLearnerProfile, saveLearnerProfile, type LearnerProfile } from './profile.ts';
import {
  loadTtsConfig,
  saveTtsConfig,
  synthesizeSpeech,
  toPublicTtsConfig,
  type UserTtsConfig,
} from './tts.ts';

export interface LessonPayload {
  lesson: Lesson;
  math?: MathPlan | null;
}

export interface CheckReport {
  ok: boolean;
  mathIssues: string[];
  figureIssues: Record<string, string[]>;
  lessonIssues: LessonIssue[];
  repairNotes: string[];
  repaired: Lesson;
}

/** Deterministic validation + auto-repair for a Lesson (supports both math and general lessons). */
export function checkAndRepairLesson(input: Lesson | LessonPayload): CheckReport {
  const payload: LessonPayload = 'lesson' in input && input.lesson ? input : { lesson: input as Lesson, math: null };
  const raw = payload.lesson;
  const math = payload.math ?? null;

  const mIssues = math ? [...mathPlanIssues(math, raw.problem), ...failedChecks(math.checks)] : [];
  const fIssues: Record<string, string[]> = {};
  for (const fig of raw.figures ?? []) {
    const issues = figureIssues(fig);
    if (issues.length) fIssues[fig.id] = issues;
  }

  const ctx = createRepairContext({
    problem: raw.problem,
    figures: raw.figures ?? [],
    math,
    phases: ['open', 'read', 'teach', 'wrap'],
  });
  const repairedBeats: Beat[] = [];
  const repairNotes: string[] = [];
  const rawBeats = raw.beats ?? [];
  rawBeats.forEach((rawBeat, idx) => {
    const res = repairBeat(rawBeat, ctx, { allowEnd: idx === rawBeats.length - 1 });
    for (const note of res.notes) repairNotes.push(`[${rawBeat.id ?? '?'}] ${note}`);
    if (!res.dropped) repairedBeats.push(res.beat);
  });

  const repaired: Lesson = {
    id: raw.id || `lesson-${Date.now()}`,
    title: raw.title || 'Blackboard Lesson',
    problem: raw.problem || '',
    figures: Object.values(ctx.figures),
    beats: repairedBeats,
  };

  const lIssues = lessonIssues(repaired);
  const ok = mIssues.length === 0 && Object.keys(fIssues).length === 0 && lIssues.length === 0 && repaired.beats.length > 0;
  return { ok, mathIssues: mIssues, figureIssues: fIssues, lessonIssues: lIssues, repairNotes, repaired };
}

export interface BlackboardServerOptions {
  port?: number;
  host?: string;
  webDistDir?: string;
  initialLesson?: Lesson | null;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.json': 'application/json; charset=utf-8',
};

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

export function defaultWebDistDir(): string {
  const here = fileURLToPath(new URL('.', import.meta.url));
  // When running from dist/cli/cli/server.js -> dist/web; when running from cli/server.ts -> dist/web.
  if (here.includes('/dist/cli/')) return join(here, '..', '..', 'web');
  return join(here, '..', 'dist', 'web');
}

export async function startBlackboardServer(options: BlackboardServerOptions = {}) {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4321;
  const webDir = options.webDistDir ?? defaultWebDistDir();

  let currentLesson: Lesson = options.initialLesson ?? DEMO_LESSONS[0];
  let revision = 1;
  let lastJump: { beatId: string; nonce: number } | null = null;
  const lessons: Lesson[] = options.initialLesson ? [options.initialLesson, ...DEMO_LESSONS] : [...DEMO_LESSONS];
  const sseClients = new Set<ServerResponse>();

  const broadcast = (event: string, data: unknown) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
    const path = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    try {
      if (path === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, revision, lessonId: currentLesson.id });
        return;
      }

      if (path === '/api/state' && req.method === 'GET') {
        const [ttsCfg, profile] = await Promise.all([loadTtsConfig(), loadLearnerProfile()]);
        sendJson(res, 200, {
          revision,
          lesson: currentLesson,
          jumpTo: lastJump,
          lessons: lessons.map((l) => ({ id: l.id, title: l.title })),
          tts: toPublicTtsConfig(ttsCfg),
          profile,
        });
        return;
      }

      if (path === '/api/profile' && req.method === 'GET') {
        sendJson(res, 200, await loadLearnerProfile());
        return;
      }

      if (path === '/api/profile' && req.method === 'PUT') {
        const patch = (await readJsonBody(req)) as Partial<LearnerProfile>;
        const next = await saveLearnerProfile(patch);
        sendJson(res, 200, next);
        return;
      }

      if (path === '/api/lessons/select' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as { id?: string };
        const found = lessons.find((l) => l.id === body.id);
        if (!found) {
          sendJson(res, 404, { error: 'Lesson not found' });
          return;
        }
        currentLesson = found;
        lastJump = null;
        revision += 1;
        broadcast('lesson', { revision, lesson: currentLesson, jumpTo: null });
        sendJson(res, 200, { ok: true, revision, lessonId: currentLesson.id });
        return;
      }

      if (path === '/api/events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ revision })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (path === '/api/lesson' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as Lesson | LessonPayload;
        const report = checkAndRepairLesson(body);
        if (report.repaired.beats.length === 0) {
          sendJson(res, 400, { error: 'Lesson has no valid beats', report });
          return;
        }
        currentLesson = report.repaired;
        const existingIdx = lessons.findIndex((l) => l.id === currentLesson.id);
        if (existingIdx >= 0) lessons[existingIdx] = currentLesson;
        else lessons.unshift(currentLesson);
        lastJump = null;
        revision += 1;
        broadcast('lesson', { revision, lesson: currentLesson, jumpTo: null });
        sendJson(res, 200, { ok: true, revision, lessonId: currentLesson.id, report });
        return;
      }

      if (path === '/api/beats/insert' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as { afterBeatId?: string; beats?: Beat[] };
        const incoming = Array.isArray(body.beats) ? body.beats : [];
        if (!incoming.length) {
          sendJson(res, 400, { error: 'beats array is required' });
          return;
        }
        const idx = body.afterBeatId
          ? currentLesson.beats.findIndex((b) => b.id === body.afterBeatId)
          : currentLesson.beats.length - 1;
        const insertAt = idx >= 0 ? idx + 1 : currentLesson.beats.length;
        const ctx = contextFromLesson({
          problem: currentLesson.problem,
          figures: currentLesson.figures,
          past: currentLesson.beats.slice(0, insertAt),
          math: null,
          idPrefix: `q${revision}_`,
        });

        const repaired: Beat[] = [];
        const notes: string[] = [];
        for (const rawBeat of incoming) {
          const r = repairBeat(rawBeat, ctx, { allowEnd: false });
          notes.push(...r.notes);
          if (!r.dropped) repaired.push(r.beat);
        }
        if (!repaired.length) {
          sendJson(res, 400, { error: 'No valid beats after repair', notes });
          return;
        }

        const nextBeats = [
          ...currentLesson.beats.slice(0, insertAt),
          ...repaired,
          ...currentLesson.beats.slice(insertAt),
        ];
        currentLesson = { ...currentLesson, figures: Object.values(ctx.figures), beats: nextBeats };
        revision += 1;
        lastJump = { beatId: repaired[0].id, nonce: revision };
        broadcast('lesson', { revision, lesson: currentLesson, jumpTo: lastJump });
        sendJson(res, 200, { ok: true, revision, inserted: repaired.length, jumpTo: lastJump, notes });
        return;
      }

      if (path === '/api/tts/config' && req.method === 'GET') {
        const cfg = await loadTtsConfig();
        sendJson(res, 200, toPublicTtsConfig(cfg));
        return;
      }

      if (path === '/api/tts/config' && req.method === 'PUT') {
        const patch = (await readJsonBody(req)) as Partial<UserTtsConfig>;
        const next = await saveTtsConfig(patch);
        const pub = toPublicTtsConfig(next);
        broadcast('tts_config', pub);
        sendJson(res, 200, pub);
        return;
      }

      if (path === '/api/tts/speak' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as { text?: string; rate?: number };
        const cfg = await loadTtsConfig();
        const { audio, contentType } = await synthesizeSpeech(cfg, body.text ?? '', body.rate ?? cfg.rate ?? 1);
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': String(audio.length),
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        });
        res.end(audio);
        return;
      }

      // Static files from dist/web
      const rel = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
      const safePath = normalize(join(webDir, rel));
      if (!safePath.startsWith(webDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      let target = safePath;
      try {
        const st = await stat(target);
        if (st.isDirectory()) target = join(target, 'index.html');
      } catch {
        target = join(webDir, 'index.html');
      }
      const content = await readFile(target);
      res.writeHead(200, { 'Content-Type': MIME[extname(target)] ?? 'application/octet-stream' });
      res.end(content);
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    server,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
