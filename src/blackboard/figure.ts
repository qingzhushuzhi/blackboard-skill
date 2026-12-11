// 图形层求值：作图程序 → 坐标。纯函数，确定性。
// 构造点按顺序直接算；题目给的度量与关系写成约束，未知数（var、free 点）用 LM 最小二乘解出。
// 约束只描述静态的图：在默认参数下解一次并缓存，动画参数只带动构造出来的点。
import { evalExpr } from '../lib/expr.ts';
import type { FigureConstraint, FigureObject, FigureProgram, LineRef, Num } from './types.ts';

export interface Vec { x: number; y: number }

export interface FigureGeometry {
  points: Record<string, Vec>;
  lines: Record<string, { p: Vec; d: Vec }>;
  circles: Record<string, { c: Vec; r: number }>;
  ellipses: Record<string, { c: Vec; rx: number; ry: number }>;
  /** 旋转体：底面（下底）椭圆，以及圆锥的顶点或圆柱的高。 */
  solids: Record<string, { c: Vec; rx: number; ry: number; apex?: Vec; h?: number }>;
  axes: Record<string, { x0: number; x1: number; y0: number; y1: number; step?: number }>;
  /** 函数图像：f 已绑定当时的参数与未知数；[x0, x1] 是定义域与坐标轴范围的交。 */
  functions: Record<string, { f: (x: number) => number; x0: number; x1: number }>;
  /** 翻折点此刻折到哪了：fold 的 t 的取值（0 原处，1 落定）。 */
  folds: Record<string, number>;
  /** 算不出来的对象（如两线平行求交、圆与线不相交）。渲染时跳过。 */
  invalid: string[];
}

export type Unknowns = Record<string, number | Vec>;

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const len = (a: Vec) => Math.hypot(a.x, a.y);
const finite = (p: Vec) => Number.isFinite(p.x) && Number.isFinite(p.y);

const POINT_KIND_LIST = ['point', 'midpoint', 'section', 'intersect', 'circle_line', 'foot', 'reflect', 'fold', 'rotate', 'polar', 'on_graph'] as const;
export const POINT_KINDS = new Set<FigureObject['kind']>(POINT_KIND_LIST);
export type PointObject = Extract<FigureObject, { kind: (typeof POINT_KIND_LIST)[number] }>;

export function isPointObject(obj: FigureObject): obj is PointObject {
  return POINT_KINDS.has(obj.kind);
}

export function paramDefaults(program: FigureProgram): Record<string, number> {
  return Object.fromEntries(program.params.map((p) => [p.id, p.value]));
}

