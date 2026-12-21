import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkAndRepairLesson, startBlackboardServer } from '../dist/cli/cli/server.js';
import { DEMO_LESSONS } from '../dist/cli/src/blackboard/demo-lessons.js';
import { followUpPrompt } from '../dist/cli/src/blackboard/follow-up.js';
import { layoutBoard } from '../dist/cli/src/blackboard/layout.js';
import { richHtml } from '../dist/cli/src/blackboard/rich.js';
import { checkInput } from '../dist/cli/src/blackboard/student-input.js';
import { lessonIssues } from '../dist/cli/src/blackboard/validate.js';

const example = async (name) => JSON.parse(await readFile(new URL('../examples/' + name + '.json', import.meta.url), 'utf8'));
const course = await example('sum-of-squares');
const followup = await example('followup');

test('sample lessons validate and the checked example keeps both graded questions', () => {
  for (const demo of DEMO_LESSONS) {
    assert.deepEqual(lessonIssues(demo), []);
    const report = checkAndRepairLesson(demo);
    assert.equal(report.ok, true, JSON.stringify(report));
  }
  const result = checkAndRepairLesson(course);
  assert.equal(result.ok, true);
  assert.deepEqual(result.repairNotes, []);
  assert.deepEqual(result.repaired.beats.map((b) => b.interaction.kind), ['none', 'choice', 'check', 'input', 'end']);
  const wrong = structuredClone(course);
  wrong.math.verified = true;
  wrong.math.checks[1].right = '14';
  const rejected = checkAndRepairLesson(wrong);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.repaired.beats[1].interaction.kind, 'predict');
  assert.equal(rejected.repaired.beats[3].interaction.kind, 'predict');
});

test('malformed lesson, step and diagram objects yield diagnostics instead of exceptions', () => {
  for (const data of [null, [], {}, { lesson: null }, { ...course, math: {} },
    { ...course.lesson, figures: [{ id: 'broken' }] }, { ...course.lesson, beats: [null] }]) {
    const report = checkAndRepairLesson(data);
    assert.equal(report.ok, false);
    assert.ok(report.lessonIssues.length || Object.keys(report.figureIssues).length);
  }
});

test('fill-in answers preserve arithmetic symbols and cannot concatenate invalid input', () => {
  const input = course.lesson.beats[3].interaction;
  for (const answer of ['5²−2×6', '26÷2', '√169', '13', '$\\frac{26}{2}$']) {
    assert.equal(checkInput(answer, input), true, answer);
  }
  for (const answer of ['−13', '1?3', '1，3', '', '12']) {
    assert.equal(checkInput(answer, input), false, answer);
  }
  assert.equal(checkInput('16 平方厘米', { value: '16', unit: '平方厘米' }), true);
  assert.equal(checkInput('16 千克', { value: '16', unit: '平方厘米' }), false);
});

