import { exec } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { installSkill, type SkillHost } from './install-skill.ts';
import {
  loadLearnerProfile,
  profileConfigPath,
  resetLearnerProfile,
  saveLearnerProfile,
  type LearnerLevel,
  type PreferredLanguage,
} from './profile.ts';
import { checkAndRepairLesson, startBlackboardServer } from './server.ts';
import {
  loadTtsConfig,
  saveTtsConfig,
  synthesizeSpeech,
  toPublicTtsConfig,
  ttsConfigPath,
  type TtsProvider,
} from './tts.ts';
import { checkForUpdate, formatUpdateNotice, runSelfUpdate } from './update.ts';
import type { Beat, Lesson } from '../src/blackboard/types.ts';

function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin'
    ? `open "${url}"`
    : process.platform === 'win32'
      ? `start "" "${url}"`
      : `xdg-open "${url}"`;
  exec(cmd, () => undefined);
}

async function readJsonInput(fileOrDash: string): Promise<unknown> {
  if (fileOrDash === '-') {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  return JSON.parse(await readFile(fileOrDash, 'utf8'));
}

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (key !== 'open' && next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function printHelp(): void {
  console.log(`Blackboard Skill CLI (blackboard-skill)

Usage:
  blackboard-skill install-skill [--target claude|agents|workbuddy|cursor]
                                                          Install the Skill into local Claude Code / Codex / WorkBuddy / Cursor skills folder
  blackboard-skill update [--target claude|agents|workbuddy|cursor]
                                                          Upgrade blackboard-skill to @latest and re-sync Skill files
  blackboard-skill --version                              Show installed version and check for updates
  blackboard-skill check <lesson.json | ->                Validate & auto-repair a lesson JSON (math + figure + beats)
  blackboard-skill serve [lesson.json] [--port 4321] [--open]
                                                          Start local blackboard server (or hot-push if already running; pass --open to launch system browser)
  blackboard-skill push <lesson.json | -> [--port 4321]
                                                          Push a new lesson to the running local blackboard server
  blackboard-skill insert <beats.json | -> --after <beatId> [--lesson <lessonId>] [--port 4321]
                                                          Insert raise-hand remedial beats into the live blackboard
  blackboard-skill demo [--port 4321] [--open]            Launch blackboard with built-in demo lessons
  blackboard-skill profile show                           Show saved learner profile (${profileConfigPath()})
  blackboard-skill profile set --grade <...> --level <foundation|standard|advanced> [--language <auto|zh-CN|zh-TW|en>]
  blackboard-skill profile reset                          Clear saved learner profile
  blackboard-skill tts show                               Show current TTS configuration (${ttsConfigPath()})
  blackboard-skill tts set --provider <edge|kokoro|browser|off|openai|volcano|webhook|command> [...]
  blackboard-skill tts test [text]                        Verify current TTS provider synthesizes audio cleanly
`);
}

async function isServerRunning(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return false;
    const data = await res.json() as { ok?: boolean; lessonId?: string; revision?: number } | null;
    return data?.ok === true && typeof data.lessonId === 'string' && Number.isInteger(data.revision);
  } catch {
    return false;
  }
}

export async function runCli(argv: string[]): Promise<void> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
    printHelp();
    return;
  }

  if (cmd === '-v' || cmd === '--version' || cmd === 'version') {
    const info = await checkForUpdate({ force: true });
    console.log(`blackboard-skill v${info.current}`);
    const notice = formatUpdateNotice(info);
    if (notice) console.log(notice);
    return;
  }

  const { positional, flags } = parseFlags(rest);
  const port = Number(flags.port ?? 4321);
  const host = String(flags.host ?? '127.0.0.1');
  if (['serve', 'demo', 'push', 'insert'].includes(cmd)) {
    if (flags.port === true || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('--port must be an integer between 1 and 65535.');
    }
    if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('Use 127.0.0.1 or localhost for the local blackboard.');
  }
  const baseUrl = `http://${host}:${port}`;

  if (cmd === 'update') {
    const target = typeof flags.target === 'string' ? flags.target.trim() : undefined;
    const ok = await runSelfUpdate(target);
    if (!ok) process.exitCode = 1;
    return;
  }

  // Non-blocking 24h throttled update check (writes notice to stderr so JSON stdout stays clean).
  if (cmd === 'check' || cmd === 'serve' || cmd === 'demo' || cmd === 'profile') {
    void checkForUpdate().then((info) => {
      const notice = formatUpdateNotice(info);
      if (notice) console.error(notice);
    }).catch(() => undefined);
  }

  if (cmd === 'install-skill') {
    const rawTarget = typeof flags.target === 'string' ? flags.target.trim().toLowerCase() : '';
    const valid = new Set<SkillHost>(['claude', 'agents', 'workbuddy', 'cursor']);
    const targets = rawTarget && rawTarget !== 'all'
      ? [...new Set(rawTarget.split(',').map((s) => s.trim() as SkillHost))]
      : undefined;
    if (flags.target === true || targets?.some((host) => !valid.has(host))) {
      throw new Error('Expected --target claude, agents, workbuddy or cursor.');
    }
    const res = await installSkill({ targets });
    console.log('Installed Blackboard Skill (blackboard-skill):');
    for (const item of res.installed) {
      console.log(`  - [${item.host}] ${item.dest}`);
    }
    console.log('\nRestart or start a new chat in your Agent tool, then ask it to explain a math or conceptual problem on the blackboard.');
    return;
  }

  if (cmd === 'check') {
    const src = positional[0];
    if (!src) {
      console.error('Missing input file (or "-" for stdin).');
      process.exitCode = 1;
      return;
    }
    const data = await readJsonInput(src);
    const report = checkAndRepairLesson(data);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'push') {
    const src = positional[0];
    if (!src) {
      console.error('Missing lesson JSON file (or "-").');
      process.exitCode = 1;
      return;
    }
    const data = await readJsonInput(src);
    const res = await fetch(`${baseUrl}/api/lesson`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const out = await res.json();
    console.log(JSON.stringify(out, null, 2));
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'insert') {
    const src = positional[0];
    const afterBeatId = typeof flags.after === 'string' ? flags.after : '';
    if (!afterBeatId) throw new Error('Missing --after <beatId>.');
    if (flags.lesson === true) throw new Error('Missing --lesson <lessonId>.');
    if (!src) {
      console.error('Missing beats JSON file (or "-").');
      process.exitCode = 1;
      return;
    }
    const raw = (await readJsonInput(src)) as Beat[] | { beats: Beat[] };
    const beats = Array.isArray(raw) ? raw : raw.beats;
    const res = await fetch(`${baseUrl}/api/beats/insert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ afterBeatId, lessonId: flags.lesson, beats }),
    });
    const out = await res.json();
    console.log(JSON.stringify(out, null, 2));
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'serve' || cmd === 'demo') {
    const src = cmd === 'serve' ? positional[0] : undefined;
    let initialLesson: Lesson | null = null;
    let rawPayload: unknown = null;
    if (src) {
      rawPayload = await readJsonInput(src);
      const report = checkAndRepairLesson(rawPayload);
      if (!report.ok) {
        console.error('Lesson validation failed:', JSON.stringify(report, null, 2));
        process.exitCode = 1;
        return;
      }
      initialLesson = report.repaired;
    }

    // If a server is already running on this port, hot-push the lesson instead of crashing!
    if (await isServerRunning(baseUrl)) {
      if (rawPayload) {
        const res = await fetch(`${baseUrl}/api/lesson`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(rawPayload),
        });
        const out = await res.json();
        if (!res.ok) {
          console.error(JSON.stringify(out, null, 2));
          process.exitCode = 1;
          return;
        }
        console.log(`Updated running blackboard at ${baseUrl}`);
        console.log(JSON.stringify(out, null, 2));
      } else {
        console.log(`Blackboard already running at ${baseUrl}`);
      }
      if (flags.open) openBrowser(baseUrl);
      return;
    }

    const instance = await startBlackboardServer({ port, host, initialLesson });
    console.log(`Blackboard Skill running at ${instance.url}`);
    if (flags.open) openBrowser(instance.url);
    // Keep process alive until SIGINT/SIGTERM.
    await new Promise<void>((resolve) => {
      const stop = () => {
        void instance.close().then(() => resolve());
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return;
  }

  if (cmd === 'profile') {
    const sub = positional[0] ?? 'show';
    if (sub === 'show') {
      const profile = await loadLearnerProfile();
      console.log(JSON.stringify({ configPath: profileConfigPath(), ...profile }, null, 2));
      return;
    }
    if (sub === 'reset') {
      const profile = await resetLearnerProfile();
      console.log(JSON.stringify({ reset: true, ...profile }, null, 2));
      return;
    }
    if (sub === 'set') {
      const patch: Record<string, unknown> = { configured: true };
      if (typeof flags.grade === 'string') patch.grade = flags.grade;
      if (typeof flags.level === 'string') patch.level = flags.level as LearnerLevel;
      if (typeof flags.language === 'string') patch.language = flags.language as PreferredLanguage;
      if (typeof flags.notes === 'string') patch.notes = flags.notes;
      const saved = await saveLearnerProfile(patch);
      console.log(JSON.stringify({ saved: profileConfigPath(), ...saved }, null, 2));
      return;
    }
  }

  if (cmd === 'tts') {
    const sub = positional[0] ?? 'show';
    if (sub === 'show') {
      const cfg = await loadTtsConfig();
      console.log(JSON.stringify({ configPath: ttsConfigPath(), ...toPublicTtsConfig(cfg) }, null, 2));
      return;
    }
    if (sub === 'test') {
      const cfg = await loadTtsConfig();
      const sample = positional.slice(1).join(' ').trim() || '欢迎来到黑板课堂，语音测试成功。';
      if (cfg.provider === 'browser' || cfg.provider === 'off') {
        console.log(JSON.stringify({ ok: true, provider: cfg.provider, note: 'Handled in browser / muted' }, null, 2));
        return;
      }
      const res = await synthesizeSpeech(cfg, sample, cfg.rate ?? 1);
      console.log(JSON.stringify({ ok: true, provider: cfg.provider, bytes: res.audio.length, contentType: res.contentType }, null, 2));
      return;
    }
    if (sub === 'set') {
      const patch: Record<string, unknown> = {};
      if (typeof flags.provider === 'string') patch.provider = flags.provider as TtsProvider;
      if (typeof flags.rate === 'string') patch.rate = Number(flags.rate);
      if (typeof flags['edge-voice'] === 'string') {
        patch.edge = { voice: flags['edge-voice'] };
      }
      if (typeof flags['kokoro-url'] === 'string' || typeof flags['kokoro-voice'] === 'string' || typeof flags['kokoro-model'] === 'string') {
        patch.kokoro = {
          ...(typeof flags['kokoro-url'] === 'string' ? { baseUrl: flags['kokoro-url'] } : {}),
          ...(typeof flags['kokoro-voice'] === 'string' ? { voice: flags['kokoro-voice'] } : {}),
          ...(typeof flags['kokoro-model'] === 'string' ? { model: flags['kokoro-model'] } : {}),
        };
      }
      if (typeof flags['openai-base-url'] === 'string' || typeof flags['openai-key'] === 'string' || typeof flags['openai-voice'] === 'string' || typeof flags['openai-model'] === 'string') {
        patch.openai = {
          ...(typeof flags['openai-base-url'] === 'string' ? { baseUrl: flags['openai-base-url'] } : {}),
          ...(typeof flags['openai-key'] === 'string' ? { apiKey: flags['openai-key'] } : {}),
          ...(typeof flags['openai-voice'] === 'string' ? { voice: flags['openai-voice'] } : {}),
          ...(typeof flags['openai-model'] === 'string' ? { model: flags['openai-model'] } : {}),
        };
      }
      if (typeof flags['volc-key'] === 'string' || typeof flags['volc-speaker'] === 'string') {
        patch.volcano = {
          ...(typeof flags['volc-key'] === 'string' ? { apiKey: flags['volc-key'] } : {}),
          ...(typeof flags['volc-speaker'] === 'string' ? { speaker: flags['volc-speaker'] } : {}),
        };
      }
      if (typeof flags['webhook-url'] === 'string') {
        patch.webhook = { url: flags['webhook-url'] };
      }
      const next = await saveTtsConfig(patch);
      console.log(JSON.stringify({ saved: ttsConfigPath(), ...toPublicTtsConfig(next) }, null, 2));
      return;
    }
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exitCode = 1;
}