/** 按给定的未知数取值求出整张图。不做求解；一般用 evaluateFigure。 */
export function evaluateRaw(program: FigureProgram, params: Record<string, number>, unknowns: Unknowns = {}): FigureGeometry {
  const env: Record<string, number> = { ...paramDefaults(program), ...params };
  const points: Record<string, Vec> = {};
  const lines: Record<string, { p: Vec; d: Vec }> = {};
  const circles: Record<string, { c: Vec; r: number }> = {};
  const ellipses: Record<string, { c: Vec; rx: number; ry: number }> = {};
  const solids: Record<string, { c: Vec; rx: number; ry: number; apex?: Vec; h?: number }> = {};
  const axes: Record<string, { x0: number; x1: number; y0: number; y1: number; step?: number }> = {};
  const functions: Record<string, { f: (x: number) => number; x0: number; x1: number }> = {};
  const folds: Record<string, number> = {};
  const invalid: string[] = [];
  const byId = new Map(program.objects.map((o) => [o.id, o]));
  const num = (v: Num) => (typeof v === 'number' ? v : evalExpr(v, env));

  const lineOf = (ref: LineRef): { p: Vec; d: Vec } | null => {
    if (Array.isArray(ref)) {
      const [a, b] = ref.map((id) => points[id]);
      return a && b ? { p: a, d: sub(b, a) } : null;
    }
    if (lines[ref]) return lines[ref];
    const obj = byId.get(ref);
    if (obj?.kind === 'segment' && points[obj.a] && points[obj.b]) return { p: points[obj.a], d: sub(points[obj.b], points[obj.a]) };
    return null;
  };
  const twoPoints = (ids: [string, string]) => {
    const a = points[ids[0]];
    const b = points[ids[1]];
    return a && b ? [a, b] as const : null;
  };
  const footOn = (p: Vec, a: Vec, d: Vec) => add(a, mul(d, dot(sub(p, a), d) / dot(d, d)));

  for (const obj of program.objects) {
    try {
      const ok = evalObject(obj);
      if (ok === false) invalid.push(obj.id);
      else if (points[obj.id] && !finite(points[obj.id])) {
        delete points[obj.id];
        invalid.push(obj.id);
      }
    } catch {
      invalid.push(obj.id);
    }
  }
  return { points, lines, circles, ellipses, solids, axes, functions, folds, invalid };

  function evalObject(obj: FigureObject): boolean | void {
    switch (obj.kind) {
      case 'scalar':
        env[obj.id] = num(obj.expr);
        return Number.isFinite(env[obj.id]);
      case 'var': {
        const v = unknowns[obj.id];
        env[obj.id] = typeof v === 'number' ? v : obj.near;
        return;
      }
      case 'point': {
        const v = unknowns[obj.id];
        points[obj.id] = obj.free && v && typeof v === 'object' ? v : { x: num(obj.at[0]), y: num(obj.at[1]) };
        return;
      }
      case 'midpoint': {
        const ab = twoPoints(obj.of);
        if (!ab) return false;
        points[obj.id] = mul(add(ab[0], ab[1]), 0.5);
        return;
      }
      case 'section': {
        const ab = twoPoints(obj.of);
        if (!ab) return false;
        points[obj.id] = add(ab[0], mul(sub(ab[1], ab[0]), num(obj.t)));
        return;
      }
      case 'intersect': {
        const l1 = lineOf(obj.of[0]);
        const l2 = lineOf(obj.of[1]);
        if (!l1 || !l2) return false;
        const denom = cross(l1.d, l2.d);
        if (Math.abs(denom) < 1e-12 * len(l1.d) * len(l2.d)) return false;
        points[obj.id] = add(l1.p, mul(l1.d, cross(sub(l2.p, l1.p), l2.d) / denom));
        return;
      }
      case 'circle_line': {
        const circle = circles[obj.circle];
        const line = lineOf(obj.line);
        if (!circle || !line) return false;
        const f = sub(line.p, circle.c);
        const a = dot(line.d, line.d);
        const b = 2 * dot(f, line.d);
        const c = dot(f, f) - circle.r * circle.r;
        const disc = b * b - 4 * a * c;
        if (disc < -1e-12 || a < 1e-18) return false;
        const root = Math.sqrt(Math.max(0, disc));
        const s = obj.pick === 1 ? (-b + root) / (2 * a) : (-b - root) / (2 * a);
        points[obj.id] = add(line.p, mul(line.d, s));
        return;
      }
      case 'foot': {
        const p = points[obj.point];
        const line = lineOf(obj.line);
        if (!p || !line || dot(line.d, line.d) < 1e-18) return false;
        points[obj.id] = footOn(p, line.p, line.d);
        return;
      }
      case 'reflect':
      case 'fold': {
        const p = points[obj.point];
        const ab = twoPoints(obj.axis);
        if (!p || !ab) return false;
        const d = sub(ab[1], ab[0]);
        if (dot(d, d) < 1e-18) return false;
        const foot = footOn(p, ab[0], d);
        // 绕折痕转过 πt 的正投影：t=1 时恰为对称点。
        if (obj.kind === 'fold') folds[obj.id] = num(obj.t);
        const k = obj.kind === 'reflect' ? -1 : Math.cos(Math.PI * folds[obj.id]);
        points[obj.id] = add(foot, mul(sub(p, foot), k));
        return;
      }
      case 'rotate': {
        const p = points[obj.point];
        const c = points[obj.center];
        if (!p || !c) return false;
        const a = (num(obj.deg) * Math.PI) / 180;
        const v = sub(p, c);
        points[obj.id] = add(c, { x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });
        return;
      }
      case 'polar': {
        const c = points[obj.center];
        if (!c) return false;
        const a = (num(obj.deg) * Math.PI) / 180;
        const r = num(obj.r);
        points[obj.id] = add(c, { x: r * Math.cos(a), y: r * Math.sin(a) });
        return;
      }
      case 'perp_bisector': {
        const ab = twoPoints(obj.of);
        if (!ab) return false;
        const d = sub(ab[1], ab[0]);
        lines[obj.id] = { p: mul(add(ab[0], ab[1]), 0.5), d: { x: -d.y, y: d.x } };
        return;
      }
      case 'circle': {
        const c = points[obj.center];
        if (!c) return false;
        const r = obj.r !== undefined ? num(obj.r) : obj.through && points[obj.through] ? len(sub(points[obj.through], c)) : NaN;
        if (!(r > 0) || !Number.isFinite(r)) return false;
        circles[obj.id] = { c, r };
        return;
      }
      case 'ellipse': {
        const c = points[obj.center];
        const rx = num(obj.rx);
        const ry = num(obj.ry);
        if (!c || !(rx > 0) || !(ry > 0)) return false;
        ellipses[obj.id] = { c, rx, ry };
        return;
      }
      case 'cone':
      case 'cylinder': {
        const c = points[obj.center];
        const rx = num(obj.rx);
        const ry = num(obj.ry);
        if (!c || !(rx > 0) || !(ry > 0)) return false;
        if (obj.kind === 'cone') {
          const apex = points[obj.apex];
          if (!apex) return false;
          solids[obj.id] = { c, rx, ry, apex };
        } else {
          const h = num(obj.h);
          if (!(h > 0)) return false;
          solids[obj.id] = { c, rx, ry, h };
        }
        return;
      }
      case 'image':
      case 'solid':
      case 'plane':
        return;
      case 'axes': {
        const [x0, x1] = obj.x.map(num);
        const [y0, y1] = obj.y.map(num);
        if (!(x1 > x0) || !(y1 > y0)) return false;
        axes[obj.id] = { x0, x1, y0, y1, ...(obj.step !== undefined ? { step: num(obj.step) } : {}) };
        return;
      }
      case 'function': {
        const scope = { ...env };
        const f = (x: number) => evalExpr(obj.expr, { ...scope, x });
        const view = Object.values(axes)[0];
        const [d0, d1] = obj.domain ? obj.domain.map(num) : [view?.x0 ?? -10, view?.x1 ?? 10];
        const x0 = view ? Math.max(d0, view.x0) : d0;
        const x1 = view ? Math.min(d1, view.x1) : d1;
        if (!(x1 > x0)) return false;
        // 至少要有能算出来的点，否则多半是表达式写错（乘号漏写、用了不支持的函数）。
        let ok = 0;
        for (let i = 0; i <= 16; i++) {
          try { if (Number.isFinite(f(x0 + ((x1 - x0) * i) / 16))) ok++; } catch { /* 定义域外 */ }
        }
        if (!ok) return false;
        functions[obj.id] = { f, x0, x1 };
        return;
      }
      case 'on_graph': {
        const fn = functions[obj.fn];
        if (!fn) return false;
        const x = num(obj.x);
        points[obj.id] = { x, y: fn.f(x) };
        return;
      }
      case 'segment': {
        if (!points[obj.a] || !points[obj.b]) return false;
        return;
      }
      case 'polygon':
        return obj.pts.every((id) => points[id]) ? undefined : false;
      case 'angle':
        return obj.pts.every((id) => points[id]) ? undefined : false;
    }
  }
}

