// 作图程序校验。每条问题都写成能直接回喂给模型的话；没有问题才上黑板，三次不过贴原图。
import { constraintJacobian, constraintPoints, evaluateFigure, figureBounds, freeDegrees, idleConstraints, isPointObject, paramDefaults, solveFigure, type FigureGeometry } from './figure.ts';
import type { FigureObject, FigureProgram, LineRef } from './types.ts';

const KINDS = new Set<FigureObject['kind']>([
  'scalar', 'var', 'point', 'midpoint', 'section', 'intersect', 'circle_line', 'foot', 'reflect', 'fold', 'rotate', 'polar',
  'perp_bisector', 'segment', 'polygon', 'circle', 'ellipse', 'cone', 'cylinder', 'angle', 'axes', 'function', 'on_graph',
]);

const ID = /^[A-Za-z][A-Za-z0-9_']*$/;

function refsOf(obj: FigureObject): { points: string[]; lines: LineRef[]; circles: string[]; functions: string[] } {
  const points: string[] = [];
  const lines: LineRef[] = [];
  const circles: string[] = [];
  const functions: string[] = [];
  switch (obj.kind) {
    case 'midpoint': case 'section': case 'perp_bisector': points.push(...obj.of); break;
    case 'intersect': lines.push(...obj.of); break;
    case 'circle_line': circles.push(obj.circle); lines.push(obj.line); break;
    case 'foot': points.push(obj.point); lines.push(obj.line); break;
    case 'reflect': case 'fold': points.push(obj.point, ...obj.axis); break;
    case 'rotate': points.push(obj.point, obj.center); break;
    case 'polar': points.push(obj.center); break;
    case 'segment': points.push(obj.a, obj.b); break;
    case 'polygon': points.push(...obj.pts); break;
    case 'circle': points.push(obj.center, ...(obj.through ? [obj.through] : [])); break;
    case 'ellipse': points.push(obj.center); break;
    case 'cone': points.push(obj.apex, obj.center); break;
    case 'cylinder': points.push(obj.center); break;
    case 'on_graph': functions.push(obj.fn); break;
    case 'angle': points.push(...obj.pts); break;
    default: break;
  }
  return { points, lines, circles, functions };
}

/** 题面里出现过的数（判断长度约束是不是编出来的）。 */
function numbersIn(text: string): number[] {
  return [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

/**
 * @param text 题面与图注：约束解不出来时，用来指出哪些长度是题目没给、多半是编出来的。
 */
const EXPR_BUILTINS = new Set(['sqrt', 'abs', 'min', 'max', 'hypot', 'pow', 'floor', 'ceil', 'round', 'sin', 'cos', 'tan', 'exp', 'ln', 'lg', 'pi', 'e']);

/** 对象里写成表达式的数（坐标、比例、角度、半径、函数式……）。 */
function exprsOf(obj: FigureObject): { expr: string; allowX?: boolean }[] {
  const all: unknown[] = (() => {
    switch (obj.kind) {
      case 'scalar': return [obj.expr];
      case 'point': return obj.at;
      case 'section': case 'fold': return [obj.t];
      case 'rotate': return [obj.deg];
      case 'polar': return [obj.r, obj.deg];
      case 'circle': return [obj.r];
      case 'ellipse': case 'cone': return [obj.rx, obj.ry];
      case 'cylinder': return [obj.rx, obj.ry, obj.h];
      case 'axes': return [...obj.x, ...obj.y, obj.step];
      case 'on_graph': return [obj.x];
      case 'function': return [...(obj.domain ?? [])];
      default: return [];
    }
  })();
  const out: { expr: string; allowX?: boolean }[] = all.filter((v): v is string => typeof v === 'string').map((expr) => ({ expr }));
  if (obj.kind === 'function') out.push({ expr: obj.expr, allowX: true });
  return out;
}

export function figureIssues(program: FigureProgram, text = ''): string[] {
  const issues: string[] = [];
  const seen = new Map<string, FigureObject>();
  const paramIds = new Set(program.params.map((p) => p.id));

  for (const param of program.params) {
    if (!(param.min <= param.value && param.value <= param.max)) issues.push(`参数 ${param.id} 的取值 ${param.value} 不在 [${param.min}, ${param.max}] 内`);
  }

  for (const obj of program.objects) {
    if (!KINDS.has(obj.kind)) { issues.push(`${obj.id}：不认识的 kind「${String(obj.kind)}」`); continue; }
    if (!ID.test(obj.id)) issues.push(`id「${obj.id}」只能用字母、数字、下划线和 '`);
    if (seen.has(obj.id) || paramIds.has(obj.id)) issues.push(`id ${obj.id} 重复`);
    const { points, lines, circles, functions } = refsOf(obj);
    const isLineLike = (id: string) => {
      const o = seen.get(id);
      return o?.kind === 'segment' || o?.kind === 'perp_bisector';
    };
    for (const id of points) {
      const o = seen.get(id);
      if (!o) issues.push(`${obj.id} 用到了 ${id}，但 ${id} 没有在它前面定义`);
      else if (!isPointObject(o)) issues.push(`${obj.id} 把 ${id} 当点用，但 ${id} 是 ${o.kind}`);
    }
    for (const ref of lines) {
      if (Array.isArray(ref)) {
        for (const id of ref) if (!seen.get(id) || !isPointObject(seen.get(id)!)) issues.push(`${obj.id} 用到的直线端点 ${id} 没有在它前面定义成点`);
      } else if (!isLineLike(ref)) {
        issues.push(`${obj.id} 用到的直线 ${ref} 必须是前面定义的 segment 或 perp_bisector，或写成两点 ["A","B"]`);
      }
    }
    for (const id of circles) if (seen.get(id)?.kind !== 'circle') issues.push(`${obj.id} 用到的圆 ${id} 没有在它前面定义`);
    for (const id of functions) if (seen.get(id)?.kind !== 'function') issues.push(`${obj.id} 用到的函数 ${id} 没有在它前面定义`);
    for (const { expr, allowX } of exprsOf(obj)) {
      for (const name of new Set(expr.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])) {
        if (EXPR_BUILTINS.has(name) || paramIds.has(name) || (allowX && name === 'x')) continue;
        const def = seen.get(name);
        if (def?.kind === 'scalar' || def?.kind === 'var') continue;
        issues.push(def || program.objects.some((o) => o.id === name)
          ? `${obj.id} 的表达式用到了 ${name}，但 ${name} 要在 ${obj.id} 前面定义（var、scalar 写在用到它们的对象前面）`
          : `${obj.id} 的表达式「${expr}」里的 ${name} 没有定义（只能用参数、前面的 scalar / var${allowX ? '、x' : ''}，以及 sqrt abs exp ln lg sin cos tan pi）`);
      }
    }
    if (obj.kind === 'function' && !program.objects.some((o) => o.kind === 'axes' && program.objects.indexOf(o) < program.objects.indexOf(obj))) {
      issues.push(`函数 ${obj.id} 前面要先定义坐标轴 axes`);
    }
    seen.set(obj.id, obj);
  }

  for (const c of program.constraints ?? []) {
    for (const id of constraintPoints(c)) if (!seen.get(id) || !isPointObject(seen.get(id)!)) issues.push(`约束 ${c.kind} 用到的点 ${id} 没有定义`);
    if (c.kind === 'on' && c.circle && seen.get(c.circle)?.kind !== 'circle') issues.push(`约束 on 用到的圆 ${c.circle} 没有定义`);
    if (c.kind === 'on' && c.fn && seen.get(c.fn)?.kind !== 'function') issues.push(`约束 on 用到的函数 ${c.fn} 没有定义`);
    if (c.kind === 'on' && !c.circle && !c.line && !c.fn) issues.push(`约束 on 要给 line、circle 或 fn`);
  }
  const unknowns = program.objects.filter((o) => o.kind === 'var' || (o.kind === 'point' && o.free)).length;
  if (unknowns && !(program.constraints ?? []).length) issues.push('有未知数（var 或 free 点）却没有约束，它们会停在初值上。动点、可以拖动的量要写进 params 当参数，不要用 var；var 只用于由约束解出来的量');

  for (const id of program.initial) if (!seen.has(id)) issues.push(`initial 里的 ${id} 没有定义`);
  if (issues.length) return issues; // 结构错了，后面的几何检查没有意义

  const solved = solveFigure(program);
  const failed = (program.constraints ?? []).filter((_, i) => Math.abs(solved.residuals[i]) > 1e-6);
  if (failed.length) {
    const given = numbersIn(text);
    const invented = (program.constraints ?? []).flatMap((c) => {
      if (c.kind !== 'length') return [];
      const value = typeof c.value === 'number' ? c.value : Number(c.value);
      return Number.isFinite(value) && given.some((n) => Math.abs(n - value) < 1e-9) ? [] : [`${c.of.join('')}=${String(c.value)}`];
    });
    issues.push(unknowns === 0
      ? `约束解不出来：现在所有点都是固定坐标，没有未知数，求解器没有东西可以调。`
        + '保留这些约束，把与它们相关的点改成 var（如圆上点的方位角）或 free 点，让求解器去满足'
      : `约束解不出来：未知数 ${unknowns} 个，约束 ${(program.constraints ?? []).length} 条，其中 ${failed.length} 条无法同时满足。`
        + '通常是条件互相矛盾：编了题目没给的长度，或者同一个关系写了两遍。');
    if (invented.length) {
      issues.push(`这些长度题目里没有给：${invented.join('、')}。删掉它们；要表达「相等」用 {"kind":"equal"}，不要自己定数值`);
    }
    // 未知数怎么调都改变不了的约束：选错了未知数（如圆周角，动 C 改变不了 ∠ACB）。
    const { J, names } = unknowns ? constraintJacobian(program) : { J: [], names: [] };
    (program.constraints ?? []).forEach((c, i) => {
      if (!failed.includes(c)) return;
      const insensitive = names.length > 0 && J[i].every((v) => Math.abs(v) < 1e-7);
      issues.push(insensitive
        ? `没满足的约束：${JSON.stringify(c)}。调现在的未知数（${[...new Set(names.map((n) => n.split('.')[0]))].join('、')}）根本改变不了它，`
          + '求解器没法用它们满足这个条件；把真正决定这个量的点（或它的位置参数）改成未知数，其余点给定位置'
        : `没满足的约束：${JSON.stringify(c)}`);
    });
  }
  // 形同虚设的约束只有在图还没定死时才是错：多半是漏了题目里的某个位置条件。只是重复的约束无害。
  const idle = idleConstraints(program);
  const loose = idle.length ? freeDegrees(program) : 0;
  for (const i of loose > 0 ? idle : []) {
    issues.push(
      `约束 ${JSON.stringify(program.constraints![i])} 不管未知数怎么变都成立，等于没写（相关的点本来就是这样构造出来的）。`
      + '题目对这些点还有别的位置要求吗？比如「落在某条边上」要写成 section 或 on 约束',
    );
  }

  const atDefault = evaluateFigure(program, paramDefaults(program));
  for (const id of atDefault.invalid) issues.push(`${id} 算不出来（如两线平行求交、圆与线不相交、表达式里有未定义的名字；函数表达式的乘号要写 *，乘方用 ^）`);
  for (const p of program.params) {
    for (const v of [p.min, p.max]) {
      const g = evaluateFigure(program, { ...paramDefaults(program), [p.id]: v });
      const broken = g.invalid.filter((id) => !atDefault.invalid.includes(id));
      if (broken.length) issues.push(`参数 ${p.id} 取 ${v} 时 ${broken.join('、')} 算不出来`);
    }
  }

  for (const id of program.required ?? []) {
    const obj = seen.get(id);
    if (!obj) { issues.push(`题目点名的 ${id} 没有画`); continue; }
    if (atDefault.invalid.includes(id)) continue;
    if (isPointObject(obj) && obj.hidden) issues.push(`题目点名的 ${id} 不能 hidden`);
    if (!program.initial.includes(id)) issues.push(`题目点名的 ${id} 要放进 initial，开场就画出来`);
  }

  issues.push(...geometryIssues(program, atDefault));
  return issues;
}

function geometryIssues(program: FigureProgram, g: FigureGeometry): string[] {
  const issues: string[] = [];
  const b = figureBounds(program);
  const diag = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) || 1;
  const ratio = (b.maxX - b.minX) / Math.max(1e-9, b.maxY - b.minY);
  if (ratio > 5 || ratio < 0.2) issues.push(`图太扁（宽高比 ${ratio.toFixed(2)}），检查坐标的量级是否一致`);

  const labeled = program.objects.filter((o) => isPointObject(o) && !o.hidden && o.label && g.points[o.id]);
  // polar 的方位角是度；初值写成弧度时几个点会挤在 0° 附近。
  const radianLike = (obj: FigureObject) => {
    if (obj.kind !== 'polar' || typeof obj.deg !== 'string') return false;
    const v = program.objects.find((o) => o.id === obj.deg);
    return v?.kind === 'var' && Math.abs(v.near) <= 2 * Math.PI;
  };
  let unitHint = false;
  for (let i = 0; i < labeled.length; i++) {
    for (let j = i + 1; j < labeled.length; j++) {
      const p = g.points[labeled[i].id];
      const q = g.points[labeled[j].id];
      if (Math.hypot(p.x - q.x, p.y - q.y) < diag * 0.035) {
        issues.push(`${labeled[i].id} 和 ${labeled[j].id} 几乎重合，标签会叠在一起；题目里本来就重合的点只标一个，另一个 hidden`);
        if (!unitHint && (radianLike(labeled[i]) || radianLike(labeled[j]))) {
          unitHint = true;
          issues.push('polar 的方位角单位是度（0–360），不是弧度；你给的方位角初值看起来像弧度，按图注的位置改成度数');
        }
      }
    }
  }
  for (const obj of program.objects) {
    if (obj.kind === 'segment') {
      const p = g.points[obj.a];
      const q = g.points[obj.b];
      if (p && q && Math.hypot(p.x - q.x, p.y - q.y) < diag * 0.01) issues.push(`线段 ${obj.id} 长度几乎为 0`);
    }
    if (obj.kind === 'polygon') {
      const pts = obj.pts.map((id) => g.points[id]).filter(Boolean);
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % pts.length];
        area += p.x * q.y - q.x * p.y;
      }
      if (Math.abs(area) / 2 < diag * diag * 0.002) issues.push(`多边形 ${obj.id} 面积几乎为 0（顶点共线或重合）`);
    }
  }
  return issues;
}

