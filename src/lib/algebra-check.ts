// 自由代数步骤检验器 —— 第 1 层「判等价」（确定性）+ 确定性归一化。
//
// 设计立场（与全局架构一致）：
//   裁判是确定性的数值恒等检验，**不交给 LLM**。
//   - normalize(): 把学生写的表面变体（²、unicode 负号、×÷·、√、隐式乘号）清成 evalExpr 能吃的标准串。
//     这是「确定性」的清洗，不是 LLM 翻译；LLM 翻译是另一层、不在这里。
//   - equivalent(): 给自由变量随机代值，两边都用 evalExpr 求值比对（Schwartz–Zippel 概率恒等检验）。
//     用**种子化 RNG**，所以同一对输入永远得到同一判定 —— verdict 可复现、方差为 0，这正是它能被信任的原因。
//
// 复用单一事实源：求值一律走 src/lib/expr.ts 的 evalExpr（手写解析器，无 eval/new Function）。

import { evalExpr } from './expr.ts';

// ───────────────────────── 归一化（确定性） ─────────────────────────

const SUPERSCRIPTS: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁺': '+', '⁻': '-',
};

// evalExpr 认识的函数名（用于隐式乘号判断：紧跟 '(' 的字母串若是函数，则不拆、不插 *）
const KNOWN_FUNCS = new Set([
  'sqrt', 'abs', 'min', 'max', 'hypot', 'pow', 'floor', 'ceil', 'round', 'sin', 'cos', 'tan',
]);
const KNOWN_CONSTS = new Set(['pi', 'e']);

/** 把上标数字串（如 "²", "⁻¹"）转成 "^(...)" 形式。 */
function liftSuperscripts(s: string): string {
  return s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/gu, (run) => {
    const ascii = Array.from(run).map((ch) => SUPERSCRIPTS[ch] ?? '').join('');
    return `^(${ascii})`;
  });
}

/**
 * 确定性归一化：把常见表面变体清成 evalExpr 标准串。
 * 处理：unicode 运算符/负号、上标、√、去空白、隐式乘号（数字接括号/字母、括号接括号/字母/数字、相邻单字母变量）。
 * 不做：方法层面的「翻译」（那需要上下文/LLM，属于第 2 层另一块）。
 */
export function normalize(raw: string): string {
  if (raw == null) return '';
  let s = String(raw);

  // 1) unicode 运算符与负号 → ascii
  s = s
    .replace(/[−–—]/g, '-')   // U+2212 minus、en/em dash
    .replace(/[×∗·•]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/[，]/g, ',');

  // 2) 上标 → ^(...)
  s = liftSuperscripts(s);

  // 3) 根号：√(...) → sqrt(...)；√<数字/字母> → sqrt(<token>)
  s = s.replace(/√\s*\(/g, 'sqrt(');
  s = s.replace(/√\s*([0-9]+(?:\.[0-9]+)?|[A-Za-z])/g, 'sqrt($1)');

  // 4) 去掉所有空白（隐式乘号判断在无空白串上做更稳）
  s = s.replace(/\s+/g, '');

  // 5) 隐式乘号：基于轻量 token 扫描插入 '*'
  s = insertImplicitMultiplication(s);

  return s;
}

type NTok =
  | { t: 'num'; v: string }
  | { t: 'word'; v: string }   // 连续字母（可能是函数名 / 常量 / 一串单字母变量）
  | { t: 'op'; v: string };

function scanTokens(s: string): NTok[] {
  const toks: NTok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if ((c >= '0' && c <= '9') || c === '.') {
      let j = i + 1;
      while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j++;
      toks.push({ t: 'num', v: s.slice(i, j) });
      i = j;
    } else if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_') {
      let j = i + 1;
      while (j < s.length && /[A-Za-z0-9_]/.test(s[j])) j++;
      toks.push({ t: 'word', v: s.slice(i, j) });
      i = j;
    } else {
      toks.push({ t: 'op', v: c });
      i++;
    }
  }
  return toks;
}

/** 一段连续字母 word 是否「函数名」：本身是已知函数，或紧跟左括号。 */
function isFuncWord(word: string, nextIsParen: boolean): boolean {
  return KNOWN_FUNCS.has(word) || (nextIsParen && /^[A-Za-z_][A-Za-z0-9_]*$/.test(word) && word.length > 1);
}

/**
 * 把一个 word 展开：函数名/常量原样保留；否则视为相邻单字母变量串，用 '*' 连接（xy → x*y）。
 * 带数字后缀的标识符（x2）当作单变量，不拆。
 */