// ---------------------------------------------------------------------------
// 约束求解

export interface SolveResult {
  unknowns: Unknowns;
  ok: boolean;
  /** 各约束的残差（与 constraints 对齐），满足时接近 0。 */
  residuals: number[];
}

function unknownSlots(program: FigureProgram): { id: string; size: 1 | 2 }[] {
  return program.objects.flatMap((o): { id: string; size: 1 | 2 }[] => {
    if (o.kind === 'var') return [{ id: o.id, size: 1 }];
    if (o.kind === 'point' && o.free) return [{ id: o.id, size: 2 }];
    return [];
  });
}

/** 图的特征尺度：用于把距离类残差变成无量纲。 */
function characteristicLength(geometry: FigureGeometry): number {
  const pts = Object.values(geometry.points).filter(finite);
  if (pts.length < 2) return 1;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return Math.max(1e-6, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)));
}

const unsignedAngle = (a: Vec, v: Vec, b: Vec) => {
  const u = sub(a, v);
  const w = sub(b, v);
  return Math.atan2(Math.abs(cross(u, w)), dot(u, w));
};

export function constraintResiduals(
  program: FigureProgram,
  geometry: FigureGeometry,
  env: Record<string, number> = paramDefaults(program),
): number[] {
  const scale = characteristicLength(geometry);
  const P = geometry.points;
  const num = (v: Num) => (typeof v === 'number' ? v : evalExpr(v, env));
  const BAD = 1;
  return (program.constraints ?? []).map((c: FigureConstraint) => {
    try {
      switch (c.kind) {
        case 'x':
        case 'y': {
          const p = P[c.point];
          return p ? ((c.kind === 'x' ? p.x : p.y) - num(c.value)) / scale : BAD;
        }
        case 'on': {
          const p = P[c.point];
          if (!p) return BAD;
          if (c.fn) {
            const fn = geometry.functions[c.fn];
            return fn ? (p.y - fn.f(p.x)) / scale : BAD;
          }
          if (c.circle) {
            const circle = geometry.circles[c.circle];
            return circle ? (len(sub(p, circle.c)) - circle.r) / scale : BAD;
          }
          if (c.line) {
            const [a, b] = c.line.map((id) => P[id]);
            if (!a || !b) return BAD;
            const d = sub(b, a);
            return cross(d, sub(p, a)) / (len(d) * scale + 1e-12);
          }
          return BAD;
        }
        case 'length': {
          const [a, b] = c.of.map((id) => P[id]);
          const value = num(c.value);
          return a && b && value > 0 ? (len(sub(b, a)) - value) / value : BAD;
        }
        case 'equal': {
          const [a, b] = c.a.map((id) => P[id]);
          const [p, q] = c.b.map((id) => P[id]);
          return a && b && p && q ? (len(sub(b, a)) - len(sub(q, p))) / scale : BAD;
        }
        case 'angle': {
          const [a, v, b] = c.pts.map((id) => P[id]);
          return a && v && b ? unsignedAngle(a, v, b) - (num(c.deg) * Math.PI) / 180 : BAD;
        }
        case 'parallel':
        case 'perp': {
          const [a, b] = c.a.map((id) => P[id]);
          const [p, q] = c.b.map((id) => P[id]);
          if (!a || !b || !p || !q) return BAD;
          const d1 = sub(b, a);
          const d2 = sub(q, p);
          const n = len(d1) * len(d2) + 1e-12;
          return c.kind === 'parallel' ? cross(d1, d2) / n : dot(d1, d2) / n;
        }
      }
    } catch {
      return BAD;
    }
  });
}

