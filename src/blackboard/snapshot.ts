// 黑板状态 = f(课程, 播放位置)。纯函数：重讲一拍、回看、暂停都只是换一个 cursor。
import { paramDefaults } from './figure.ts';
import { markQuotes } from './rich.ts';
import { buildBeatTimeline, type BeatTimeline, type TimelineAction } from './timeline.ts';
import type { AnyItem, Chalk, FigureProgram, Lesson, MarkStyle, ProblemItem, Target } from './types.ts';

export interface LessonPlan {
  lesson: Lesson;
  timelines: BeatTimeline[];
  problemItem: ProblemItem;
  /** 题面片段 → 题目项里的 span id。 */
  quoteIds: Record<string, string>;
  /** 全部板书项，按书写先后（题目最先）。排版按这个顺序。 */
  items: AnyItem[];
  /** 图 id → 画这张图的板书项 id。 */
  figureItem: Record<string, string>;
  figures: Record<string, FigureProgram>;
}

function targetsOf(lesson: Lesson): Target[] {
  return lesson.beats.flatMap((beat) => beat.actions.flatMap((action) => {
    if (action.op === 'mark' || action.op === 'point') return [action.target];
    if (action.op === 'arrow') return [action.from, action.to];
    return [];
  }));
}

/**
 * 课程 → 时间轴与板书顺序。排版前调用一次（不传 pageOf）得到板书顺序；
 * 排版后再带上 pageOf 调用，时间轴里就有了翻页与回看的时间。板书顺序两次相同。
 */
export function planLesson(lesson: Lesson, pageOfItem?: (itemId: string) => number | undefined): LessonPlan {
  const quotes = targetsOf(lesson).flatMap((t) => ('problem' in t ? [t.problem] : []));
  const marked = markQuotes(lesson.problem, quotes);
  const problemItem: ProblemItem = { id: 'problem', kind: 'problem', text: marked.text };
  const figureItem: Record<string, string> = {};
  for (const beat of lesson.beats) {
    for (const action of beat.actions) {
      if (action.op === 'write' && action.item.kind === 'figure') figureItem[action.item.figure] ??= action.item.id;
    }
  }
  const partial = { figureItem } as LessonPlan;
  const itemOf = (action: TimelineAction): string | undefined => {
    switch (action.op) {
      case 'write_problem': return 'problem';
      case 'write': return action.item.id;
      case 'mark':
      case 'point': return targetItem(partial, action.target);
      case 'arrow': return targetItem(partial, action.to);
      case 'fig':
      case 'fig_play':
      case 'solid':
      case 'solid_view': return figureItem[action.figure];
    }
  };
  const pageOf = pageOfItem
    ? (action: TimelineAction) => {
      const id = itemOf(action);
      return id ? pageOfItem(id) : undefined;
    }
    : undefined;

  const timelines: BeatTimeline[] = [];
  const items: AnyItem[] = [];
  let page = pageOfItem?.('problem');
  lesson.beats.forEach((beat, i) => {
    const timeline = buildBeatTimeline(beat, { writeProblem: i === 0, pageOf, startPage: page });
    timelines.push(timeline);
    for (const { action } of timeline.actions) {
      if (action.op === 'write_problem') items.push(problemItem);
      if (action.op === 'write') items.push(action.item);
      if ((action.op === 'write' || action.op === 'write_problem') && pageOfItem) page = pageOfItem(itemOf(action)!) ?? page;
    }
  });
  return {
    lesson,
    timelines,
    problemItem,
    quoteIds: marked.ids,
    items,
    figureItem,
    figures: Object.fromEntries(lesson.figures.map((f) => [f.id, f])),
  };
}

export interface Cursor {
  beat: number;
  /** 本拍内的毫秒数。 */
  t: number;
}

export interface MarkState {
  key: string;
  op: 'mark' | 'arrow';
  style?: MarkStyle;
  target?: Target;
  from?: Target;
  to?: Target;
  color: Chalk;
  progress: number;
  /** 本拍画的批注亮一些，之前的变淡，学生的目光留在当下。 */
  current: boolean;
}

export interface PointState {
  key: string;
  target: Target;
  progress: number;
}

export interface FigureState {
  /** 图本身画到哪了（0–1），初始元素按这个依次出现。 */
  drawn: number;
  /** 老师显式显示 / 隐藏过的元素。 */
  explicit: Record<string, number>;
  colors: Record<string, Chalk>;
  params: Record<string, number>;
  /** 3D 立体画板的状态（可选扩展）。 */
  solid?: Record<string, unknown>;
}

export interface Snapshot {
  /** 已开始书写的板书项 → 书写进度。 */
  items: Record<string, number>;
  marks: MarkState[];
  points: PointState[];
  figures: Record<string, FigureState>;
  /** 老师此刻看着的板书项：镜头停在它所在的页。 */
  focusItem: string;
}

/** 指点或批注之后，镜头在那一页多停一会儿再回到正在写的地方。 */
const FOCUS_HOLD_MS = 1800;

const clamp01 = (n: number) => (n <= 0 ? 0 : n >= 1 ? 1 : n);
const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

