import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installSkill } from '../dist/cli/cli/install-skill.js';
import { checkAndRepairLesson, startBlackboardServer } from '../dist/cli/cli/server.js';
import { checkForUpdate, compareSemver, formatUpdateNotice } from '../dist/cli/cli/update.js';

test('checkAndRepairLesson validates general non-math lesson cleanly', () => {
  const report = checkAndRepairLesson({
    lesson: {
      id: 'cs-bsearch',
      title: 'Binary Search',
      problem: 'Why is binary search $O(\\log n)$?',
      figures: [],
      beats: [
        {
          id: 'b1',
          phase: 'open',
          say: 'Let us see why binary search runs in logarithmic time. [[1]]',
          actions: [
            { at: 1, op: 'write', item: { id: 'l1', kind: 'line', text: 'Each comparison cuts the search range in half.' } },
          ],
          interaction: { kind: 'none' },
        },
        {
          id: 'b2',
          phase: 'wrap',
          say: 'After k steps the range shrinks to size one, so [[1]] we get log n.',
          actions: [
            { at: 1, op: 'write', item: { id: 'ans', kind: 'answer', text: '$O(\\log n)$' } },
          ],
          interaction: { kind: 'end' },
        },
      ],
    },
  });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.repaired.beats.length, 2);
});

test('checkAndRepairLesson catches invalid math check deterministically', () => {
  const report = checkAndRepairLesson({
    math: {
      problem: 'Compute $2 + 3$.',
      steps: [{ id: 's1', claim: 'Add', basis: 'Arithmetic', results: { sum: '6' } }],
      checks: [{ left: '2 + 3', right: '6' }],
      answer: { value: '6', text: '$6$' },
      insight: 'Simple addition',
      pitfall: 'Miscounting',
      difficulty: 'easy',
    },
    lesson: {
      id: 'bad-math',
      title: 'Bad Math',
      problem: 'Compute $2 + 3$.',
      figures: [],
      beats: [
        {
          id: 'b1',
          phase: 'open',
          say: 'Let us check two plus three.',
          actions: [],
          interaction: { kind: 'end' },
        },
      ],
    },
  });
  assert.equal(report.ok, false);
  assert.ok(report.mathIssues.length > 0, 'Expected deterministic mathIssues');
});

test('local server handles lesson push, raise-hand beat insert, and TTS config redaction', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'socramind-bb-'));
  process.env.SOCRAMIND_TTS_CONFIG = join(dir, 'tts.json');
  process.env.SOCRAMIND_PROFILE_CONFIG = join(dir, 'profile.json');
  const srv = await startBlackboardServer({ port: 0, host: '127.0.0.1' });
  try {
    const initProfile = await fetch(`${srv.url}/api/profile`).then((r) => r.json());
    assert.equal(initProfile.configured, false);

    const savedProfile = await fetch(`${srv.url}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grade: '高一', level: 'foundation', language: 'zh-CN' }),
    }).then((r) => r.json());
    assert.equal(savedProfile.configured, true);
    assert.equal(savedProfile.grade, '高一');
    assert.equal(savedProfile.level, 'foundation');

    const health = await fetch(`${srv.url}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const pushRes = await fetch(`${srv.url}/api/lesson`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'live-1',
        title: 'Live Lesson',
        problem: 'Solve $x + 2 = 5$.',
        figures: [],
        beats: [
          {
            id: 'b1',
            phase: 'open',
            say: 'Subtract two from both sides. [[1]]',
            actions: [{ at: 1, op: 'write', item: { id: 'l1', kind: 'line', text: '$x = 5 - 2 = 3$' } }],
            interaction: { kind: 'end' },
          },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(pushRes.ok, true);

    const insertRes = await fetch(`${srv.url}/api/beats/insert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        afterBeatId: 'b1',
        beats: [
          {
            id: 'q1',
            phase: 'teach',
            say: 'Because subtracting two from both sides keeps the equation balanced. [[1]]',
            actions: [{ at: 1, op: 'write', item: { id: 'note1', kind: 'note', text: 'Same operation on both sides' } }],
            interaction: { kind: 'check' },
          },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(insertRes.ok, true);
    assert.match(insertRes.jumpTo.beatId, /^q\d+_1$/);

    const ttsSaved = await fetch(`${srv.url}/api/tts/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        openai: { baseUrl: 'http://127.0.0.1:8880/v1', apiKey: 'sk-secret-test', model: 'kokoro', voice: 'af_heart' },
      }),
    }).then((r) => r.json());
    assert.equal(ttsSaved.provider, 'openai');
    assert.equal(ttsSaved.openai.hasApiKey, true);
    assert.equal('apiKey' in ttsSaved.openai, false, 'Secret apiKey must not be leaked to browser');
  } finally {
    await srv.close();
    delete process.env.SOCRAMIND_TTS_CONFIG;
    delete process.env.SOCRAMIND_PROFILE_CONFIG;
    await rm(dir, { recursive: true, force: true });
  }
});

test('installSkill copies SKILL.md and references into detected agent directories', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'socramind-home-'));
  try {
    const res = await installSkill({ homeDir: fakeHome, targets: ['claude', 'workbuddy'] });
    assert.equal(res.installed.length, 2);
    const claudeSkill = await readFile(join(fakeHome, '.claude', 'skills', 'blackboard-skill', 'SKILL.md'), 'utf8');
    const wbSchema = await readFile(join(fakeHome, '.workbuddy-ai', 'skills', 'blackboard-skill', 'references', 'lesson-schema.md'), 'utf8');
    assert.match(claudeSkill, /name: blackboard-skill/);
    assert.match(wbSchema, /MathPlan/);
  } finally {
    await rm(fakeHome, { recursive: true, force: true });
  }
});

test('compareSemver and cached update check detect newer version without network', async () => {
  assert.ok(compareSemver('0.1.2', '0.1.0') > 0);
  assert.ok(compareSemver('0.1.0', '0.1.0') === 0);
  assert.ok(compareSemver('0.1.0', '0.2.0') < 0);

  const dir = await mkdtemp(join(tmpdir(), 'bb-upd-'));
  const cacheFile = join(dir, 'update-check.json');
  process.env.BLACKBOARD_SKILL_UPDATE_CACHE = cacheFile;
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(cacheFile, JSON.stringify({ lastCheckedAt: Date.now(), latestVersion: '9.9.9' }), 'utf8');
    const info = await checkForUpdate();
    assert.equal(info.fromCache, true);
    assert.equal(info.hasUpdate, true);
    assert.match(formatUpdateNotice(info) ?? '', /blackboard-skill update/);
  } finally {
    delete process.env.BLACKBOARD_SKILL_UPDATE_CACHE;
    await rm(dir, { recursive: true, force: true });
  }
});