function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-300) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      if (f) for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

const SOLVED_TOLERANCE = 1e-6;
const solveCache = new WeakMap<FigureProgram, SolveResult>();

/** 在默认参数下解出未知数。确定性：同一程序总得到同一张图。 */
export function solveFigure(program: FigureProgram): SolveResult {
  const cached = solveCache.get(program);
  if (cached) return cached;
  const slots = unknownSlots(program);
  const defaults = paramDefaults(program);
  const byId = new Map(program.objects.map((o) => [o.id, o]));
  const toUnknowns = (x: number[]): Unknowns => {
    const out: Unknowns = {};
    let i = 0;
    for (const slot of slots) {
      out[slot.id] = slot.size === 1 ? x[i] : { x: x[i], y: x[i + 1] };
      i += slot.size;
    }
    return out;
  };
  const residualsAt = (x: number[]) => {
    const unknowns = toUnknowns(x);
    const geometry = evaluateRaw(program, defaults, unknowns);
    const env = { ...defaults };
    for (const [id, v] of Object.entries(unknowns)) if (typeof v === 'number') env[id] = v;
    return constraintResiduals(program, geometry, env);
  };

  const start = evaluateRaw(program, defaults, {});
  const x: number[] = slots.flatMap((slot) => {
    const obj = byId.get(slot.id)!;
    if (obj.kind === 'var') return [obj.near];
    const p = start.points[obj.id] ?? { x: 0, y: 0 };
    return [p.x, p.y];
  });

  let r = residualsAt(x);
  if (slots.length && r.length) {
    let lambda = 1e-3;
    const cost = (v: number[]) => v.reduce((s, e) => s + e * e, 0);
    for (let iter = 0; iter < 300 && Math.max(...r.map(Math.abs)) > 1e-12; iter++) {
      const n = x.length;
      const J = r.map(() => new Array<number>(n).fill(0));
      for (let j = 0; j < n; j++) {
        const h = 1e-7 * Math.max(1, Math.abs(x[j]));
        const xp = [...x];
        xp[j] += h;
        const rp = residualsAt(xp);
        for (let i = 0; i < r.length; i++) J[i][j] = (rp[i] - r[i]) / h;
      }
      const JtJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((s, row) => s + row[a] * row[b], 0)));
      const Jtr = Array.from({ length: n }, (_, a) => J.reduce((s, row, i) => s + row[a] * r[i], 0));
      let improved = false;
      while (lambda < 1e12) {
        const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v + lambda * (v + 1e-9) : v)));
        const step = solveLinear(A, Jtr.map((v) => -v));
        if (!step) { lambda *= 10; continue; }
        const next = x.map((v, i) => v + step[i]);
        const rn = residualsAt(next);
        if (cost(rn) < cost(r)) {
          x.splice(0, n, ...next);
          r = rn;
          lambda = Math.max(1e-12, lambda / 3);
          improved = true;
          break;
        }
        lambda *= 4;
      }
      if (!improved) break;
    }
  }
  const result: SolveResult = {
    unknowns: toUnknowns(x),
    ok: r.every((v) => Math.abs(v) <= SOLVED_TOLERANCE),
    residuals: r,
  };
  solveCache.set(program, result);
  return result;
}