function aheadItem(plan: LessonPlan, action: TimelineAction): string | undefined {
  switch (action.op) {
    case 'write_problem': return 'problem';
    case 'write': return action.item.id;
    case 'mark':
    case 'point': return targetItem(plan, action.target);
    case 'arrow': return targetItem(plan, action.to);
    case 'fig':
    case 'fig_play':
    case 'solid':
    case 'solid_view': return plan.figureItem[action.figure];
  }
}

export function targetItem(plan: Pick<LessonPlan, 'figureItem'>, target: Target): string | undefined {
  if ('problem' in target) return 'problem';
  if ('item' in target) return target.item;
  return plan.figureItem[target.fig];
}

/** 初始元素随着「画图」依次出现。 */
export function initialReveal(program: FigureProgram, state: FigureState, elementId: string): number {
  const index = program.initial.indexOf(elementId);
  if (index < 0) return 0;
  const n = program.initial.length;
  return clamp01(state.drawn * (n + 1) - index);
}

export function revealOf(program: FigureProgram, state: FigureState, elementId: string): number {
  return state.explicit[elementId] ?? initialReveal(program, state, elementId);
}

export interface LiveInput {
  /** 学生在 play 互动里拖到的参数值：beat id → 值。 */
  studentParams?: Record<string, number>;
  /** 正在拖的滑块（当前拍）。 */
  liveParam?: number | null;
}

export function snapshotAt(plan: LessonPlan, cursor: Cursor, input: LiveInput = {}): Snapshot {
  const items: Record<string, number> = {};
  const marks: MarkState[] = [];
  const points: PointState[] = [];
  const figures: Record<string, FigureState> = {};
  let lastWritten = 'problem';
  let focus: { item: string; until: number } | null = null;

  const figureState = (id: string): FigureState => {
    figures[id] ??= { drawn: 0, explicit: {}, colors: {}, params: plan.figures[id] ? paramDefaults(plan.figures[id]) : {} };
    return figures[id];
  };

  const lastBeat = Math.min(cursor.beat, plan.timelines.length - 1);
  for (let b = 0; b <= lastBeat; b++) {
    const timeline = plan.timelines[b];
    const beat = plan.lesson.beats[b];
    const current = b === lastBeat;
    const t = current ? cursor.t : Infinity;
    for (const timed of timeline.actions) {
      if (current && timed.start - timed.lead <= t && timed.start > t) {
        // 镜头先动身：还没开始写，但已经朝那一页翻过去了。
        const ahead = aheadItem(plan, timed.action);
        if (ahead) focus = { item: ahead, until: timed.end + FOCUS_HOLD_MS };
      }
      if (timed.start > t) continue;
      const p = clamp01((t - timed.start) / Math.max(1, timed.end - timed.start));
      const key = `${beat.id}:${timed.index}`;
      const action = timed.action;
      let looked: string | undefined;
      switch (action.op) {
        case 'write_problem':
          items.problem = p;
          lastWritten = 'problem';
          looked = 'problem';
          break;
        case 'write':
          items[action.item.id] = p;
          lastWritten = action.item.id;
          looked = action.item.id;
          if (action.item.kind === 'figure') figureState(action.item.figure).drawn = p;
          break;
        case 'mark':
          marks.push({ key, op: 'mark', style: action.style, target: action.target, color: action.color ?? 'yellow', progress: p, current });
          looked = targetItem(plan, action.target);
          break;
        case 'arrow':
          marks.push({ key, op: 'arrow', from: action.from, to: action.to, color: action.color ?? 'pink', progress: p, current });
          looked = targetItem(plan, action.to);
          break;
        case 'point':
          if (current && t <= timed.end) points.push({ key, target: action.target, progress: p });
          looked = targetItem(plan, action.target);
          break;
        case 'fig': {
          const program = plan.figures[action.figure];
          const state = figureState(action.figure);
          for (const el of action.show ?? []) {
            const now = program ? revealOf(program, state, el) : 0;
            state.explicit[el] = Math.max(now, p);
          }
          for (const el of action.hide ?? []) {
            const now = program ? revealOf(program, state, el) : 0;
            state.explicit[el] = Math.min(now, 1 - p);
          }
          if (action.color && p > 0) Object.assign(state.colors, action.color);
          looked = plan.figureItem[action.figure];
          break;
        }
        case 'solid':
        case 'solid_view': {
          looked = plan.figureItem[action.figure];
          break;
        }
        case 'fig_play': {
          const state = figureState(action.figure);
          // 动作按开始时间顺序处理，此刻的值就是这次动画的起点。
          const from = state.params[action.param] ?? 0;
          state.params[action.param] = from + (action.to - from) * ease(p);
          looked = plan.figureItem[action.figure];
          break;
        }
      }
      if (current && looked) focus = { item: looked, until: timed.end + FOCUS_HOLD_MS };
    }
    const interaction = beat.interaction;
    if (interaction.kind === 'play') {
      const value = current ? input.liveParam ?? input.studentParams?.[beat.id] : input.studentParams?.[beat.id];
      if (typeof value === 'number') figureState(interaction.figure).params[interaction.param] = value;
    }
  }

  const tNow = cursor.t;
  const focusItem = focus && (tNow <= focus.until || focus.item === lastWritten) ? focus.item : lastWritten;
  return { items, marks, points, figures, focusItem };
}