/** 题面与图注里写明的角度（∠ABC=35°、\angle AGE=32^\circ）。只认三个大写字母点名的角。 */
export function givenAngles(text: string): { pts: [string, string, string]; deg: number }[] {
  const out: { pts: [string, string, string]; deg: number }[] = [];
  const re = /(?:\\angle\s*|∠\s*)([A-Z])\s*([A-Z])\s*([A-Z])\s*=\s*(\d+(?:\.\d+)?)\s*(?:\^\s*\{?\s*\\circ\s*\}?|°|度)/g;
  for (const m of text.matchAll(re)) {
    const pts: [string, string, string] = [m[1], m[2], m[3]];
    if (!out.some((a) => a.pts.join('') === pts.join(''))) out.push({ pts, deg: Number(m[4]) });
  }
  return out;
}

/** 题目给了角度，图上就得真是这个角度；对不上的写成可以照着改的话。 */
export function givenAngleIssues(program: FigureProgram, text: string): string[] {
  const g = evaluateFigure(program, paramDefaults(program));
  const byName = new Map<string, string>();
  for (const obj of program.objects) {
    if (!isPointObject(obj)) continue;
    byName.set(obj.id, obj.id);
    if (obj.label) byName.set(obj.label, obj.id);
  }
  const issues: string[] = [];
  for (const { pts, deg } of givenAngles(text)) {
    const ids = pts.map((name) => byName.get(name));
    if (ids.some((id) => !id)) continue; // 点没画出来由 required 去管
    const [a, v, b] = ids.map((id) => g.points[id!]);
    if (!a || !v || !b) continue;
    const u = { x: a.x - v.x, y: a.y - v.y };
    const w = { x: b.x - v.x, y: b.y - v.y };
    const got = (Math.atan2(Math.abs(u.x * w.y - u.y * w.x), u.x * w.x + u.y * w.y) * 180) / Math.PI;
    if (Math.abs(got - deg) > 0.5) {
      issues.push(`题目给出 ∠${pts.join('')}=${deg}°，图上量出来是 ${got.toFixed(1)}°。把这个角写进 constraints（{"kind":"angle","pts":["${ids.join('","')}"],"deg":${deg}}），相关的点改成 var 或 free 点让求解器去算`);
    }
  }
  return issues;
}

