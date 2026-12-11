// 讲稿时间轴：锚点 → 时间，动作排期。纯函数，Web 与测试共用。
// 没有音频时按每秒 4.5 字估算（与移动端字幕规则一致）；接入 TTS 后由字级时间戳替换 charTimes。
import type { Beat, BoardAction } from './types.ts';

export const CHARS_PER_SECOND = 4.5;
/** 句读处多停一会儿，听起来才不赶。 */
const PAUSE_WEIGHT = 1.8;
const TAIL_MS = 450;

export interface SpokenLine {
  /** 去掉锚点后的讲稿，即字幕与朗读文本。 */
  text: string;
  /** 锚点编号 → 在 text 里的字符偏移。 */
  anchors: Record<number, number>;
}

export function parseSay(say: string): SpokenLine {
  const anchors: Record<number, number> = {};
  let text = '';
  let last = 0;
  for (const m of say.matchAll(/\[\[(\d+)\]\]/g)) {
    text += say.slice(last, m.index);
    anchors[Number(m[1])] = text.length;
    last = (m.index ?? 0) + m[0].length;
  }
  text += say.slice(last);
  return { text, anchors };
}

/** 每个字开始被读出的时刻（ms），末尾多一项为整句读完的时刻。 */
export function estimateCharTimes(text: string, charsPerSecond = CHARS_PER_SECOND): number[] {
  const per = 1000 / charsPerSecond;
  const times: number[] = [];
  let at = 0;
  for (const ch of text) {
    times.push(at);
    if (/\s/.test(ch)) continue;
    at += /[，。！？；：、,.!?;:…]/.test(ch) ? per * PAUSE_WEIGHT : per;
  }
  times.push(at);
  return times;
}

/** t 时刻已经读到第几个字（用于字幕染色）。 */
export function spokenCharsAt(charTimes: number[], t: number): number {
  let lo = 0;
  let hi = charTimes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (charTimes[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return Math.min(lo, charTimes.length - 1);
}

/** 时间轴里除了模型给的动作，还有系统在开场写题目这一步。 */
export type TimelineAction = BoardAction | { op: 'write_problem'; at?: number };

export interface TimedAction {
  action: TimelineAction;
  index: number;
  start: number;
  end: number;
  /** 动作前镜头换页的时间：镜头从 start - lead 起动身，到达时正好开始写 / 画。 */
  lead: number;
}

/** 镜头翻一页的时间（与 .bb-strip 的 transition 对齐）。 */
export const CAMERA_MS = 650;
/** 翻回前页做的批注，画完多停一会儿，学生看清了再回来。 */
const REVISIT_HOLD_MS = 900;

export interface BeatTimeline {
  spoken: SpokenLine;
  charTimes: number[];
  speechEnd: number;
  /** 讲完、动作也做完的时刻；之后出互动卡或进入下一拍。 */
  duration: number;
  actions: TimedAction[];
}

function visibleLength(text: string): number {
  return text
    .replace(/\\mark\{[^}]*\}/g, '')
    .replace(/\\[a-zA-Z]+/g, 'x')
    .replace(/[\s${}^_]/g, '')
    .length;
}

/** 动作本身持续多久（span），以及它占住老师的手多久（hold，之后的动作要等）。 */
function actionCost(action: TimelineAction): { span: number; hold: number } {
  switch (action.op) {
    case 'write_problem':
      return { span: 1800, hold: 1800 };
    case 'write': {
      const { item } = action;
      if (item.kind === 'figure') return { span: 2600, hold: 2600 };
      const span = Math.min(3400, Math.max(700, visibleLength(item.text) * 85));
      return { span, hold: span };
    }
    case 'mark':
      return { span: 650, hold: 650 };
    case 'arrow':
      return { span: 800, hold: 800 };
    case 'point':
      return { span: 1600, hold: 350 };
    case 'fig':
      return { span: 700, hold: 300 };
    case 'solid_view':
      // 转到某个方向：镜头转过去要一会儿，学生要看清楚。
      return { span: 1200, hold: 900 };
    case 'solid':
      // 3D 画板上的高亮、画线、标角是瞬时的；闪一下要让学生看得见。
      return action.world.op === 'flash' ? { span: 1400, hold: 300 } : { span: 600, hold: 300 };
    case 'fig_play': {
      const ms = action.ms ?? 1800;
      return { span: ms, hold: ms };
    }
  }
}

export interface TimelineOptions {
  writeProblem?: boolean;
  charsPerSecond?: number;
  /** 排版之后才知道：动作落在哪一页。没有时不安排翻页时间。 */
  pageOf?: (action: TimelineAction) => number | undefined;
  /** 这一拍开始时镜头所在的页（上一拍写到的地方）。 */
  startPage?: number;
}

export function buildBeatTimeline(beat: Beat, opts: TimelineOptions = {}): BeatTimeline {
  const spoken = parseSay(beat.say);
  const charTimes = estimateCharTimes(spoken.text, opts.charsPerSecond);
  const speechEnd = charTimes[charTimes.length - 1] ?? 0;
  // 缺省或 0 = 开口时；讲稿里找不到的锚点按讲完处理，不让动作丢失。
  const anchorTime = (at?: number) => {
    if (at === undefined) return 0;
    const offset = spoken.anchors[at];
    if (offset === undefined) return at === 0 ? 0 : speechEnd;
    return charTimes[offset];
  };

  const queue: TimelineAction[] = opts.writeProblem ? [{ op: 'write_problem', at: 0 }, ...beat.actions] : beat.actions;
  // 同一锚点上的动作按书写顺序依次进行；不同锚点之间也不能让上一笔没写完就开始下一笔。
  const ordered = queue
    .map((action, index) => ({ action, index }))
    .sort((a, b) => anchorTime(a.action.at) - anchorTime(b.action.at) || a.index - b.index);
  let handFree = 0;
  let cameraPage = opts.startPage;
  let homePage = opts.startPage;
  const actions: TimedAction[] = ordered.map(({ action, index }) => {
    const { span, hold } = actionCost(action);
    const page = opts.pageOf?.(action);
    const writes = action.op === 'write' || action.op === 'write_problem';
    const lead = page !== undefined && cameraPage !== undefined && page !== cameraPage ? CAMERA_MS : 0;
    const start = Math.max(anchorTime(action.at), handFree) + lead;
    // 不在正在写的那一页上的批注是「翻回去指给你看」：画完停一停再走。
    const revisit = !writes && page !== undefined && homePage !== undefined && page !== homePage;
    handFree = start + hold + (revisit ? REVISIT_HOLD_MS : 0);
    if (page !== undefined) cameraPage = page;
    if (writes && page !== undefined) homePage = page;
    return { action, index, start, end: start + span, lead };
  });
  const lastEnd = actions.reduce((max, a) => Math.max(max, a.end), 0);
  return {
    spoken,
    charTimes,
    speechEnd,
    duration: Math.max(speechEnd, lastEnd) + TAIL_MS,
    actions,
  };
}

/** 给学生的口头反馈（选项反馈、我不确定…）要读多久。 */
export function asideDuration(text: string): number {
  const times = estimateCharTimes(text);
  return times[times.length - 1] + 700;
}