function expandWord(word: string, nextIsParen: boolean): string {
  if (isFuncWord(word, nextIsParen)) return word;
  if (KNOWN_CONSTS.has(word)) return word;
  if (/[0-9_]/.test(word)) return word; // 含数字/下划线 → 单一变量名，不拆
  if (word.length === 1) return word;
  return word.split('').join('*'); // 纯多字母 → 拆成单字母变量乘积
}

function insertImplicitMultiplication(s: string): string {
  const toks = scanTokens(s);
  let out = '';
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    const next = toks[i + 1];
    const nextIsParen = !!next && next.t === 'op' && next.v === '(';

    let piece: string;
    if (tk.t === 'word') piece = expandWord(tk.v, nextIsParen);
    else piece = tk.v;

    out += piece;
    if (!next) continue;

    // 判断 tk 与 next 之间是否需要插入 '*'
    const cur = tk;
    const curIsValueEnd =
      cur.t === 'num' ||
      (cur.t === 'op' && cur.v === ')') ||
      (cur.t === 'word' && !isFuncWord(cur.v, nextIsParen)); // 变量结尾（函数名后面接 '(' 不算）

    const nextStartsValue =
      next.t === 'num' ||
      next.t === 'word' ||
      (next.t === 'op' && next.v === '(');

    // 例外：函数名后面紧跟 '(' 不插（sin(x)），上面 curIsValueEnd 已排除函数名
    if (curIsValueEnd && nextStartsValue) {
      // num 后跟 num 不该出现（同一数字会被合并），其余值-值相邻插 '*'
      out += '*';
    }
  }
  return out;
}

// ───────────────────────── 自由变量识别 ─────────────────────────

/** 找出表达式里的自由变量（排除函数名与常量 pi/e）。输入应已 normalize。 */
export function freeVars(expr: string): string[] {
  const toks = scanTokens(expr);
  const vars = new Set<string>();
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t !== 'word') continue;
    const next = toks[i + 1];
    const nextIsParen = !!next && next.t === 'op' && next.v === '(';
    if (nextIsParen && KNOWN_FUNCS.has(tk.v)) continue; // 函数调用
    if (KNOWN_CONSTS.has(tk.v)) continue;
    if (nextIsParen) continue; // 形如 name(...) 的未知函数，也不当变量
    vars.add(tk.v);
  }
  return [...vars].sort();
}

// ───────────────────────── 种子化 RNG（可复现） ─────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ───────────────────────── 第 1 层：判等价 ─────────────────────────

export interface EquivOptions {
  /** 需要比对成功的有效采样点数（达到即判等价）。默认 16。 */
  samples?: number;
  /** 最多尝试多少个随机点（含被跳过的无效点）。默认 200。 */
  maxAttempts?: number;
  /** 采样区间 [lo, hi]。默认 [-7, 7]。 */
  lo?: number;
  hi?: number;
  /** 比对容差：|a-b| <= atol + rtol*max(|a|,|b|)。 */
  atol?: number;
  rtol?: number;
  /** RNG 种子（保证可复现）。默认 0x5eed。 */
  seed?: number;
  /** 低于这个有效点数则标记 lowConfidence。默认 6。 */
  minPoints?: number;
}

/**
 * 预解自验专用容差（仅 `solveProblem` checks 等「老师底牌自洽」路径显式传入）。
 *
 * 题面常附「√3≈1.73 / sin65°≈0.91」两位小数参考数据；模型写出的 check 两边
 * 只能近似相等，默认 atol=1e-9 / rtol=1e-7 必然误杀正确底牌并触发重试超时。
 *
 * 量级依据（`prb_01KYNTRDE1KFK2BG07529XAR5D` 实测 + 误差传播）：
 * - 真实失败 check 相对偏差约 1.4e-4～1.86e-4；
 * - 两位小数参考数据单项相对误差 ≤4e-3，连乘/复合悲观上界约 5e-3；
 * - 故 rtol=3e-3（≈实测 15× 余量，仍低于 1% 错解），atol=5e-3（两位小数舍入半径）。
 * 刻意不取 1e-2 量级：ground 会拿去判学生，1% 错底牌足以让整数答案错位。
 *
 * **禁止**用于判学生答案（`verifyLocal` / `work-check` / plane 等）——那些路径
 * 必须继续走 `equivalent()` 默认严格容差；放宽会把「差得不多但确实错」判对。
 */