/** 约束涉及的点（不含圆、函数这类对象）。 */
export function constraintPoints(c: FigureConstraint): string[] {
  switch (c.kind) {
    case 'on': return [c.point, ...(c.line ?? [])];
    case 'x':
    case 'y': return [c.point];
    case 'length': return c.of;
    case 'angle': return c.pts;
    default: return [...c.a, ...c.b];
  }
}

/**
 * 写了等于没写的约束：未知数怎么变它都成立，而它涉及的点确实在动。
 * 典型是把 E 定义成 D 的翻折像，再写 GD=GE——翻折本来就保证它，题目里「E 落在 AB 上」反而漏了。
 */
export function idleConstraints(program: FigureProgram): number[] {
  const constraints = program.constraints ?? [];
  const slots = unknownSlots(program);
  if (!constraints.length || !slots.length) return [];
  const defaults = paramDefaults(program);
  const base = solveFigure(program).unknowns;
  const baseGeometry = evaluateRaw(program, defaults, base);
  const scale = characteristicLength(baseGeometry);
  const pointsOf = constraintPoints;
  const perturbed = [0.13, -0.21, 0.29].map((k, n) => {
    const out: Unknowns = {};
    slots.forEach((slot, i) => {
      const v = base[slot.id];
      const shift = k * (i % 2 === n % 2 ? 1 : -0.7);
      out[slot.id] = typeof v === 'number' ? v + shift * Math.max(0.2, Math.abs(v)) : { x: (v as Vec).x + shift * scale * 0.2, y: (v as Vec).y - shift * scale * 0.15 };
    });
    return out;
  });
  const geometries = perturbed.map((u) => evaluateRaw(program, defaults, u));
  const envOf = (u: Unknowns) => {
    const env = { ...defaults };
    for (const [id, v] of Object.entries(u)) if (typeof v === 'number') env[id] = v;
    return env;
  };
  const residualSets = geometries.map((g, n) => constraintResiduals(program, g, envOf(perturbed[n])));
  const idle: number[] = [];
  constraints.forEach((c, i) => {
    const moved = geometries.some((g) => pointsOf(c).some((id) => {
      const a = g.points[id];
      const b = baseGeometry.points[id];
      return a && b && Math.hypot(a.x - b.x, a.y - b.y) > 1e-6 * scale;
    }));
    if (moved && residualSets.every((r) => Math.abs(r[i]) < 1e-9)) idle.push(i);
  });
  return idle;
}

