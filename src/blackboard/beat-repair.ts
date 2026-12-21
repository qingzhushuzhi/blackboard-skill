// 教学层逐拍校验与修复（docs/blackboard-classroom.md §7）：模型的拍一到就整理成合法的 Beat。
// 原则：能修就修，修不了就丢掉出错的那个动作；判对错的互动核不上数学层就降为「先想一想」。
// 修复上下文随拍推进（写过的板书、画过的图、给图添的辅助元素），后端流式生成与测试共用。
import { compareAnswers, latexToExpr } from '../lib/latex-expr.ts';
import { figureIssues } from './figure-check.ts';
import { richErrors } from './rich.ts';
import { saysValue } from './spoken-number.ts';
import { parseSay } from './timeline.ts';
import type {
  Beat,
  BoardAction,
  BoardItem,
  Chalk,
  FigureObject,
  FigureProgram,
  GeoWorldOp,
  Interaction,
  MarkStyle,
  MathPlan,
  SolidConfig,
  Target,
} from './types.ts';
import { endsWithQuestion } from './validate.ts';

const CHALKS: ReadonlySet<string> = new Set(['white', 'yellow', 'pink', 'blue', 'green']);
const STYLES: ReadonlySet<string> = new Set(['underline', 'circle', 'box', 'wave', 'check', 'cross', 'fill']);
const ITEM_KINDS: ReadonlySet<string> = new Set(['heading', 'line', 'note', 'figure', 'answer']);
/** 老师讲课时能给图添的东西：构造点、线段、角弧……不能改动原图（不加未知数、约束、坐标轴）。 */
const ADDABLE: ReadonlySet<string> = new Set([
  'midpoint', 'section', 'intersect', 'circle_line', 'foot', 'reflect', 'rotate', 'on_graph', 'polar', 'perp_bisector',
  'segment', 'polygon', 'circle', 'angle', 'function',
]);
const ID = /^[A-Za-z][A-Za-z0-9_']*$/;

export interface RepairContext {
  problem: string;
  /** 当前的作图程序（fig_add 会往里追加元素）。 */
  figures: Record<string, FigureProgram>;
  /** 已经写过的板书项。 */
  written: Map<string, BoardItem>;
  /** 已经画上黑板的图。 */
  drawn: Set<string>;
  math: MathPlan | null;
  /** 这次生成允许的阶段（开场只能 open/read，讲解只能 teach/wrap）。 */
  phases: Beat['phase'][];
  /** 下一拍的编号（拍 id 由系统统一编，b1、b2……）。 */
  nextBeat: number;
  /** 拍 id 的前缀：主线是 b；插讲用「锚点拍 id + q」，如 b7q1。 */
  idPrefix: string;
  /** 课里别处已经用掉的板书 id（插讲时后面的主线还会写），新写的项不能撞上。 */
  reserved: Set<string>;
  /** 允许模型要求换一块黑板（只有插讲的补充推导用；主线的换页交给排版，写不下才换）。 */
  pageBreaks: boolean;
  /** 已经留在黑板上的圈、线、框（同一块再标就改成指一下，不叠墨）。 */
  marked: Target[];
  /** 3D 画板上 define 出的构造点（之后的画线、标角可以引用）。 */
  solidDefined: Set<string>;
}

export interface RepairResult {
  beat: Beat;
  /** 修了什么，写进 trace，实验台也显示。 */
  notes: string[];
  /** 这一拍给哪些图添了元素（调用方要把新的作图程序推给前端）。 */
  changedFigures: string[];
  /** 没有讲稿（多半是切坏的碎片）：整拍不要，上下文也没动。 */
  dropped?: boolean;
}

export function createRepairContext(input: {
  problem: string;
  figures?: FigureProgram[];
  math?: MathPlan | null;
  phases: Beat['phase'][];
}): RepairContext {
  return {
    problem: input.problem,
    figures: Object.fromEntries((input.figures ?? []).map((f) => [f.id, f])),
    written: new Map(),
    drawn: new Set(),
    math: input.math ?? null,
    phases: input.phases,
    nextBeat: 1,
    idPrefix: 'b',
    reserved: new Set(),
    pageBreaks: false,
    marked: [],
    solidDefined: new Set(),
  };
}

/** 插讲的上下文：已经讲过的拍里写过的板书、画过的图都算在黑板上。 */
export function contextFromLesson(input: {
  problem: string;
  figures: FigureProgram[];
  /** 插讲位置之前的拍（黑板现状由它们决定）。 */
  past: Beat[];
  math: MathPlan | null;
  /** 课里所有板书 id（含之后的主线），新写的项避开它们。 */
  reserved?: string[];
  idPrefix: string;
}): RepairContext {
  const ctx = createRepairContext({ problem: input.problem, figures: input.figures, math: input.math, phases: ['teach'] });
  for (const beat of input.past) {
    for (const action of beat.actions) {
      if (action.op === 'mark' && INK.has(action.style)) ctx.marked.push(action.target);
      if (action.op === 'solid' && action.world.op === 'define' && typeof action.world.name === 'string') ctx.solidDefined.add(action.world.name);
      if (action.op !== 'write') continue;
      ctx.written.set(action.item.id, action.item);
      if (action.item.kind === 'figure') ctx.drawn.add(action.item.figure);
    }
  }
  ctx.idPrefix = input.idPrefix;
  ctx.pageBreaks = true;
  ctx.reserved = new Set(input.reserved ?? []);
  return ctx;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const chalk = (v: unknown): Chalk | undefined => (typeof v === 'string' && CHALKS.has(v) ? v as Chalk : undefined);

// ---------------------------------------------------------------------------
// 讲稿：口语，不能有 LaTeX。模型偶尔漏写成公式时，转成念出来的样子。

const SPOKEN: [RegExp, string][] = [
  [/\\angle\s*/g, '角'],
  [/\\triangle\s*/g, '三角形'],
  [/\\odot\s*/g, '圆'],
  [/\\perp/g, '垂直于'],
  [/\\parallel/g, '平行于'],
  [/\\times|\\cdot/g, '乘'],
  [/\\div/g, '除以'],
  [/\\pi/g, 'π'],
  [/\\leq?|≤/g, '小于等于'],
  [/\\geq?|≥/g, '大于等于'],
  [/\\neq?/g, '不等于'],
  [/\^\s*\{?\\circ\}?|°/g, '度'],
  [/\^\s*\{?2\}?/g, '的平方'],
  [/\^\s*\{?3\}?/g, '的立方'],
];

export function spokenFromTex(say: string): string {
  let s = say;
  // \frac{a}{b} → b分之a；\sqrt{x} → 根号x。只处理一层花括号，够讲稿用。
  s = s.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '$2分之$1');
  s = s.replace(/\\sqrt\{([^{}]*)\}/g, '根号$1');
  for (const [re, word] of SPOKEN) s = s.replace(re, word);
  return s.replace(/\\[A-Za-z]+/g, '').replace(/[{}$]/g, '').replace(/\s{2,}/g, ' ');
}

/** 讲稿最后一句（作为降级后「想一想」的问句）。 */
const COMPREHENSION = /(?:明白|清楚|懂|听懂|跟上|理解|看懂|搞懂)(?:了)?(?:吗|没有|没)[？?]$|(?:能|可以)理解吗[？?]$|有问题吗[？?]$/;

/** 讲稿最后一句是「这下明白了吗？」这类问句时删掉它（不带动作锚点才删）；不是就原样返回。 */
export function withoutComprehensionCheck(say: string): string {
  const parts = say.split(/(?<=[。！？!?])/);
  const last = parts[parts.length - 1]?.trim() ?? '';
  if (parts.length < 2 || /\[\[\d+\]\]/.test(last) || !COMPREHENSION.test(last)) return say;
  return parts.slice(0, -1).join('').trim();
}

function lastSentence(say: string): string {
  const text = parseSay(say).text.trim();
  const parts = text.split(/(?<=[。！？!?])/).map((p) => p.trim()).filter(Boolean);
  return parts[parts.length - 1] ?? text;
}

// ---------------------------------------------------------------------------
// 引用：题面片段要原样出现在题目里；板书项要先写；图元素要存在。

/** 题面片段容错：两端的 $、空白差异。返回题面里真实存在的那一段，找不到返回 null。 */
export function findQuote(problem: string, quote: string): string | null {
  if (!quote) return null;
  const candidates = [quote, quote.trim(), quote.replace(/^\$|\$$/g, '').trim(), `$${quote.replace(/^\$|\$$/g, '').trim()}$`];
  for (const c of candidates) if (c && problem.includes(c)) return c;
  return null;
}

/** 图的引用：模型有时写成画图那一项的板书 id，这里换回作图程序的 id。 */
function figureRef(ctx: RepairContext, ref: unknown): string {
  const id = str(ref);
  if (ctx.figures[id]) return id;
  const item = ctx.written.get(id);
  return item?.kind === 'figure' ? item.figure : id;
}

/** 圈、框的题面片段最多这么长（看得见的字）。 */
const LONG_QUOTE = 14;

function visibleLength(tex: string): number {
  return tex.replace(/\\[A-Za-z]+|[$\s{}^_]/g, '').length;
}

/** 留墨的批注（勾、叉是小记号，不算）。 */
const INK: ReadonlySet<string> = new Set(['underline', 'circle', 'box', 'wave', 'fill']);

/** 两个批注目标是不是落在同一块地方：题面片段有重叠、同一板书项（整行与片段算重叠）、同一个图元素。 */
export function targetsOverlap(problem: string, a: Target, b: Target): boolean {
  if ('problem' in a && 'problem' in b) {
    const i = problem.indexOf(a.problem);
    const j = problem.indexOf(b.problem);
    if (i < 0 || j < 0) return a.problem === b.problem;
    return i < j + b.problem.length && j < i + a.problem.length;
  }
  if ('item' in a && 'item' in b) return a.item === b.item && (!a.span || !b.span || a.span === b.span);
  if ('fig' in a && 'fig' in b) return a.fig === b.fig && a.el === b.el;
  return false;
}

function marksIn(text: string): Set<string> {
  return new Set([...text.matchAll(/\\mark\{([A-Za-z0-9_-]+)\}/g)].map((m) => m[1]));
}

function resolveTarget(raw: unknown, ctx: RepairContext, notes: string[]): Target | null {
  const t = obj(raw);
  if (!t) return null;
  if (typeof t.problem === 'string') {
    const found = findQuote(ctx.problem, t.problem);
    if (!found) notes.push(`题面里没有「${t.problem}」，丢掉这个批注`);
    return found ? { problem: found } : null;
  }
  if (typeof t.item === 'string') {
    const item = ctx.written.get(t.item);
    if (!item) { notes.push(`板书项 ${t.item} 还没写，丢掉这个批注`); return null; }
    const span = str(t.span);
    if (span && (item.kind === 'figure' || !marksIn(item.text).has(span))) {
      notes.push(`${t.item} 里没有片段 ${span}，改为批注整行`);
      return { item: t.item };
    }
    return span ? { item: t.item, span } : { item: t.item };
  }
  if (typeof t.fig === 'string' && typeof t.el === 'string') {
    const fig = figureRef(ctx, t.fig);
    const figure = ctx.figures[fig];
    if (!figure || !ctx.drawn.has(fig)) { notes.push(`图 ${t.fig} 不在黑板上，丢掉这个批注`); return null; }
    const el = resolveElement(figure, t.el);
    if (!figure.objects.some((o) => o.id === el)) { notes.push(`图 ${fig} 里没有 ${t.el}，丢掉这个批注`); return null; }
    return { fig, el };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 板书项

function repairItem(raw: unknown, ctx: RepairContext, notes: string[]): BoardItem | null {
  const item = obj(raw);
  if (!item || !ITEM_KINDS.has(String(item.kind))) { notes.push('板书项的 kind 不对，丢掉'); return null; }
  let id = str(item.id) || `i${ctx.written.size + 1}`;
  if (!ID.test(id) || id === 'problem') id = `i${ctx.written.size + 1}`;
  while (ctx.written.has(id) || ctx.reserved.has(id)) id = `${id}_`;
  let brk: 'page' | 'column' | undefined = item.break === 'page' || item.break === 'column' ? item.break : undefined;
  if (brk === 'page' && !ctx.pageBreaks) {
    // 模型常给很短的答案框、一句口诀打换页，结果一行字独占一页。主线写不下才换页，由排版决定。
    notes.push(`${id} 不另起一页，写不下时排版会换页`);
    brk = undefined;
  }
  if (item.kind === 'figure') {
    const figure = figureRef(ctx, item.figure);
    if (!ctx.figures[figure]) { notes.push(`没有图 ${figure}，不画`); return null; }
    if (ctx.drawn.has(figure)) { notes.push(`图 ${figure} 已经画过了`); return null; }
    return { id, kind: 'figure', figure, size: item.size === 'full' ? 'full' : 'half', ...(brk ? { break: brk } : {}) };
  }
  const text = str(item.text);
  if (!text) { notes.push(`板书项 ${id} 没有内容，丢掉`); return null; }
  const errors = richErrors(text);
  if (errors.length) { notes.push(`板书项 ${id} 的公式渲染不出来（${errors[0]}），丢掉`); return null; }
  const base: { id: string; break?: 'page' | 'column' } = brk ? { id, break: brk } : { id };
  if (item.kind === 'line') return { ...base, kind: 'line', text, ...(item.tone === 'key' ? { tone: 'key' as const } : {}), ...(str(item.step) ? { step: str(item.step) } : {}) };
  const kind = item.kind as 'heading' | 'note' | 'answer';
  return kind === 'heading' ? { ...base, kind, text } : kind === 'note' ? { ...base, kind, text } : { ...base, kind, text };
}

// ---------------------------------------------------------------------------
// 图：fig_add 追加的元素要通过作图校验，才并进作图程序。

function addToFigure(figureId: string, rawObjects: unknown, ctx: RepairContext, notes: string[]): string[] {
  const figure = ctx.figures[figureId];
  if (!figure || !ctx.drawn.has(figureId)) { notes.push(`图 ${figureId} 不在黑板上，不能添元素`); return []; }
  if (figure.objects.some((o) => o.kind === 'image')) { notes.push(`图 ${figureId} 是原题图的照片，不能添元素`); return []; }
  const list = Array.isArray(rawObjects) ? rawObjects : [];
  const existing = new Set([...figure.objects.map((o) => o.id), ...figure.params.map((p) => p.id)]);
  const added: FigureObject[] = [];
  for (const raw of list) {
    const o = obj(raw);
    if (!o || !ADDABLE.has(String(o.kind)) || !ID.test(str(o.id)) || existing.has(str(o.id))) {
      notes.push(`给图添的元素 ${o ? `${str(o.id)}（${String(o.kind)}）` : ''} 不合规，丢掉`);
      continue;
    }
    existing.add(str(o.id));
    added.push(o as unknown as FigureObject);
  }
  // 逐个并进去：哪个元素带来新的作图问题就只丢哪个，其余照样添上。
  let current = figure;
  const before = new Set(figureIssues(figure));
  const kept: string[] = [];
  for (const o of added) {
    const merged: FigureProgram = { ...current, objects: [...current.objects, o] };
    const fresh = figureIssues(merged).filter((m) => !before.has(m));
    if (fresh.length) {
      notes.push(`给图添的 ${o.id} 没通过作图校验（${fresh[0]}），丢掉`);
      continue;
    }
    current = merged;
    kept.push(o.id);
  }
  if (kept.length) ctx.figures[figureId] = current;
  return kept;
}

/**
 * 图元素的引用：模型常按端点叫线段（「OC」）、按顶点叫角或多边形（「ABC」），作图程序里的 id 却是别的（sOC、ang1）。
 * 端点、顶点都是已有的点，且恰好有一个线段 / 角 / 多边形由它们组成，就换成那个元素；否则原样返回。
 */
export function resolveElement(figure: FigureProgram, id: string): string {
  if (figure.objects.some((o) => o.id === id)) return id;
  const points = new Set(figure.objects.filter((o) => o.kind !== 'segment' && o.kind !== 'polygon' && o.kind !== 'angle' && o.kind !== 'circle').map((o) => o.id));
  const split = splitPoints(id.replace(/^∠|^angle_?/i, ''), points);
  if (!split) return id;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  // 三个点名既可能是角也可能是三角形：中间是顶点、对得上角就算角，否则再找多边形。
  const tiers: ((o: FigureObject) => boolean)[] = [
    (o) => o.kind === 'segment' && split.length === 2 && ((o.a === split[0] && o.b === split[1]) || (o.a === split[1] && o.b === split[0])),
    (o) => o.kind === 'angle' && split.length === 3 && o.pts[1] === split[1] && (same(o.pts, split) || same([...o.pts].reverse(), split)),
    (o) => o.kind === 'polygon' && split.length === o.pts.length && split.length >= 3 && [...split].sort().join() === [...o.pts].sort().join(),
  ];
  for (const match of tiers) {
    const found = figure.objects.filter(match);
    if (found.length === 1) return found[0].id;
    if (found.length > 1) return id;
  }
  return id;
}

/** 把「OC」「ABC」「A1B」切成已有的点名（点名可能不止一个字符）；切不出来返回 null。 */
function splitPoints(text: string, points: Set<string>): string[] | null {
  if (!text) return [];
  for (let n = Math.min(text.length, 4); n >= 1; n--) {
    const head = text.slice(0, n);
    if (!points.has(head)) continue;
    const rest = splitPoints(text.slice(n), points);
    if (rest) return [head, ...rest];
  }
  return null;
}

function elementIds(figure: FigureProgram, raw: unknown, notes: string[], what: string): string[] {
  const ids = (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []).map((id) => resolveElement(figure, id));
  const known = new Set(figure.objects.map((o) => o.id));
  const bad = ids.filter((id) => !known.has(id));
  if (bad.length) notes.push(`图 ${figure.id} 里没有 ${bad.join('、')}，${what}时跳过`);
  return ids.filter((id) => known.has(id));
}

// ---------------------------------------------------------------------------
// 动作

const SOLID_VIEWS: ReadonlySet<string> = new Set(['front', 'top', 'left', 'right', 'free']);

/** 作图程序里的 3D 画板（solid 对象）。 */
function solidOf(figure: FigureProgram | undefined): SolidConfig | null {
  const body = figure?.objects.find((o) => o.kind === 'solid');
  return body?.kind === 'solid' ? body.solid : null;
}

/** 3D 画板指令按画板上的顶点、元素过滤（同 AI老师的画板指令）；不合法的丢掉，讲稿照讲。 */
function solidWorldOps(raw: unknown, _solid: SolidConfig, _ctx: RepairContext, notes: string[]): GeoWorldOp[] {
  if (raw && typeof raw === 'object' && typeof (raw as { op?: unknown }).op === 'string') {
    return [raw as GeoWorldOp];
  }
  notes.push('3D 画板指令格式不合法，丢掉');
  return [];
}

/** 指一指、圈一圈 3D 画板上的元素：改成在画板上闪一下（元素 key，或两个顶点连成的线）。 */
function solidFlash(target: Record<string, unknown>, solid: SolidConfig, ctx: RepairContext): GeoWorldOp | null {
  const el = str(target.el);
  const verts = new Set([...solid.spheres, ...ctx.solidDefined]);
  if (solid.elements[el] || verts.has(el)) return { op: 'flash', targets: [el] };
  const pair = el.split('-');
  if (pair.length === 2 && pair.every((v) => verts.has(v))) return { op: 'flash', targets: [el] };
  // 「AC1」这种连写的两个顶点。
  for (let i = 1; i < el.length; i++) {
    const [a, b] = [el.slice(0, i), el.slice(i)];
    if (verts.has(a) && verts.has(b)) return { op: 'flash', targets: [`${a}-${b}`] };
  }
  return null;
}

function repairActions(raw: unknown, anchors: Set<number>, ctx: RepairContext, notes: string[], changed: Set<string>): BoardAction[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: BoardAction[] = [];
  for (const entry of list) {
    const a = obj(entry);
    if (!a) continue;
    // 3D 画板：指一指、圈一圈改成闪一下；平面图的上色、添线、动画不适用。
    const figTarget = obj(a.target);
    const solidFig = typeof figTarget?.fig === 'string' ? figureRef(ctx, figTarget.fig) : typeof a.figure === 'string' ? figureRef(ctx, a.figure) : '';
    const solid = solidFig ? solidOf(ctx.figures[solidFig]) : null;
    // 解析几何画板：只能画上黑板、播放参数；画板上的东西不能上色、圈画（要强调就写在板书上）。
    const planeFig = solidFig && ctx.figures[solidFig]?.objects.some((o) => o.kind === 'plane');
    if (planeFig && a.op !== 'write' && a.op !== 'fig_play') {
      notes.push(`解析几何画板不支持 ${String(a.op)}，丢掉`);
      continue;
    }
    if (solid && a.op !== 'solid' && a.op !== 'solid_view' && a.op !== 'write') {
      const flash = (a.op === 'mark' || a.op === 'point') && figTarget ? solidFlash(figTarget, solid, ctx) : null;
      if (flash) out.push({ ...(typeof a.at === 'number' && anchors.has(a.at) ? { at: a.at } : {}), op: 'solid', figure: solidFig, world: flash });
      else notes.push(`3D 画板不支持 ${String(a.op)}，丢掉`);
      continue;
    }
    let at: number | undefined = typeof a.at === 'number' && Number.isInteger(a.at) ? a.at : undefined;
    if (at !== undefined && at !== 0 && !anchors.has(at)) {
      notes.push(`讲稿里没有锚点 [[${at}]]，动作改在开口时`);
      at = undefined;
    }
    const when = at === undefined ? {} : { at };
    switch (a.op) {
      case 'write': {
        const item = repairItem(a.item, ctx, notes);
        if (!item) break;
        ctx.written.set(item.id, item);
        if (item.kind === 'figure') ctx.drawn.add(item.figure);
        out.push({ ...when, op: 'write', item });
        break;
      }
      case 'mark': {
        const target = resolveTarget(a.target, ctx, notes);
        if (!target) break;
        let style = STYLES.has(String(a.style)) ? a.style as MarkStyle : 'underline';
        // 圈、框只给短片段（一个数、一个条件）；长句圈起来跨行，乱成一团，改成下划线。
        if ((style === 'circle' || style === 'box') && 'problem' in target && visibleLength(target.problem) > LONG_QUOTE) {
          notes.push(`「${target.problem}」太长，圈改成下划线`);
          style = 'underline';
        }
        if (INK.has(style)) {
          // 同一块已经有圈、线、框：再标一层就叠成一团，改成指一下。
          if (ctx.marked.some((m) => targetsOverlap(ctx.problem, m, target))) {
            notes.push('这里已经标过，再标改成指一下');
            out.push({ ...when, op: 'point', target });
            break;
          }
          ctx.marked.push(target);
        }
        out.push({ ...when, op: 'mark', target, style, ...(chalk(a.color) ? { color: chalk(a.color) } : {}) });
        break;
      }
      case 'point': {
        const target = resolveTarget(a.target, ctx, notes);
        if (target) out.push({ ...when, op: 'point', target });
        break;
      }
      case 'arrow': {
        const from = resolveTarget(a.from, ctx, notes);
        const to = resolveTarget(a.to, ctx, notes);
        if (from && to) out.push({ ...when, op: 'arrow', from, to, ...(chalk(a.color) ? { color: chalk(a.color) } : {}) });
        break;
      }
      case 'fig_add': {
        const figureId = figureRef(ctx, a.figure);
        const ids = addToFigure(figureId, a.objects, ctx, notes);
        if (!ids.length) break;
        changed.add(figureId);
        const color = chalk(a.color);
        out.push({ ...when, op: 'fig', figure: figureId, show: ids, ...(color ? { color: Object.fromEntries(ids.map((id) => [id, color])) } : {}) });
        break;
      }
      case 'fig': {
        const figureId = figureRef(ctx, a.figure);
        const figure = ctx.figures[figureId];
        if (!figure || !ctx.drawn.has(figureId)) { notes.push(`图 ${figureId} 不在黑板上，丢掉图形动作`); break; }
        const show = elementIds(figure, a.show, notes, '显示');
        const hide = elementIds(figure, a.hide, notes, '隐藏');
        const colorRaw = Object.fromEntries(Object.entries(obj(a.color) ?? {}).map(([id, c]) => [resolveElement(figure, id), c]));
        const colorIds = elementIds(figure, Object.keys(colorRaw), notes, '上色');
        const color = Object.fromEntries(colorIds.flatMap((id) => (chalk(colorRaw[id]) ? [[id, chalk(colorRaw[id])!]] : [])));
        if (!show.length && !hide.length && !Object.keys(color).length) break;
        out.push({
          ...when,
          op: 'fig',
          figure: figureId,
          ...(show.length ? { show } : {}),
          ...(hide.length ? { hide } : {}),
          ...(Object.keys(color).length ? { color } : {}),
        });
        break;
      }
      case 'solid_view': {
        const figureId = figureRef(ctx, a.figure);
        const view = str(a.view);
        if (!solidOf(ctx.figures[figureId]) || !ctx.drawn.has(figureId)) { notes.push(`图 ${figureId} 不是黑板上的 3D 画板，丢掉视角切换`); break; }
        if (!SOLID_VIEWS.has(view)) { notes.push(`不认识的视角 ${view}，丢掉`); break; }
        out.push({ ...when, op: 'solid_view', figure: figureId, view: view as 'front', ...(a.lock === true ? { lock: true } : {}) });
        break;
      }
      case 'solid': {
        const figureId = figureRef(ctx, a.figure);
        const body = solidOf(ctx.figures[figureId]);
        if (!body || !ctx.drawn.has(figureId)) { notes.push(`图 ${figureId} 不是黑板上的 3D 画板，丢掉画板指令`); break; }
        for (const world of solidWorldOps(a.world, body, ctx, notes)) out.push({ ...when, op: 'solid', figure: figureId, world });
        break;
      }
      case 'fig_play': {
        const figureId = figureRef(ctx, a.figure);
        const figure = ctx.figures[figureId];
        const param = figure?.params.find((p) => p.id === a.param);
        if (!figure || !ctx.drawn.has(figureId) || !param || typeof a.to !== 'number') { notes.push('动画引用的图或参数不存在，丢掉'); break; }
        const to = Math.max(param.min, Math.min(param.max, a.to));
        const ms = typeof a.ms === 'number' ? Math.max(400, Math.min(6000, a.ms)) : undefined;
        out.push({ ...when, op: 'fig_play', figure: figureId, param: param.id, to, ...(ms ? { ms } : {}) });
        break;
      }
      default:
        notes.push(`不认识的动作 ${String(a.op)}，丢掉`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 互动：判对错的题必须能用数学层的步骤结果核对。

function stepValues(ctx: RepairContext, stepId: string): string[] {
  const step = ctx.math?.steps.find((s) => s.id === stepId);
  return step ? Object.values(step.results ?? {}) : [];
}

/** 底稿里所有步骤的结果值。 */
function allValues(ctx: RepairContext): string[] {
  return (ctx.math?.steps ?? []).flatMap((s) => Object.values(s.results ?? {}));
}

/** 哪一步的结果里有这个值（挂错步骤时改挂到它）。 */
function stepWith(ctx: RepairContext, value: string): string | undefined {
  return ctx.math?.steps.find((s) => Object.values(s.results ?? {}).includes(value))?.id;
}

/** 运算符个数：判断一个式子是不是已经化到答案那么简。 */
function operatorCount(expr: string | null): number {
  return expr ? (expr.replace(/^-/, '').match(/[-+*/^]/g) ?? []).length : Infinity;
}

/**
 * 这一拍自己写的板书里，是不是已经写出了答案（先写出答案再问，就不是提问了）。
 * 只算化简到答案那么简的式子：写出「2×4−6+1」再问等于多少是搭梯子，写出「=3」才是泄底。
 */
function writtenAnswer(actions: BoardAction[], value: string): boolean {
  const simplest = operatorCount(latexToExpr(value));
  for (const a of actions) {
    if (a.op !== 'write' || a.item.kind === 'figure') continue;
    const maths = [...a.item.text.matchAll(/\$([^$]+)\$/g)].map((m) => m[1]);
    for (const tex of maths) {
      const pieces = tex.replace(/\\mark\{[^}]*\}/g, '').split(/=|\\approx/).slice(1);
      if (pieces.some((piece) => operatorCount(latexToExpr(piece)) <= simplest && compareAnswers(piece, value) === 'same')) return true;
    }
  }
  return false;
}

/** 板书已经给出答案：讲稿还在提问就只能让学生想一想，否则问一句跟上没有。 */
function answeredOnBoard(say: string): Interaction {
  return endsWithQuestion(say) ? predictOf('', say) : { kind: 'check' };
}

function predictOf(prompt: string, say: string): Interaction {
  return { kind: 'predict', prompt: prompt || lastSentence(say) };
}

function repairInteraction(raw: unknown, say: string, actions: BoardAction[], ctx: RepairContext, notes: string[], allowEnd: boolean): Interaction {
  const i = obj(raw) ?? { kind: 'none' };
  const prompt = str(i.prompt);
  const verified = !!ctx.math?.verified;
  switch (i.kind) {
    case 'choice': {
      const options = Array.isArray(i.options) ? i.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 4) : [];
      const answer = typeof i.answer === 'number' ? i.answer : -1;
      const step = str(i.step);
      const values = stepValues(ctx, step);
      if (options.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) {
        notes.push('选择题的选项或答案不完整，改为想一想');
        return predictOf(prompt, say);
      }
      if (!verified || (!values.length && !allValues(ctx).length)) {
        notes.push(`选择题没法用数学层核对（${!verified ? '底稿未核验' : `步骤 ${step || '?'} 没有结果值`}），改为想一想`);
        return predictOf(prompt, say);
      }
      // 挂的步骤对不上时，再到底稿的其他结果里找（立体题的中间量在「画板上的距离」那一步）。
      const right = values.find((v) => compareAnswers(options[answer], v) === 'same')
        ?? allValues(ctx).find((v) => compareAnswers(options[answer], v) === 'same');
      if (!right) {
        notes.push(`选择题的正确选项「${options[answer]}」和步骤 ${step} 的结果对不上，改为想一想`);
        return predictOf(prompt, say);
      }
      if (options.some((o, k) => k !== answer && compareAnswers(o, right) === 'same')) {
        notes.push('选择题有不止一个选项等于正确答案，改为想一想');
        return predictOf(prompt, say);
      }
      if (writtenAnswer(actions, right)) {
        notes.push('这一拍的板书已经写出了答案，不再出题');
        return answeredOnBoard(say);
      }
      if (saysValue(say, right)) {
        notes.push('讲稿已经把答案说出来了，不再出题');
        return answeredOnBoard(say);
      }
      const fb = Array.isArray(i.feedback) ? i.feedback.map((f) => spokenFromTex(String(f))) : [];
      const feedback = options.map((_, k) => fb[k] || (k === answer ? '对。' : '不对，我们一起看看。'));
      const unsure = str(i.unsure);
      const owner = values.includes(right) ? step : stepWith(ctx, right) ?? step;
      return { kind: 'choice', prompt: prompt || lastSentence(say), options, answer, step: owner, feedback, ...(unsure ? { unsure: spokenFromTex(unsure) } : {}) };
    }
    case 'input': {
      const step = str(i.step);
      const value = String(i.value ?? '').trim();
      const values = stepValues(ctx, step);
      const right = verified
        ? values.find((v) => compareAnswers(value, v) === 'same') ?? allValues(ctx).find((v) => compareAnswers(value, v) === 'same')
        : undefined;
      if (!right) {
        notes.push(`填空的答案「${value}」没法用数学层核对，改为想一想`);
        return predictOf(prompt, say);
      }
      if (writtenAnswer(actions, right)) {
        notes.push('这一拍的板书已经写出了答案，不再出题');
        return answeredOnBoard(say);
      }
      if (saysValue(say, right)) {
        notes.push('讲稿已经把答案说出来了，不再出题');
        return answeredOnBoard(say);
      }
      const fb = obj(i.feedback) ?? {};
      const unit = str(i.unit);
      return {
        kind: 'input',
        prompt: prompt || lastSentence(say),
        value: right,
        ...(unit ? { unit } : {}),
        step: values.includes(right) ? step : stepWith(ctx, right) ?? step,
        feedback: { right: spokenFromTex(str(fb.right)) || '对。', wrong: spokenFromTex(str(fb.wrong)) || '不对，我们一起看看。' },
      };
    }
    case 'judge':
      notes.push('判断题改为想一想（判断题的对错没法核对）');
      return predictOf(prompt, say);
    case 'predict':
      return predictOf(prompt, say);
    case 'play': {
      const figure = ctx.figures[figureRef(ctx, i.figure)];
      const param = figure?.params.find((p) => p.id === i.param);
      if (!figure || !ctx.drawn.has(figure.id) || !param) {
        notes.push('拖动互动引用的图或参数不存在');
        return endsWithQuestion(say) ? predictOf('', say) : { kind: 'check' };
      }
      return { kind: 'play', prompt: prompt || `拖动滑块看看：${param.label ?? param.id}`, figure: figure.id, param: param.id };
    }
    case 'end':
      if (allowEnd) return { kind: 'end' };
      notes.push('还没到最后，end 改为 none');
      return endsWithQuestion(say) ? predictOf('', say) : { kind: 'none' };
    case 'check':
      if (endsWithQuestion(say)) {
        notes.push('讲稿在提问，check 改为想一想');
        return predictOf('', say);
      }
      return { kind: 'check' };
    default:
      if (endsWithQuestion(say)) {
        notes.push('讲稿在提问，互动改为想一想');
        return predictOf('', say);
      }
      return { kind: 'none' };
  }
}

// ---------------------------------------------------------------------------

/**
 * 把模型写的一拍整理成合法的 Beat，并推进上下文。
 * allowEnd：这次生成里，这一拍可以是最后一拍（讲解与收尾）。
 */
export function repairBeat(raw: unknown, ctx: RepairContext, options: { allowEnd: boolean }): RepairResult {
  const notes: string[] = [];
  const b = obj(raw) ?? {};
  const phase = ctx.phases.includes(b.phase as Beat['phase']) ? b.phase as Beat['phase'] : ctx.phases[0];
  let say = str(b.say);
  if (/[$\\]/.test(say)) {
    notes.push('讲稿里有公式记号，转成口语');
    say = spokenFromTex(say);
  }
  // 讲稿最后自己问「这下明白了吗」：问句交给 check 卡片（系统来问），讲稿里删掉，免得变成一张要写想法的「想一想」。
  const kind = obj(b.interaction)?.kind;
  if (kind === 'check' || kind === 'none') {
    const trimmed = withoutComprehensionCheck(say);
    if (trimmed !== say) {
      notes.push('讲稿最后在问明白没有，改由跟上卡片来问');
      say = trimmed;
      b.interaction = { kind: 'check' };
    }
  }
  // 没有讲稿的「拍」多半是 JSON 断开后的碎片；以前补成「……」上台，学生听到的是空白。
  if (!say) return { beat: { id: '', phase, say: '', actions: [], interaction: { kind: 'none' } }, notes: ['这一拍没有讲稿，丢掉'], changedFigures: [], dropped: true };
  const anchors = new Set(Object.keys(parseSay(say).anchors).map(Number));
  const changed = new Set<string>();
  const actions = repairActions(b.actions, anchors, ctx, notes, changed);
  const interaction = repairInteraction(b.interaction, say, actions, ctx, notes, options.allowEnd);
  const steps = Array.isArray(b.steps)
    ? b.steps.filter((s): s is string => typeof s === 'string' && !!ctx.math?.steps.some((x) => x.id === s))
    : [];
  const beat: Beat = { id: `${ctx.idPrefix}${ctx.nextBeat}`, phase, say, actions, interaction, ...(steps.length ? { steps } : {}) };
  ctx.nextBeat += 1;
  return { beat, notes, changedFigures: [...changed] };
}

/** 讲解没写到 end 就断了：补一拍收尾，答案框用数学层的答案。 */
export function closingBeat(ctx: RepairContext): Beat {
  const answered = [...ctx.written.values()].some((item) => item.kind === 'answer');
  const answer = ctx.math?.answer.text;
  const actions: BoardAction[] = !answered && answer && !richErrors(answer).length
    ? [{ at: 1, op: 'write', item: { id: 'ans', kind: 'answer', text: answer } }]
    : [];
  const beat: Beat = {
    id: `${ctx.idPrefix}${ctx.nextBeat}`,
    phase: 'wrap',
    say: actions.length ? '最后把答案写在这里。[[1]]这道题就讲到这里。' : '这道题就讲到这里。',
    actions,
    interaction: { kind: 'end' },
  };
  ctx.nextBeat += 1;
  return beat;
}