/** 题面统一成便于匹配的写法：去掉 $，把 \triangle \odot \angle 换成符号。 */
function plainMath(text: string): string {
  return text
    .replace(/\\triangle\s*/g, '△')
    .replace(/\\odot\s*/g, '⊙')
    .replace(/\\angle\s*/g, '∠')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[${}]/g, '');
}

const SHAPE_WORDS = '正方形|矩形|长方形|平行四边形|菱形|梯形|四边形|五边形|六边形|三角形|△';

/** 题目点名的多边形（顶点按顺序）、圆心、线段。 */
export function namedFigures(text: string): { polygons: string[][]; circles: string[]; segments: [string, string][] } {
  const plain = plainMath(text);
  const polygons: string[][] = [];
  for (const m of plain.matchAll(new RegExp(`(?:${SHAPE_WORDS})\\s*([A-Z](?:\\s*[A-Z]){2,5})(?![A-Z])`, 'g'))) {
    const pts = m[1].replace(/\s+/g, '').split('');
    if (!polygons.some((p) => p.join('') === pts.join(''))) polygons.push(pts);
  }
  const circles: string[] = [];
  for (const m of plain.matchAll(/(?:⊙|圆)\s*([A-Z])(?![A-Z])/g)) if (!circles.includes(m[1])) circles.push(m[1]);
  const segments: [string, string][] = [];
  // 两个大写字母连写、前后都不是字母、也不在 ∠ △ ⊙ 平面 后面：通常是线段（NP、AF、GH）。
  for (const m of plain.matchAll(/(?<![A-Za-z∠△⊙面])([A-Z])\s?([A-Z])(?![A-Za-z])/g)) {
    const pair: [string, string] = [m[1], m[2]];
    if (pair[0] === pair[1]) continue;
    if (!segments.some(([a, b]) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]))) segments.push(pair);
  }
  return { polygons, circles, segments };
}

