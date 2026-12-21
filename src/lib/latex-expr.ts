// 答案记号转换：LaTeX / 混排答案 → evalExpr 能吃的 ASCII 表达式。
// 黑板课堂用它判选项和学生输入（docs/blackboard-classroom.md §2.5）。
// 只做确定性的记号转换：转不了（含中文叙述、不等式、区间、多个答案）就返回 null，调用方不硬判。

import { equivalent, freeVars, normalize } from './algebra-check.ts';
import { evalExpr } from './expr.ts';

/** 末尾可以剥掉的单位（长的写在前面，先匹配）。 */
const UNIT_WORDS = [
  '平方厘米', '平方分米', '平方毫米', '平方千米', '平方公里', '平方米',
  '立方厘米', '立方分米', '立方米', '厘米', '分米', '毫米', '千米', '公里', '米',
  '千克', '公斤', '克', '小时', '分钟', '秒', '天', '度', '个', '元', '人', '只', '张', '条', '块', '倍', '岁',
];
const LATIN_UNITS = /^(?:cm|mm|dm|km|m|kg|g|s|h|min)(?:\^?\{?[23]\}?|²|³)?$/;

const COMMANDS: Record<string, string> = {
  times: '*',
  cdot: '*',
  ast: '*',
  div: '/',
  pi: 'pi',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  ln: 'ln',
  lg: 'lg',
  exp: 'exp',
};
const DROPPED = new Set(['left', 'right', 'displaystyle', 'textstyle', 'quad', 'qquad', 'big', 'Big', 'bigl', 'bigr', 'Bigl', 'Bigr']);

class Unsupported extends Error {}

/** 读一个 TeX 参数：{…} 整组，或者单个字符。返回内容与下一个位置。 */
function readArg(s: string, i: number): [string, number] {
  while (s[i] === ' ') i++;
  if (s[i] === '{') {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === '{') depth++;
      else if (s[j] === '}' && --depth === 0) return [s.slice(i + 1, j), j + 1];
    }
    throw new Unsupported('括号不配对');
  }
  if (s[i] === '\\') {
    const m = /^\\[A-Za-z]+/.exec(s.slice(i));
    if (m) return [m[0], i + m[0].length];
  }
  if (i >= s.length) throw new Unsupported('缺参数');
  return [s[i], i + 1];
}

/** 逐个处理 TeX 命令；分数、根号的参数递归转换。 */
function convert(s: string): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch !== '\\') {
      out += ch === '{' ? '(' : ch === '}' ? ')' : ch;
      i++;
      continue;
    }
    const m = /^\\([A-Za-z]+)/.exec(s.slice(i));
    if (!m) {
      // \, \; \! \  \% 这类单字符命令
      const next = s[i + 1];
      if (next === '%') out += '/100';
      else if (next === '{') out += '(';
      else if (next === '}') out += ')';
      else if (!/[,;:! ]/.test(next ?? '')) throw new Unsupported(`不认识 \\${next}`);
      i += 2;
      continue;
    }
    const name = m[1];
    i += m[0].length;
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
      const [num, a] = readArg(s, i);
      const [den, b] = readArg(s, a);
      out += `((${convert(num)})/(${convert(den)}))`;
      i = b;
    } else if (name === 'sqrt') {
      let index: string | null = null;
      if (s[i] === '[') {
        const close = s.indexOf(']', i);
        if (close < 0) throw new Unsupported('根指数不配对');
        index = s.slice(i + 1, close);
        i = close + 1;
      }
      const [body, next] = readArg(s, i);
      out += index ? `((${convert(body)})^(1/(${convert(index)})))` : `sqrt(${convert(body)})`;
      i = next;
    } else if (name === 'circ' || name === 'degree') {
      // 度数记号在 stripDegrees 里处理过；这里残留的也直接去掉
    } else if (name === 'mathrm' || name === 'text' || name === 'textrm' || name === 'rm' || name === 'operatorname') {
      const [body, next] = name === 'rm' ? [s.slice(i).trim(), s.length] : readArg(s, i);
      const plain = body.replace(/\s+/g, '');
      if (LATIN_UNITS.test(plain) || UNIT_WORDS.includes(plain)) {
        // 单位：丢掉，连同单位上的次方（\mathrm{cm}^2）
        if (s[next] === '^') {
          i = readArg(s, next + 1)[1];
          continue;
        }
      } else if (/^(?:sin|cos|tan|ln|lg|exp)$/.test(plain)) {
        out += plain;
      } else {
        throw new Unsupported(`文字 ${body}`);
      }
      i = next;
    } else if (name in COMMANDS) {
      out += COMMANDS[name];
    } else if (DROPPED.has(name)) {
      // 排版命令
    } else {
      throw new Unsupported(`不认识 \\${name}`);
    }
  }
  return out;
}

