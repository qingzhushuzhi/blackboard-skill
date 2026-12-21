import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { packageRoot } from './paths.ts';
import { closingBeat, contextFromLesson, createRepairContext, repairBeat } from '../src/blackboard/beat-repair.ts';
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

/** Keep invalid JSON shapes in the same diagnostic format as invalid lessons. */
function invalidLesson(message: string): CheckReport {
  return {
    ok: false, mathIssues: [], figureIssues: {}, repairNotes: [],
    lessonIssues: [{ beat: '', message }],
    repaired: { id: '', title: '', problem: '', figures: [], beats: [] },
  };
}

export function checkAndRepairLesson(input: unknown): CheckReport {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalidLesson('Expected a lesson object.');
  const payload = 'lesson' in input ? input as LessonPayload : { lesson: input as Lesson, math: null };
  const raw = payload.lesson;
  const math = payload.math ?? null;
  if (!raw || typeof raw.problem !== 'string' || !Array.isArray(raw.beats)
    || (raw.figures != null && !Array.isArray(raw.figures))
    || (raw.id != null && typeof raw.id !== 'string') || (raw.title != null && typeof raw.title !== 'string')) {
    return invalidLesson('Expected lesson.problem (string), lesson.beats (array) and optional lesson.figures (array).');
  }
  if (math !== null && (!Array.isArray(math.steps) || !Array.isArray(math.checks) || !math.answer
    || math.steps.some((step) => !step || Object.values(step.results ?? {}).some((v) => typeof v !== 'string'))
    || math.checks.some((c) => typeof c?.left !== 'string' || typeof c?.right !== 'string'))) {
    return invalidLesson('Expected math.steps with string results, math.checks with left/right expressions and math.answer.');
  }

  const mIssues = math ? [...mathPlanIssues(math, raw.problem), ...failedChecks(math.checks)] : [];
  const fIssues: Record<string, string[]> = Object.create(null);
  const figures = new Set<string>();
  for (const fig of raw.figures ?? []) {
    if (!fig || typeof fig.id !== 'string' || !fig.id) return invalidLesson('Each figure needs an id.');
    if (figures.has(fig.id)) return invalidLesson(`Duplicate figure id: ${fig.id}`);
    figures.add(fig.id);
    try {
      const issues = figureIssues(fig, raw.problem);
      if (issues.length) fIssues[fig.id] = issues;
    } catch (error) {
      fIssues[fig.id] = [`Invalid figure structure: ${error instanceof Error ? error.message : error}`];
    }
  }

  const ctx = createRepairContext({
    problem: raw.problem,
    figures: (raw.figures ?? []).filter((fig) => !fIssues[fig.id]),
    // The client cannot assert verification. Only local checks can enable grading.
    math: math ? { ...math, verified: mIssues.length === 0 } : null,
    phases: ['open', 'read', 'teach', 'wrap'],
  });
  const repairedBeats: Beat[] = [];
  const repairNotes: string[] = [];
  const rawBeats = raw.beats ?? [];
  rawBeats.forEach((rawBeat, idx) => {
    const res = repairBeat(rawBeat, ctx, { allowEnd: idx === rawBeats.length - 1 });
    for (const note of res.notes) repairNotes.push(`[${rawBeat?.id ?? '?'}] ${note}`);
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
  if (!repaired.beats.length) lIssues.push({ beat: '', message: 'Lesson has no valid beats.' });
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
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

export function defaultWebDistDir(): string {
  return join(packageRoot, 'dist', 'web');
}

export async function startBlackboardServer(options: BlackboardServerOptions = {}) {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4321;
  const webDir = options.webDistDir ?? defaultWebDistDir();

  let currentLesson: Lesson = options.initialLesson ?? DEMO_LESSONS[0];
  let revision = 1;
  let lastJump: { beatId: string; nonce: number } | null = null;
  const lessons = new Map(DEMO_LESSONS.map((lesson) => [lesson.id, lesson]));
  lessons.set(currentLesson.id, currentLesson);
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
    try {
      const url = new URL(req.url ?? '/', `http://${host}:${port}`);
      const path = url.pathname;
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // The player and Vite proxy are same-origin. CLI requests have no Origin.
      if (path.startsWith('/api/')) {
        const { origin, host: authority } = req.headers;
        if (!authority || !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(authority)
          || (origin !== undefined && origin !== `http://${authority}`)) {
          sendJson(res, 403, { error: 'Only local same-origin requests are allowed.' });
          return;
        }
        if ((req.method === 'POST' || req.method === 'PUT')
          && req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          sendJson(res, 415, { error: 'Expected application/json.' });
          return;
        }
      }
      if (path === '/api/health' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, revision, lessonId: currentLesson.id });
        return;
      }

      if (path === '/api/state' && req.method === 'GET') {
        const [ttsCfg, profile] = await Promise.all([loadTtsConfig(), loadLearnerProfile()]);
        sendJson(res, 200, {
          revision,
          port: req.socket.localPort,
          lesson: currentLesson,
          jumpTo: lastJump,
          lessons: Array.from(lessons.values(), (l) => ({ id: l.id, title: l.title })),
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
        const found = body.id && lessons.get(body.id);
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
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ revision })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (path === '/api/lesson' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const report = checkAndRepairLesson(body);
        if (!report.ok) {
          sendJson(res, 400, { error: 'Lesson validation failed', report });
          return;
        }
        currentLesson = report.repaired;
        lessons.set(currentLesson.id, currentLesson);
        lastJump = null;
        revision += 1;
        broadcast('lesson', { revision, lesson: currentLesson, jumpTo: null });
        sendJson(res, 200, { ok: true, revision, lessonId: currentLesson.id, report });
        return;
      }

      if (path === '/api/beats/insert' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as { lessonId?: string; afterBeatId?: string; beats?: Beat[] };
        if (body?.lessonId !== undefined && body.lessonId !== currentLesson.id) {
          sendJson(res, 409, { error: 'The active lesson has changed. Select the original lesson and try again.' });
          return;
        }
        if (!body?.afterBeatId) {
          sendJson(res, 400, { error: 'afterBeatId is required' });
          return;
        }
        const incoming = Array.isArray(body.beats) ? body.beats : [];
        if (!incoming.length) {
          sendJson(res, 400, { error: 'beats array is required' });
          return;
        }
        const idx = currentLesson.beats.findIndex((b) => b.id === body.afterBeatId);
        if (idx < 0) {
          sendJson(res, 404, { error: 'Anchor beat not found', afterBeatId: body.afterBeatId });
          return;
        }
        const insertAt = idx + 1;
        const past = currentLesson.beats.slice(0, insertAt);
        const future = currentLesson.beats.slice(insertAt);
        const ctx = contextFromLesson({
          problem: currentLesson.problem,
          figures: currentLesson.figures,
          past,
          reserved: future.flatMap((b) => b.actions.flatMap((a) => a.op === 'write' ? [a.item.id] : [])),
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

        const nextBeats = [...past, ...repaired, ...future];
        // A question about the conclusion must also be reachable on replay.
        if (!future.length && past[idx].interaction.kind === 'end') {
          nextBeats[idx] = { ...past[idx], interaction: { kind: 'none' } };
          const last = nextBeats[nextBeats.length - 1];
          if (last.interaction.kind === 'none') last.interaction = { kind: 'end' };
          else nextBeats.push(closingBeat(ctx));
        }
        currentLesson = { ...currentLesson, figures: Object.values(ctx.figures), beats: nextBeats };
        lessons.set(currentLesson.id, currentLesson);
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
          'Cache-Control': 'no-store',
        });
        res.end(audio);
        return;
      }

      if (path.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Unknown API route' });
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
      sendJson(res, err instanceof SyntaxError ? 400 : 500, { error: err instanceof Error ? err.message : String(err) });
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
    close: () => new Promise<void>((resolve) => {
      for (const client of sseClients) client.end();
      server.close(() => resolve());
    }),
  };
}