/** 开场就画出来的边：线段、多边形的边。 */
function drawnEdges(program: FigureProgram): [string, string][] {
  const shown = new Set(program.initial);
  const edges: [string, string][] = [];
  for (const obj of program.objects) {
    if (!shown.has(obj.id)) continue;
    if (obj.kind === 'segment') edges.push([obj.a, obj.b]);
    if (obj.kind === 'polygon') obj.pts.forEach((p, i) => edges.push([p, obj.pts[(i + 1) % obj.pts.length]]));
  }
  return edges;
}

/**
 * 题目点名的图形与线段要画出来（正方形 ABCD 的四条边、⊙O、要求的 NP）。
 * 一条线段可以由几段共线的线拼成（A–E、E–B 合起来就是 AB）。
 */
export function namedFigureIssues(program: FigureProgram, text: string): string[] {
  const { polygons, circles, segments } = namedFigures(text);
  const g = evaluateFigure(program, paramDefaults(program));
  const byName = new Map<string, string>();
  for (const obj of program.objects) {
    if (!isPointObject(obj)) continue;
    if (!byName.has(obj.id)) byName.set(obj.id, obj.id);
    if (obj.label) byName.set(obj.label, obj.id);
  }
  const edges = drawnEdges(program);
  const b = figureBounds(program);
  const tol = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) * 1e-4;
  const connected = (x: string, y: string): boolean => {
    const P = g.points[x];
    const Q = g.points[y];
    if (!P || !Q) return true; // 点本身缺失由 required 报
    const len2 = (Q.x - P.x) ** 2 + (Q.y - P.y) ** 2;
    const onXY = (id: string) => {
      const R = g.points[id];
      if (!R) return false;
      const t = ((R.x - P.x) * (Q.x - P.x) + (R.y - P.y) * (Q.y - P.y)) / (len2 || 1);
      const cross = (Q.x - P.x) * (R.y - P.y) - (Q.y - P.y) * (R.x - P.x);
      return t >= -1e-9 && t <= 1 + 1e-9 && Math.abs(cross) / Math.sqrt(len2 || 1) < tol;
    };
    const seen = new Set([x]);
    const queue = [x];
    while (queue.length) {
      const cur = queue.shift()!;
      if (cur === y) return true;
      for (const [a, c] of edges) {
        const next = a === cur ? c : c === cur ? a : null;
        if (next && !seen.has(next) && onXY(next)) { seen.add(next); queue.push(next); }
      }
    }
    return false;
  };
  const issues: string[] = [];
  for (const pts of polygons) {
    const ids = pts.map((name) => byName.get(name));
    if (ids.some((id) => !id)) continue;
    const edgesMissing = pts.flatMap((p, i) => {
      const q = pts[(i + 1) % pts.length];
      return connected(ids[i]!, ids[(i + 1) % ids.length]!) ? [] : [`${p}${q}`];
    });
    if (edgesMissing.length) issues.push(`题目说的图形 ${pts.join('')} 没有画全：缺 ${edgesMissing.join('、')}。用 polygon 把它画出来并放进 initial`);
  }
  for (const center of circles) {
    const id = byName.get(center);
    if (!id) continue;
    if (!program.objects.some((o) => o.kind === 'circle' && o.center === id && program.initial.includes(o.id))) {
      issues.push(`题目说的圆 ⊙${center} 没有画：用 circle 画出来并放进 initial`);
    }
  }
  for (const [x, y] of segments) {
    const a = byName.get(x);
    const c = byName.get(y);
    if (!a || !c) continue;
    if (!connected(a, c)) issues.push(`题目提到 ${x}${y}，图上没有画这条线段：加一条 segment 并放进 initial`);
  }
  return issues;
}
