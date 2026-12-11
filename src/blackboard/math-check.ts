// 数学层的确定性检查：恒等式核验、答案与步骤结果一致、选择题选项一致。后端预解与测试共用。
import { equivalent, PRECHECK_EQUIV_OPTS } from '../lib/algebra-check.ts';
import { compareAnswers, latexToExpr } from '../lib/latex-expr.ts';
import type { MathPlan } from './types.ts';

/** 题目本身带图：题面说「如图」，或者识图给出了图注。 */
export function problemHasFigure(problem: string, confirmedDiagram?: string): boolean {
  if (confirmedDiagram?.trim()) return true;
  return /如图|下图|图中|见图|图\s*\d|所示的?图|如右图|如左图/.test(problem);
}

/**
 * 选择题的选项：字母 → 选项文字（去掉 $ 与首尾空白）。认得「A. …」「$A. 0$」「（A）…」几种写法。
 * 不是选择题返回空对象。
 */
export function extractOptions(problem: string): Record<string, string> {
  const marks: { letter: string; start: number; end: number }[] = [];
  // 「A.」「A、」「（A）」「(A).」几种写法；括号写法后面可以不跟标点。
  const re = /(^|[\s$])\$?\s*(?:[（(]\s*([A-D])\s*[)）]\s*[.．、:：]?|([A-D])\s*[.．、:：])/g;
  let expect = 'A';
  for (const m of problem.matchAll(re)) {
    const letter = m[2] ?? m[3];
    if (letter !== expect) continue;
    const start = (m.index ?? 0) + m[1].length;
    marks.push({ letter, start, end: start + m[0].length - m[1].length });
    expect = String.fromCharCode(expect.charCodeAt(0) + 1);
  }
  if (marks.length < 2) return {};
  const out: Record<string, string> = {};
  marks.forEach((mark, i) => {
    const raw = problem.slice(mark.end, i + 1 < marks.length ? marks[i + 1].start : problem.length);
    out[mark.letter] = raw.replace(/\$/g, '').replace(/\s+/g, ' ').trim();
  });
  return out;
}

/** 所有步骤的结果值，按出现顺序。 */
export function allResults(plan: MathPlan): { step: string; name: string; value: string }[] {
  return plan.steps.flatMap((s) => Object.entries(s.results ?? {}).map(([name, value]) => ({ step: s.id, name, value })));
}

/** 恒等式核验（预解容差，见 algebra-check PRECHECK_EQUIV_OPTS）。返回没通过的条目说明。 */
export function failedChecks(checks: MathPlan['checks']): string[] {
  const failed: string[] = [];
  for (const c of checks) {
    const left = latexToExpr(c.left) ?? c.left;
    const right = latexToExpr(c.right) ?? c.right;
    const result = equivalent(left, right, PRECHECK_EQUIV_OPTS);
    if (result.error) failed.push(`${c.left} ≟ ${c.right}：引擎算不出来（${result.error}）`);
    else if (!result.equivalent) {
      const ce = result.counterexample;
      failed.push(`${c.left} ≟ ${c.right}：不相等${ce ? `（左边 ${ce.a.toPrecision(6)}，右边 ${ce.b.toPrecision(6)}）` : ''}`);
    }
  }
  return failed;
}

/**
 * 拿掉引擎算不出来的结果（「解集=x>=1」「圆心角=2×圆周角」这类结论）和算不出来的 answer.value，就地修改 plan。
 * 以前这些都算问题、整轮重新推理（真实题测试里 12 节有 4 节因此多等 5–16 秒）；结论照样写在步骤的 claim 里，
 * 只是不能拿来出判对错的题。返回拿掉了什么，记进 trace。
 */
export function pruneUncomputable(plan: MathPlan): string[] {
  const dropped: string[] = [];
  for (const step of plan.steps) {
    if (!step.results) continue;
    for (const [name, value] of Object.entries(step.results)) {
      if (latexToExpr(value) !== null) continue;
      delete step.results[name];
      dropped.push(`${step.id}：${name}=${value}`);
    }
  }
  if (plan.answer.value !== undefined && latexToExpr(plan.answer.value) === null) {
    dropped.push(`answer.value=${plan.answer.value}`);
    plan.answer = { ...plan.answer, value: undefined };
  }
  return dropped;
}

/** 结构与一致性问题（不含恒等式核验）。问题文字直接回喂给模型。 */
export function mathPlanIssues(plan: MathPlan, problem: string): string[] {
  const issues: string[] = [];
  if (!plan.steps.length) issues.push('steps 不能为空');
  const ids = new Set<string>();
  for (const step of plan.steps) {
    if (ids.has(step.id)) issues.push(`步骤 id ${step.id} 重复`);
    ids.add(step.id);
    for (const [name, value] of Object.entries(step.results ?? {})) {
      if (latexToExpr(value) === null) issues.push(`${step.id} 的结果 ${name}=${value} 不是引擎能算的式子（用 ASCII：^ * / sqrt() pi，角度只写度数；不是数或式子的结论别放进 results）`);
    }
  }
  if (!plan.checks.length) issues.push('checks 不能为空：至少写一条能锚定答案的恒等式');

  const value = plan.answer.value;
  if (value !== undefined) {
    if (latexToExpr(value) === null) issues.push(`answer.value=${value} 不是引擎能算的式子`);
    else if (!allResults(plan).some((r) => compareAnswers(r.value, value) === 'same')) {
      issues.push(`answer.value=${value} 没有出现在任何一步的 results 里：最终答案所在的那一步要把它写进 results`);
    }
  }

  const options = extractOptions(problem);
  if (Object.keys(options).length) {
    const letter = plan.answer.option;
    if (!letter || !(letter in options)) issues.push(`这是选择题：answer.option 要填 ${Object.keys(options).join(' / ')} 之一`);
    else if (value !== undefined) {
      const verdict = compareAnswers(options[letter], value);
      if (verdict === 'different') {
        const match = Object.entries(options).find(([, text]) => compareAnswers(text, value) === 'same');
        issues.push(`选项 ${letter} 的内容是「${options[letter]}」，和你算出的 ${value} 不一致${match ? `（和它一致的是选项 ${match[0]}）` : '（没有哪个选项和它一致，请重新检查）'}`);
      }
    }
  }
  return issues;
}