export const PRECHECK_EQUIV_OPTS: Readonly<Pick<EquivOptions, 'atol' | 'rtol'>> = Object.freeze({
  atol: 5e-3,
  rtol: 3e-3,
});

export interface EquivResult {
  /** 是否判为恒等（在采样意义下）。 */
  equivalent: boolean;
  /** 实际成功比对的有效点数。 */
  checked: number;
  /** 总共尝试的随机点数。 */
  attempted: number;
  /** 参与的自由变量。 */
  vars: string[];
  /** 有效点过少（如分母频繁为 0），判定可信度低。 */
  lowConfidence?: boolean;
  /** 不等价时给出的第一个反例。 */
  counterexample?: { vars: Record<string, number>; a: number; b: number };
  /** 解析/求值失败（两边都算不出任何有效点，或语法非法）。 */
  error?: string;
}

function close(a: number, b: number, atol: number, rtol: number): boolean {
  return Math.abs(a - b) <= atol + rtol * Math.max(Math.abs(a), Math.abs(b));
}

/**
 * 判断两个表达式是否恒等（自由代数步骤检验的核心）。
 * 内部先 normalize，再对自由变量随机代值用 evalExpr 求值比对。确定性、可复现。
 *
 * 用法举例：
 *   equivalent('x^2-4x', '(x-2)^2-4')           → equivalent: true
 *   equivalent('x^2-4x', '(x-2)^2-1')           → equivalent: false, counterexample
 *   equivalent('a x^2 + b x + c', 'a(x+b/(2a))^2 - b^2/(4a) + c') → true（顶点公式配方）
 */
export function equivalent(aRaw: string, bRaw: string, opts: EquivOptions = {}): EquivResult {
  const samples = opts.samples ?? 16;
  const maxAttempts = opts.maxAttempts ?? 200;
  const lo = opts.lo ?? -7;
  const hi = opts.hi ?? 7;
  const atol = opts.atol ?? 1e-9;
  const rtol = opts.rtol ?? 1e-7;
  const seed = opts.seed ?? 0x5eed;
  const minPoints = opts.minPoints ?? 6;

  let a: string, b: string;
  try {
    a = normalize(aRaw);
    b = normalize(bRaw);
  } catch (e) {
    return { equivalent: false, checked: 0, attempted: 0, vars: [], error: `归一化失败: ${(e as Error).message}` };
  }

  const vars = [...new Set([...freeVars(a), ...freeVars(b)])].sort();
  const rng = mulberry32(seed);

  // 先做一次语法/可求值预检（用一组固定、温和的代入值），把「语法错」与「恰好都算不出」区分开。
  const probe: Record<string, number> = {};
  vars.forEach((v, i) => (probe[v] = 2 + i * 0.5));
  try {
    evalExpr(a, probe);
    evalExpr(b, probe);
  } catch (e) {
    return { equivalent: false, checked: 0, attempted: 0, vars, error: `无法求值: ${(e as Error).message}` };
  }

  // 无自由变量：常数表达式，单点即可定论。
  if (vars.length === 0) {
    const va = evalExpr(a, {});
    const vb = evalExpr(b, {});
    const ok = Number.isFinite(va) && Number.isFinite(vb) && close(va, vb, atol, rtol);
    return {
      equivalent: ok,
      checked: 1,
      attempted: 1,
      vars,
      counterexample: ok ? undefined : { vars: {}, a: va, b: vb },
    };
  }

  let checked = 0;
  let attempted = 0;
  for (; attempted < maxAttempts && checked < samples; attempted++) {
    const env: Record<string, number> = {};
    for (const v of vars) env[v] = lo + rng() * (hi - lo);

    let va: number, vb: number;
    try {
      va = evalExpr(a, env);
      vb = evalExpr(b, env);
    } catch {
      continue; // 该点无法求值（如除零），跳过
    }
    if (!Number.isFinite(va) || !Number.isFinite(vb)) continue;

    checked++;
    if (!close(va, vb, atol, rtol)) {
      return {
        equivalent: false,
        checked,
        attempted: attempted + 1,
        vars,
        counterexample: { vars: env, a: va, b: vb },
      };
    }
  }

  const lowConfidence = checked < minPoints;
  return { equivalent: checked > 0, checked, attempted, vars, lowConfidence: lowConfidence || undefined };
}

/** 便捷布尔包装。 */
export function isEquivalent(aRaw: string, bRaw: string, opts?: EquivOptions): boolean {
  return equivalent(aRaw, bRaw, opts).equivalent;
}