/** 约束残差对未知数的雅可比（在解处数值求）；行对应 constraints，列对应未知数分量。 */
export function constraintJacobian(program: FigureProgram): { J: number[][]; names: string[] } {
  const slots = unknownSlots(program);
  const names = slots.flatMap((slot) => (slot.size === 1 ? [slot.id] : [`${slot.id}.x`, `${slot.id}.y`]));
  const n = names.length;
  const defaults = paramDefaults(program);
  const base = solveFigure(program).unknowns;
  const flat = slots.flatMap((slot) => {
    const v = base[slot.id];
    return typeof v === 'number' ? [v] : [(v as Vec).x, (v as Vec).y];
  });
  const toUnknowns = (x: number[]): Unknowns => {
    const out: Unknowns = {};
    let i = 0;
    for (const slot of slots) {
      out[slot.id] = slot.size === 1 ? x[i] : { x: x[i], y: x[i + 1] };
      i += slot.size;
    }
    return out;
  };
  const residualsAt = (x: number[]) => {
    const u = toUnknowns(x);
    const env = { ...defaults };
    for (const [id, v] of Object.entries(u)) if (typeof v === 'number') env[id] = v;
    return constraintResiduals(program, evaluateRaw(program, defaults, u), env);
  };
  const r0 = residualsAt(flat);
  const J = r0.map(() => new Array<number>(n).fill(0));
  for (let j = 0; j < n; j++) {
    const h = 1e-6 * Math.max(1, Math.abs(flat[j]));
    const xp = [...flat];
    xp[j] += h;
    const rp = residualsAt(xp);
    for (let i = 0; i < r0.length; i++) J[i][j] = (rp[i] - r0[i]) / h;
  }
  return { J, names };
}

/** 还剩几个自由度没被约束定下来：未知数个数 − 约束雅可比的秩。 */
export function freeDegrees(program: FigureProgram): number {
  const { J, names } = constraintJacobian(program);
  const n = names.length;
  if (!n) return 0;
  if (!J.length) return n;
  const m = J.map((row) => [...row]);
  const maxAbs = Math.max(1e-12, ...m.flat().map(Math.abs));
  let rank = 0;
  for (let col = 0; col < n && rank < m.length; col++) {
    let pivot = rank;
    for (let r = rank + 1; r < m.length; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-6 * maxAbs) continue;
    [m[rank], m[pivot]] = [m[pivot], m[rank]];
    for (let r = rank + 1; r < m.length; r++) {
      const f = m[r][col] / m[rank][col];
      for (let c = col; c < n; c++) m[r][c] -= f * m[rank][c];
    }
    rank++;
  }
  return n - rank;
}

// ---------------------------------------------------------------------------
// 翻折动画的画法
//
// 正投影下，翻折块转到一半时侧立在折痕上，压成一条贴着折痕所在直线的细条；折痕两端的角不是直角时，
// 细条会伸出折痕端点（矩形折叠求角：C 的垂足在 H 外侧），翻折像连同标签挂在细条尖上，看上去像多连了一条
// QG、整块绕 QG 转。几何是对的，画法上做两件事：翻折块侧立时淡下去，折痕就是唯一清楚的那条线；
// 翻折像的标签默认落定后才显示（t=0 时它和原来的点重合，标签也会叠在一起）。

/** 翻折像的标签从折到这里起显示（模型写了 labelWhen 就按它的）。 */
export const FOLD_LABEL_FROM = 0.9;

/** 翻折像此刻该不该标名字。不是翻折点时总是 true。 */
export function foldLabelShown(geometry: FigureGeometry, id: string): boolean {
  const k = geometry.folds[id];
  return k === undefined || k >= FOLD_LABEL_FROM;
}

/**
 * 一组点里翻折块的透明度系数：平躺（t=0 或 1）为 1，侧立（t=½）时最淡。
 * 只看其中的翻折点；没有翻折点（折痕、原位置的虚线框）不受影响。
 */