function stripUnits(s: string): string {
  let t = s.trim();
  for (let changed = true; changed;) {
    changed = false;
    for (const unit of UNIT_WORDS) {
      if (t.endsWith(unit)) {
        t = t.slice(0, -unit.length).trim();
        changed = true;
      }
    }
    // 两个字母的单位紧跟数字也剥；单个 m 只在空格后剥，免得把参数 m 当单位。
    const latin = /(?:[\s\d)])((?:cm|mm|dm|km|kg)(?:\^\{?[23]\}?|²|³)?)$/.exec(t) ?? /\s(m(?:\^\{?[23]\}?|²|³)?)$/.exec(t);
    if (latin) {
      t = t.slice(0, t.length - latin[1].length).trim();
      changed = true;
    }
  }
  return t;
}

/**
 * 把一个答案（选项、步骤结果、学生输入）转成 ASCII 表达式。转不了返回 null。
 * 认得：$…$、\frac \dfrac \sqrt[n]、\times \cdot \div、\pi、度数 ^\circ / °、百分号、末尾单位、「x=…」「A. …」前缀。
 */
export function latexToExpr(raw: string, options: { stripUnits?: boolean } = {}): string | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/^[(（]?[A-H][)）.．、:：]\s*(?=\S)/, '');
  s = s.replace(/\$/g, '').replace(/\\[,;:! ]/g, ' ').replace(/~/g, ' ').trim();
  s = s.replace(/\^\s*\{\s*\\circ\s*\}|\^\s*\\circ|°|\\degree/g, '');
  if (options.stripUnits !== false) s = stripUnits(s);
  s = s.replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[−–—]/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/');
  s = s.replace(/\\?%$/, '/100');
  let expr: string;
  try {
    expr = convert(s);
  } catch {
    return null;
  }
  // 「x=2」「AE=√29/3」：只留右边；两个及以上等号、不等号、逗号（多个答案）不转。
  const parts = expr.split('=');
  if (parts.length > 2) return null;
  if (parts.length === 2) {
    if (!/^\s*[A-Za-z][A-Za-z0-9]{0,2}(?:\([A-Za-z0-9]\))?\s*$/.test(parts[0])) return null;
    expr = parts[1];
  }
  if (/[<>≤≥≠,，;；_\\]/.test(expr)) return null;
  if (/[^\x20-\x7e√²³⁰¹⁴-⁹⁺⁻]/.test(expr)) return null;
  expr = expr.trim();
  if (!expr) return null;
  try {
    const norm = normalize(expr);
    const vars = freeVars(norm);
    const probe = Object.fromEntries(vars.map((v, k) => [v, 1.37 + k * 0.61]));
    const value = evalExpr(norm, probe);
    if (!Number.isFinite(value)) return null;
    return norm;
  } catch {
    return null;
  }
}

/** 文字答案的比较形：去掉空白、标点、$ 与选项前缀。 */
function plainText(raw: string): string {
  return String(raw)
    .replace(/^[(（]?[A-H][)）.．、:：]\s*(?=\S)/, '')
    .replace(/[\s$。，,.、：:；;！!？?“”"'‘’「」（）()]/g, '')
    .toLowerCase();
}

export type AnswerVerdict = 'same' | 'different' | 'unknown';

/**
 * 两个答案是不是同一个值。都能转成表达式时用代数等价判定（严格容差）；
 * 都转不了时只认去掉标点后的字面相同；一边能转一边不能，判不了。
 */
export function compareAnswers(a: string, b: string): AnswerVerdict {
  const ea = latexToExpr(a);
  const eb = latexToExpr(b);
  if (ea !== null && eb !== null) {
    const result = equivalent(ea, eb);
    if (result.error) return 'unknown';
    return result.equivalent ? 'same' : 'different';
  }
  const ta = plainText(a);
  const tb = plainText(b);
  if (!ta || !tb) return 'unknown';
  return ta === tb ? 'same' : 'unknown';
}