test('follow-up prompt contains the selected item and anchor, without future answers', () => {
  const lesson = course.lesson;
  const about = lesson.beats[2].actions[0].item;
  const question = '为什么有两项？\n可以画图吗？';
  const prompt = followUpPrompt(lesson, 2, { about }, question, 4987);
  assert.ok(prompt.startsWith('[Blackboard Follow-up]\n'));
  const context = JSON.parse(prompt.slice(prompt.indexOf('\n')));
  assert.equal(context.afterBeatId, 'b3');
  assert.equal(context.lessonId, lesson.id);
  assert.equal(context.mode, 'ask');
  assert.equal(context.question, question);
  assert.equal(context.port, 4987);
  assert.deepEqual(context.target, { item: 'expand' });
  assert.equal(context.detail.text, about.text);
  assert.doesNotMatch(prompt, /\[\[|13/);
  const figureLesson = DEMO_LESSONS.find((l) => l.id === 'fold');
  const figure = figureLesson.beats[0].actions[0].item;
  const figPrompt = followUpPrompt(figureLesson, 1, { about: figure }, 'Which angle?', 4321);
  assert.match(figPrompt, /"figureId": "rect"/);
  assert.match(figPrompt, /"item": "fig"/);
});

test('portrait layout keeps column breaks on one column and fits full figures', () => {
  const items = [{ id: 'p', kind: 'line' }, { id: 'eq', kind: 'line', break: 'column' }, { id: 'f', kind: 'figure', size: 'full' }];
  const measures = { f: { w: 1300, h: 500 } };
  const wide = layoutBoard(items, measures);
  const narrow = layoutBoard(items, measures, true);
  assert.equal(wide.boxes.eq.column, 1);
  assert.ok(narrow.boxes.eq.y > narrow.boxes.p.y);
  assert.equal(narrow.boxes.eq.column, 0);
  assert.equal(narrow.pages, 2);
  assert.ok(narrow.boxes.f.x + narrow.boxes.f.w <= narrow.width);
});

test('rich text uses only valid mark identifiers in HTML classes', () => {
  assert.match(richHtml('\\mark{step_2}{text}'), /bb-span--step_2/);
  assert.doesNotMatch(richHtml('\\mark{invalid" id}{text}'), /<span/);
});

test('serve fails before starting the server on invalid math and insert requires an anchor', () => {
  const invalid = structuredClone(course);
  invalid.math.checks[1].right = '0';
  for (const args of [['serve', '-'], ['insert', '-']]) {
    const result = spawnSync(process.execPath, ['bin/cli.mjs', ...args], {
      input: JSON.stringify(invalid), encoding: 'utf8', timeout: 4000,
      env: { ...process.env, BLACKBOARD_SKILL_NO_UPDATE_CHECK: '1' },
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, args[0] === 'serve' ? /mathIssues/ : /--after/);
  }
});

async function classroom(t) {
  const dir = await mkdtemp(join(tmpdir(), 'bb-lesson-'));
  process.env.BLACKBOARD_SKILL_TTS_CONFIG = join(dir, 'tts.json');
  process.env.BLACKBOARD_SKILL_PROFILE_CONFIG = join(dir, 'profile.json');
  const server = await startBlackboardServer({ port: 0, initialLesson: course.lesson });
  t.after(async () => {
    await server.close();
    delete process.env.BLACKBOARD_SKILL_TTS_CONFIG;
    delete process.env.BLACKBOARD_SKILL_PROFILE_CONFIG;
    await rm(dir, { recursive: true, force: true });
  });
  const post = (path, body, headers = {}) => fetch(server.url + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const state = () => fetch(server.url + '/api/state').then((r) => r.json());
  return { server, post, state };
}

test('invalid pushes and stale follow-ups leave the live lesson untouched', async (t) => {
  const { post, state } = await classroom(t);
  const wrong = structuredClone(course);
  wrong.math.checks[0].right = 'a^2+b^2';
  const res = await post('lesson', wrong);
  assert.equal(res.status, 400);
  assert.ok((await res.json()).report.mathIssues.length);
  for (const [params, code] of [[{}, 400], [{ afterBeatId: 'missing' }, 404], [{ afterBeatId: 'b3', lessonId: 'fold' }, 409]]) {
    assert.equal((await post('beats/insert', { ...params, beats: followup })).status, code);
  }
  const current = await state();
  assert.equal(current.revision, 1);
  assert.deepEqual(current.lesson, course.lesson);
  assert.equal(current.jumpTo, null);
});

test('insertions avoid future IDs, survive lesson switches and remain reachable after the end', async (t) => {
  const { post, state } = await classroom(t);
  const beats = structuredClone(followup);
  beats[0].actions[1].item.id = 'answer';
  const res = await post('beats/insert', { afterBeatId: 'b3', lessonId: course.lesson.id, beats });
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal((await state()).lesson.beats[3].id, data.jumpTo.beatId);
  await post('lessons/select', { id: 'fold' });
  await post('lessons/select', { id: course.lesson.id });
  const restored = await state();
  assert.equal(restored.jumpTo, null);
  assert.equal(restored.lesson.beats[3].id, data.jumpTo.beatId);
  assert.deepEqual(lessonIssues(restored.lesson), []);
  await post('beats/insert', { afterBeatId: 'b5', beats: followup });
  const updated = await state();
  assert.deepEqual(lessonIssues(updated.lesson), []);
  assert.equal(updated.lesson.beats.filter((b) => b.interaction.kind === 'end').length, 1);
});

test('local JSON requests work and foreign browser origins are rejected', async (t) => {
  const { server, post, state } = await classroom(t);
  const body = { id: 'nested' };
  assert.equal((await post('lessons/select', body, { Origin: 'https://example.org' })).status, 403);
  assert.equal((await post('lessons/select', body, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await state()).revision, 1);
  assert.equal((await post('lessons/select', body, { Origin: server.url })).status, 200);
  assert.equal((await state()).lesson.id, 'nested');
});
