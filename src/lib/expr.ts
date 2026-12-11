// 安全表达式求值器（单一事实源）——画板渲染与校验器反验共用同一份数学。
// 关键：**不使用 eval / new Function**（那会把"产数据不产代码"的安全优势丢掉）。
// 这是一个手写的递归下降解析器，只认算术 + 一小撮白名单函数/常量，对变量取自 vars。
// 支持：数字、变量、+ - * / ^（右结合）、一元正负、括号、函数 sqrt/abs/min/max/hypot/pow/floor/round/sin/cos/tan/exp/ln/lg、常量 pi/e。
// 用途：声明式画板里点坐标 "a*w+b"、目标 "0.5*w*(w+2)" 这类表达式；以及校验器对 goalParams 反算目标是否命中。

type Vars = Record<string, number>;

const FUNCS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  hypot: Math.hypot,
  pow: Math.pow,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  exp: Math.exp,
  ln: Math.log,
  lg: Math.log10,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const s = src;
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if ((c >= '0' && c <= '9') || c === '.') {
      let j = i + 1;
      while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j++;
      const num = Number(s.slice(i, j));
      if (Number.isNaN(num)) throw new Error(`非法数字: ${s.slice(i, j)}`);
      toks.push({ t: 'num', v: num });
      i = j;
      continue;
    }
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_') {
      let j = i + 1;
      while (j < s.length && /[A-Za-z0-9_]/.test(s[j])) j++;
      toks.push({ t: 'id', v: s.slice(i, j) });
      i = j;
      continue;
    }
    if ('+-*/^(),'.includes(c)) { toks.push({ t: 'op', v: c }); i++; continue; }
    throw new Error(`表达式里有非法字符: "${c}"`);
  }
  return toks;
}

/** 解析并对给定变量求值。expr 可以直接是 number（直通）。变量缺失 / 语法错 → 抛错（校验器会捕获并退回）。 */
export function evalExpr(expr: string | number, vars: Vars = {}): number {
  if (typeof expr === 'number') return expr;
  const toks = tokenize(expr);
  let pos = 0;
  const peek = () => toks[pos];
  const eat = (v?: string) => {
    const tk = toks[pos];
    if (!tk) throw new Error('表达式意外结束');
    if (v != null && !(tk.t === 'op' && tk.v === v)) throw new Error(`期望 "${v}"，遇到 "${(tk as any).v}"`);
    pos++;
    return tk;
  };

  // expr := term (('+'|'-') term)*
  function parseExpr(): number {
    let val = parseTerm();
    while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = eat().v;
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }
  // term := unary (('*'|'/') unary)*
  function parseTerm(): number {
    let val = parseUnary();
    while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/')) {
      const op = eat().v;
      const rhs = parseUnary();
      val = op === '*' ? val * rhs : val / rhs;
    }
    return val;
  }
  // unary := ('+'|'-') unary | power   —— 一元正负比 ^ 松（-2^2 = -(2^2) = -4，符合数学约定）
  function parseUnary(): number {
    const tk = peek();
    if (tk && tk.t === 'op' && (tk.v === '+' || tk.v === '-')) {
      const op = eat().v;
      const v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePower();
  }
  // power := primary ('^' unary)?   —— 幂右结合，指数可带一元正负（2^-1=0.5）
  function parsePower(): number {
    const base = parsePrimary();
    if (peek() && peek().t === 'op' && peek().v === '^') {
      eat('^');
      return Math.pow(base, parseUnary());
    }
    return base;
  }
  // primary := num | id ['(' args ')'] | '(' expr ')'
  function parsePrimary(): number {
    const tk = peek();
    if (!tk) throw new Error('表达式意外结束');
    if (tk.t === 'num') { eat(); return tk.v; }
    if (tk.t === 'op' && tk.v === '(') {
      eat('(');
      const v = parseExpr();
      eat(')');
      return v;
    }
    if (tk.t === 'id') {
      eat();
      const name = tk.v;
      // 函数调用
      if (peek() && peek().t === 'op' && peek().v === '(') {
        eat('(');
        const args: number[] = [];
        if (!(peek() && peek().t === 'op' && peek().v === ')')) {
          args.push(parseExpr());
          while (peek() && peek().t === 'op' && peek().v === ',') { eat(','); args.push(parseExpr()); }
        }
        eat(')');
        const fn = FUNCS[name];
        if (!fn) throw new Error(`未知函数: ${name}`);
        return fn(...args);
      }
      // 变量优先于常量（离心率等参数常叫 e，须能遮蔽欧拉常数；常量只在无同名变量时生效）
      if (name in vars) return vars[name];
      if (name in CONSTS) return CONSTS[name];
      throw new Error(`未知变量: ${name}`);
    }
    throw new Error(`无法解析的记号: "${(tk as any).v}"`);
  }

  const result = parseExpr();
  if (pos !== toks.length) throw new Error(`表达式有多余记号（解析到第 ${pos} 个）`);
  return result;
}

/** 安全：表达式是否合法且在给定变量下能算出有限数（校验/兜底用，不抛错） */
export function tryEval(expr: string | number, vars: Vars = {}): number | null {
  try {
    const v = evalExpr(expr, vars);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** 把模板里的 {{表达式}} 用求值结果替换（画板标签用，如 "面积 {{0.5*w*(w+2)}}"）。算不出的片段保留原样。 */
export function interpolate(tpl: string, vars: Vars = {}, digits = 2): string {
  return tpl.replace(/\{\{([^}]+)\}\}/g, (_m, e) => {
    const v = tryEval(e, vars);
    if (v == null) return _m;
    const r = Math.round(v * 10 ** digits) / 10 ** digits;
    return (Object.is(r, -0) ? 0 : r).toString();
  });
}