export function flapOpacity(geometry: FigureGeometry, ids: string[]): number {
  let facing = 1;
  for (const id of ids) {
    const k = geometry.folds[id];
    if (k !== undefined) facing = Math.min(facing, Math.abs(Math.cos(Math.PI * k)));
  }
  return 0.15 + 0.85 * Math.min(1, facing / 0.5);
}

/** 渲染用：解出未知数后，按给定参数求整张图。 */
export function evaluateFigure(program: FigureProgram, params: Record<string, number>): FigureGeometry {
  return evaluateRaw(program, params, solveFigure(program).unknowns);
}

// ---------------------------------------------------------------------------
// 取景

export interface Bounds { minX: number; maxX: number; minY: number; maxY: number }

/** 图框按参数的取值范围一起算，动画过程中图不会被裁掉、也不会忽大忽小。有坐标轴时，坐标轴的范围就是图框。 */
export function figureBounds(program: FigureProgram): Bounds {
  const axesView = Object.values(evaluateFigure(program, paramDefaults(program)).axes);
  if (axesView.length) {
    return {
      minX: Math.min(...axesView.map((a) => a.x0)),
      maxX: Math.max(...axesView.map((a) => a.x1)),
      minY: Math.min(...axesView.map((a) => a.y0)),
      maxY: Math.max(...axesView.map((a) => a.y1)),
    };
  }
  const photo = program.objects.find((o) => o.kind === 'image');
  if (photo?.kind === 'image') return { minX: 0, maxX: photo.w, minY: 0, maxY: photo.h };
  // 3D 画板：4:3 的框，画面自己 fit。
  if (program.objects.some((o) => o.kind === 'solid')) return { minX: 0, maxX: 4, minY: 0, maxY: 3 };
  // 解析几何画板：按场景的视窗（等比）。
  const plane = program.objects.find((o) => o.kind === 'plane');
  if (plane?.kind === 'plane') {
    const [x0, x1] = plane.scene.view.xRange;
    const [y0, y1] = plane.scene.view.yRange;
    return { minX: x0, maxX: x1, minY: y0, maxY: y1 };
  }
  const samples: Record<string, number>[] = [paramDefaults(program)];
  for (const p of program.params) {
    samples.push({ ...paramDefaults(program), [p.id]: p.min });
    samples.push({ ...paramDefaults(program), [p.id]: p.max });
  }
  // 只用于构造的隐藏点也算进来：多边形的顶点常常就是它们。
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  const take = (p: Vec) => {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  };
  for (const params of samples) {
    const geometry = evaluateFigure(program, params);
    for (const p of Object.values(geometry.points)) if (finite(p)) take(p);
    for (const circle of Object.values(geometry.circles)) {
      take({ x: circle.c.x - circle.r, y: circle.c.y - circle.r });
      take({ x: circle.c.x + circle.r, y: circle.c.y + circle.r });
    }
    for (const e of [...Object.values(geometry.ellipses), ...Object.values(geometry.solids)]) {
      take({ x: e.c.x - e.rx, y: e.c.y - e.ry });
      take({ x: e.c.x + e.rx, y: e.c.y + e.ry });
    }
    for (const solid of Object.values(geometry.solids)) {
      if (solid.apex) take(solid.apex);
      if (solid.h) take({ x: solid.c.x, y: solid.c.y + solid.h + solid.ry });
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 1, minY: 0, maxY: 1 };
  return { minX, maxX, minY, maxY };
}

export interface FigureTransform {
  scale: number;
  /** 世界坐标 → 图框内像素（y 轴向下）。 */
  toBox(p: Vec): Vec;
}

/** 留出标签的位置：四周各留 pad 像素。 */
export const FIGURE_PAD = 46;

export function figureAspect(program: FigureProgram): number {
  const b = figureBounds(program);
  const w = Math.max(1e-6, b.maxX - b.minX);
  const h = Math.max(1e-6, b.maxY - b.minY);
  return Math.min(4, Math.max(0.25, w / h));
}

export function figureTransform(bounds: Bounds, boxW: number, boxH: number): FigureTransform {
  const w = Math.max(1e-6, bounds.maxX - bounds.minX);
  const h = Math.max(1e-6, bounds.maxY - bounds.minY);
  const scale = Math.min((boxW - 2 * FIGURE_PAD) / w, (boxH - 2 * FIGURE_PAD) / h);
  const offX = (boxW - w * scale) / 2;
  const offY = (boxH - h * scale) / 2;
  return {
    scale,
    toBox: (p) => ({ x: offX + (p.x - bounds.minX) * scale, y: offY + (bounds.maxY - p.y) * scale }),
  };
}

export function pointIdsOf(obj: FigureObject): string[] {
  switch (obj.kind) {
    case 'segment': return [obj.a, obj.b];
    case 'polygon': return obj.pts;
    case 'angle': return obj.pts;
    case 'circle': return [obj.center];
    case 'ellipse': return [obj.center];
    case 'cone': return [obj.apex, obj.center];
    case 'cylinder': return [obj.center];
    default:
      return POINT_KINDS.has(obj.kind) ? [obj.id] : [];
  }
}

/** 图形元素在图框内的外接矩形（批注、指点用）。 */
export function elementBox(
  program: FigureProgram,
  geometry: FigureGeometry,
  transform: FigureTransform,
  elementId: string,
): { x: number; y: number; w: number; h: number } | null {
  const obj = program.objects.find((o) => o.id === elementId);
  if (!obj) return null;
  if (obj.kind === 'cone' || obj.kind === 'cylinder') {
    const solid = geometry.solids[obj.id];
    if (!solid) return null;
    const top = solid.apex ? solid.apex.y : solid.c.y + (solid.h ?? 0) + solid.ry;
    const a = transform.toBox({ x: solid.c.x - solid.rx, y: Math.max(top, solid.c.y + solid.ry) });
    const b = transform.toBox({ x: solid.c.x + solid.rx, y: solid.c.y - solid.ry });
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }
  if (obj.kind === 'axes' || obj.kind === 'function') {
    const view = Object.values(geometry.axes)[0];
    const fn = obj.kind === 'function' ? geometry.functions[obj.id] : undefined;
    if (!view) return null;
    if (!fn) {
      const a = transform.toBox({ x: view.x0, y: view.y1 });
      const b = transform.toBox({ x: view.x1, y: view.y0 });
      return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
    }
    const ys: number[] = [];
    for (let i = 0; i <= 40; i++) {
      try {
        const y = fn.f(fn.x0 + ((fn.x1 - fn.x0) * i) / 40);
        if (Number.isFinite(y)) ys.push(Math.min(view.y1, Math.max(view.y0, y)));
      } catch { /* 定义域外 */ }
    }
    if (!ys.length) return null;
    const a = transform.toBox({ x: fn.x0, y: Math.max(...ys) });
    const b = transform.toBox({ x: fn.x1, y: Math.min(...ys) });
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }
  if (obj.kind === 'image') {
    const a = transform.toBox({ x: 0, y: obj.h });
    const b = transform.toBox({ x: obj.w, y: 0 });
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }
  if (obj.kind === 'circle' || obj.kind === 'ellipse') {
    const shape = obj.kind === 'circle'
      ? (geometry.circles[obj.id] && { c: geometry.circles[obj.id].c, rx: geometry.circles[obj.id].r, ry: geometry.circles[obj.id].r })
      : geometry.ellipses[obj.id];
    if (!shape) return null;
    const c = transform.toBox(shape.c);
    return { x: c.x - shape.rx * transform.scale, y: c.y - shape.ry * transform.scale, w: 2 * shape.rx * transform.scale, h: 2 * shape.ry * transform.scale };
  }
  const pts = pointIdsOf(obj).map((id) => geometry.points[id]).filter(Boolean).map(transform.toBox);
  if (!pts.length) return null;
  if (obj.kind === 'angle') {
    const v = pts[1] ?? pts[0];
    return { x: v.x - 34, y: v.y - 34, w: 68, h: 68 };
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const pad = pts.length === 1 ? 14 : 4;
  return {
    x: Math.min(...xs) - pad,
    y: Math.min(...ys) - pad,
    w: Math.max(...xs) - Math.min(...xs) + 2 * pad,
    h: Math.max(...ys) - Math.min(...ys) + 2 * pad,
  };
}
