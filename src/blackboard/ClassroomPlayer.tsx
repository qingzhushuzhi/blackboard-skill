// 课堂播放器：时钟、互动、翻页与镜头。黑板内容一律由 snapshotAt(plan, cursor) 算出。
// 还没有语音：按每秒 4.5 字估算讲稿时长，字幕随之染色（docs/blackboard-classroom.md §3.5）。
// 课可以边生成边播（live）：讲到还没到的拍就停下来等，新拍一到接着讲。
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { equivalent } from '../lib/algebra-check.ts';
import { BoardView, type Camera } from './BoardView.tsx';
import { figureAspect } from './figure.ts';
import { partOfHeading } from './parts.ts';
import { isAcknowledgement } from './student-input.ts';
export type ContinueMode = 'ask' | 'idea' | 'wrong' | 'stuck';

export interface SpeechCue {
  key: string;
  text: string;
  rate: number;
  playing: boolean;
}
import { COLUMN_W, figureMeasure, layoutBoard, PAGE_H, PAGE_W, type BoardLayout, type Measure } from './layout.ts';
import { richHtml } from './rich.ts';
import { planLesson, snapshotAt, type Cursor, type LessonPlan } from './snapshot.ts';
import { asideDuration, estimateCharTimes, spokenCharsAt } from './timeline.ts';
import type { AnyItem, Interaction, Lesson, Target } from './types.ts';

/** buffering：这一拍讲完了，下一拍还没生成出来。 */
type Mode = 'idle' | 'playing' | 'waiting' | 'aside' | 'buffering' | 'ended';
type Answer = number | boolean | 'unsure' | 'done';

interface Aside {
  beat: number;
  text: string;
  t: number;
  duration: number;
  tone: 'right' | 'wrong' | 'info';
}

interface PlayerState {
  cursor: Cursor;
  mode: Mode;
  paused: boolean;
  aside: Aside | null;
  answers: Record<string, Answer>;
  studentParams: Record<string, number>;
  liveParam: number | null;
}

type PlayerAction =
  | { type: 'start' }
  | { type: 'tick'; dt: number }
  | { type: 'pause'; paused?: boolean }
  | { type: 'replay' }
  | { type: 'jump'; beat: number }
  | { type: 'next' }
  | { type: 'answer'; answer: Answer; feedback?: { text: string; tone: Aside['tone'] } }
  | { type: 'live_param'; value: number }
  | { type: 'restart' };

const INITIAL: PlayerState = {
  cursor: { beat: 0, t: 0 },
  mode: 'idle',
  paused: false,
  aside: null,
  answers: {},
  studentParams: {},
  liveParam: null,
};

function makeReducer(plan: LessonPlan, pending: boolean, hold: boolean) {
  const beats = plan.lesson.beats;
  /** 下一拍要等增强线：讲解、收尾拍，且这一拍是从开场进来的（已经在讲解里了就不再停）。 */
  const held = (beat: number) => hold && HELD_PHASES.has(beats[beat]?.phase ?? '') && !HELD_PHASES.has(beats[beat - 1]?.phase ?? '');
  const advance = (s: PlayerState): PlayerState => {
    const beat = s.cursor.beat + 1;
    if (beat >= beats.length) return { ...s, mode: pending ? 'buffering' : 'ended', aside: null };
    if (held(beat)) return { ...s, mode: 'buffering', aside: null };
    return { ...s, cursor: { beat, t: 0 }, mode: 'playing', aside: null, liveParam: null };
  };
  return (s: PlayerState, action: PlayerAction): PlayerState => {
    switch (action.type) {
      case 'start':
        return { ...s, mode: 'playing', paused: false };
      case 'pause':
        return { ...s, paused: action.paused ?? !s.paused };
      case 'restart':
        return { ...INITIAL, mode: 'playing' };
      case 'replay':
        return { ...s, cursor: { ...s.cursor, t: 0 }, mode: 'playing', aside: null, paused: false };
      case 'jump': {
        const beat = Math.max(0, Math.min(beats.length - 1, action.beat));
        return { ...s, cursor: { beat, t: 0 }, mode: 'playing', aside: null, liveParam: null, paused: false };
      }
      case 'next':
        return advance(s);
      case 'live_param':
        return { ...s, liveParam: action.value };
      case 'answer': {
        const beat = beats[s.cursor.beat];
        const answers = { ...s.answers, [beat.id]: action.answer };
        const studentParams = beat.interaction.kind === 'play' && s.liveParam !== null
          ? { ...s.studentParams, [beat.id]: s.liveParam }
          : s.studentParams;
        const next = { ...s, answers, studentParams };
        if (!action.feedback) return advance(next);
        return {
          ...next,
          mode: 'aside',
          aside: { beat: s.cursor.beat, text: action.feedback.text, t: 0, duration: asideDuration(action.feedback.text), tone: action.feedback.tone },
        };
      }
      case 'tick': {
        if (s.paused) return s;
        if (s.mode === 'buffering') return (beats.length > s.cursor.beat + 1 && !held(s.cursor.beat + 1)) || !pending ? advance(s) : s;
        if (s.mode === 'aside' && s.aside) {
          const t = s.aside.t + action.dt;
          return t >= s.aside.duration ? advance(s) : { ...s, aside: { ...s.aside, t } };
        }
        if (s.mode !== 'playing') return s;
        const timeline = plan.timelines[s.cursor.beat];
        if (!timeline) return s;
        const t = s.cursor.t + action.dt;
        if (t < timeline.duration) return { ...s, cursor: { ...s.cursor, t } };
        const kind = beats[s.cursor.beat].interaction.kind;
        const done = { ...s, cursor: { ...s.cursor, t: timeline.duration } };
        if (kind === 'none') return advance(done);
        if (kind === 'end') return { ...done, mode: 'ended' };
        return { ...done, mode: 'waiting' };
      }
    }
  };
}

const CHECK_PROMPTS = ['到这里，跟上了吗？', '这一步清楚吗？', '能跟上吗？'];
const ANSWERING_KINDS: ReadonlySet<Interaction['kind']> = new Set(['choice', 'judge', 'input', 'predict', 'play']);
const SPEEDS = [0.75, 1, 1.25, 1.5, 2, 3];
const THEMES = [
  { id: 'board', label: '黑板' },
  { id: 'dim', label: '柔和' },
  { id: 'light', label: '浅色' },
] as const;
type ThemeId = (typeof THEMES)[number]['id'];

function Rich({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => richHtml(text), [text]);
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

function makeNoise(): string {
  if (typeof document === 'undefined') return '';
  const size = 180;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 200 + Math.random() * 55;
    img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v;
    img.data[i + 3] = Math.random() < 0.35 ? Math.random() * 26 : 0;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

type Measured = Record<string, Measure & { text: string }>;

/** 排版前先量一遍：公式按自然宽度量，题目按栏宽折行。边生成边播时只量新来的（或文字变了的）项。 */
function Measurer({ items, onMeasured }: { items: AnyItem[]; onMeasured: (m: Measured) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let cancelled = false;
    const run = () => {
      if (cancelled || !ref.current) return;
      const out: Measured = {};
      ref.current.querySelectorAll<HTMLElement>('[data-measure]').forEach((el) => {
        const item = items.find((i) => i.id === el.dataset.measure);
        // 量出 0 说明没真正渲染（祖先 display:none）：不记，等能看见了再量。
        if (!el.offsetWidth && !el.offsetHeight) return;
        if (item && item.kind !== 'figure') out[item.id] = { w: Math.ceil(el.offsetWidth), h: Math.ceil(el.offsetHeight), text: item.text };
      });
      if (!Object.keys(out).length) return;
      onMeasured(out);
    };
    const ready = document.fonts?.ready ?? Promise.resolve();
    void ready.then(() => requestAnimationFrame(run));
    return () => { cancelled = true; };
  }, [items, onMeasured]);
  return (
    <div ref={ref} className="bb-measure" aria-hidden>
      {items.filter((item) => item.kind !== 'figure').map((item) => (
        <div key={item.id} data-measure={item.id} className={`bb-item bb-${item.kind}`} style={item.kind === 'problem' ? { width: COLUMN_W } : undefined}>
          <Rich text={item.text} className="bb-item-text" />
        </div>
      ))}
    </div>
  );
}

function checkInput(raw: string, interaction: Extract<Interaction, { kind: 'input' }>): boolean {
  const cleaned = raw
    .replace(interaction.unit ?? '\u0000', '')
    .replace(/[^\d.+\-*/^()a-zA-Z]/g, '');
  if (!cleaned) return false;
  try {
    const result = equivalent(cleaned, interaction.value);
    return result.equivalent && !result.error;
  } catch {
    return false;
  }
}

export interface LiveStatus {
  /** 课已经生成完。 */
  complete: boolean;
  /** 老师在准备什么（画图、想题）。 */
  status: string | null;
  /** 增强线还在进行：讲解拍前最多等 ENHANCE_HOLD_MS，尽量播增强后的版本。 */
  enhancing?: boolean;
}

/** 增强线没好时，讲解拍前最多等这么久（之后照原样讲，替换到了再换后面的拍）。 */
export const ENHANCE_HOLD_MS = 6_000;
const HELD_PHASES: ReadonlySet<string> = new Set(['teach', 'wrap']);

/** 举手提问：回答的几拍插在 after 之后；回答的第一拍到了，调用方用 jumpTo 让播放器跳过去。 */
export interface AskRequest {
  question: string;
  about?: Target;
  after: string;
  /** idea：「想一想」里写下的思路；wrong：答错了；stuck：没思路（回应都插在这一拍之后，然后接着讲）。 */
  mode?: ContinueMode;
  answer?: { given: string; attempt?: number };
}

export default function ClassroomPlayer({
  lesson,
  autoplay = false,
  live,
  onAsk,
  jumpTo,
  onEnd,
  onReach,
  onSpeech,
  active = true,
}: {
  lesson: Lesson;
  autoplay?: boolean;
  live?: LiveStatus;
  /** 返回插进来的拍数（0：老师没有要补的，照常往下讲）。 */
  onAsk?: (request: AskRequest) => Promise<number | void>;
  jumpTo?: { beatId: string; nonce: number } | null;
  /** 讲到最后一拍（end）时调用一次。 */
  onEnd?: () => void;
  /** 播放到了某一拍（开始讲它）：调用方据此不再替换这一拍（增强线）。 */
  onReach?: (beatId: string) => void;
  /** 语音播报同步回调（供外部 TTS 驱动使用）。 */
  onSpeech?: (cue: SpeechCue | null) => void;
  /** false 时时钟停走（课堂被收起、切回对话时）。 */
  active?: boolean;
}) {
  // 先按书写顺序排版，再带上页码重排时间轴（翻页、回看前页都要留时间）。
  const basePlan = useMemo(() => planLesson(lesson), [lesson]);
  const pending = !!live && !live.complete;
  const [measured, setMeasured] = useState<Measured>({});
  const unmeasured = useMemo(
    () => basePlan.items.filter((item) => item.kind !== 'figure' && measured[item.id]?.text !== item.text),
    [basePlan, measured],
  );
  const onMeasured = useCallback((m: Measured) => setMeasured((prev) => ({ ...prev, ...m })), []);
  // 第一次量完才排版；之后新来的项在量好之前先按默认尺寸占位（它们通常还没讲到）。
  const measures = Object.keys(measured).length ? measured : null;
  const [speed, setSpeed] = useState(1);
  const [theme, setTheme] = useState<ThemeId>('board');
  const [userPage, setUserPage] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ cx: PAGE_W / 2, cy: PAGE_H / 2 });
  const [dragging, setDragging] = useState(false);
  const [ask, setAsk] = useState<{ about?: string; reply?: string; busy?: boolean } | null>(null);
  const [inputValue, setInputValue] = useState('');
  const noise = useMemo(makeNoise, []);

  const layout: BoardLayout | null = useMemo(() => {
    if (!measures) return null;
    const all: Record<string, Measure> = { ...measures };
    for (const item of basePlan.items) {
      if (item.kind === 'figure') all[item.id] = figureMeasure(figureAspect(basePlan.figures[item.figure]), item.size);
    }
    return layoutBoard(basePlan.items, all);
  }, [measures, basePlan]);
  const plan = useMemo(
    () => (layout ? planLesson(lesson, (id) => layout.boxes[id]?.page) : basePlan),
    [basePlan, layout, lesson],
  );
  // 增强线：讲解第一拍前稍等；等满 ENHANCE_HOLD_MS 就不再等。
  const [holdExpired, setHoldExpired] = useState(false);
  const hold = pending && !!live?.enhancing && !holdExpired;
  const reducer = useMemo(() => makeReducer(plan, pending, hold), [plan, pending, hold]);
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const holding = hold && state.mode === 'buffering';
  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setHoldExpired(true), ENHANCE_HOLD_MS);
    return () => clearTimeout(timer);
  }, [holding]);

  const snapshot = useMemo(
    () => snapshotAt(plan, state.cursor, { studentParams: state.studentParams, liveParam: state.liveParam }),
    [plan, state.cursor, state.studentParams, state.liveParam],
  );

  useEffect(() => {
    if (autoplay && layout && state.mode === 'idle') dispatch({ type: 'start' });
  }, [autoplay, layout, state.mode]);

  const onReachRef = useRef(onReach);
  onReachRef.current = onReach;
  const reachedId = state.mode === 'idle' ? undefined : lesson.beats[state.cursor.beat]?.id;
  useEffect(() => {
    if (reachedId) onReachRef.current?.(reachedId);
  }, [reachedId]);

  const ended = state.mode === 'ended';
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  useEffect(() => {
    if (ended) onEndRef.current?.();
  }, [ended]);

  // 回答到了：收起提问框，镜头回到老师，从回答的第一拍讲起。
  const beatsRef = useRef(lesson.beats);
  beatsRef.current = lesson.beats;
  useEffect(() => {
    if (!jumpTo) return;
    const index = beatsRef.current.findIndex((b) => b.id === jumpTo.beatId);
    if (index < 0) return;
    setAsk(null);
    setUserPage(null);
    setZoom(1);
    setPan({ cx: PAGE_W / 2, cy: PAGE_H / 2 });
    dispatch({ type: 'jump', beat: index });
  }, [jumpTo]);

  // 时钟：只在讲或念反馈时走。
  const running = active && (state.mode === 'playing' || state.mode === 'aside' || state.mode === 'buffering') && !state.paused && !ask;
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // 掉帧时按真实时间追上；只有切走标签页这类长停顿才不补。
      const dt = Math.min(1000, now - last) * speed;
      last = now;
      dispatch({ type: 'tick', dt });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, speed]);

  const beat = lesson.beats[Math.min(state.cursor.beat, lesson.beats.length - 1)];
  const timeline = plan.timelines[Math.min(state.cursor.beat, plan.timelines.length - 1)];

  const onSpeechRef = useRef(onSpeech);
  onSpeechRef.current = onSpeech;
  const speechKey = state.mode === 'playing' && beat && timeline
    ? `${lesson.id}:${beat.id}`
    : state.mode === 'aside' && state.aside
      ? `${lesson.id}:${beat?.id ?? state.cursor.beat}:aside:${state.aside.text}`
      : '';
  const speechText = state.mode === 'playing' && timeline
    ? timeline.spoken.text
    : state.mode === 'aside' && state.aside
      ? state.aside.text
      : '';
  useEffect(() => {
    if (!speechKey || !speechText) {
      onSpeechRef.current?.(null);
      return;
    }
    onSpeechRef.current?.({ key: speechKey, text: speechText, rate: speed, playing: running });
  }, [speechKey, speechText, speed, running]);
  const teacherPage = layout?.boxes[snapshot.focusItem]?.page ?? 0;
  // 已经写过的页，加上老师正要去写的那一页（镜头先动身，落笔前就要翻过去）。
  const writtenPages = layout
    ? Math.max(teacherPage, ...Object.entries(snapshot.items).filter(([, p]) => p > 0).map(([id]) => layout.boxes[id]?.page ?? 0)) + 1
    : 1;
  const viewPage = Math.min(userPage ?? teacherPage, writtenPages - 1);
  const following = userPage === null && zoom === 1;
  const camera: Camera = { page: viewPage, zoom, cx: zoom === 1 ? PAGE_W / 2 : pan.cx, cy: zoom === 1 ? PAGE_H / 2 : pan.cy };

  const goPage = (page: number) => {
    const next = Math.max(0, Math.min(writtenPages - 1, page));
    setUserPage(next === teacherPage && zoom === 1 ? null : next);
  };
  const follow = () => {
    setUserPage(null);
    setZoom(1);
    setPan({ cx: PAGE_W / 2, cy: PAGE_H / 2 });
  };
  const changeZoom = (delta: number) => {
    setZoom((z) => {
      const next = Math.max(1, Math.min(2.5, Math.round((z + delta) * 100) / 100));
      if (next === 1) setPan({ cx: PAGE_W / 2, cy: PAGE_H / 2 });
      return next;
    });
  };

  // 键盘：上下翻页，空格暂停。处理函数每帧都会变，监听只挂一次。
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); goPage(viewPage + 1); }
    if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); goPage(viewPage - 1); }
    if (e.key === ' ') { e.preventDefault(); dispatch({ type: 'pause' }); }
  };
  useEffect(() => {
    if (!active) return;
    const listener = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [active]);

  // 滚轮翻页（Ctrl/⌘ + 滚轮缩放）；拖动：未缩放时上下滑翻页，缩放后平移。
  const wheel = useRef({ acc: 0, until: 0 });
  const onWheel = (e: ReactWheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      changeZoom(e.deltaY < 0 ? 0.15 : -0.15);
      return;
    }
    const now = performance.now();
    if (now < wheel.current.until) return;
    wheel.current.acc += e.deltaY;
    if (Math.abs(wheel.current.acc) > 70) {
      goPage(viewPage + (wheel.current.acc > 0 ? 1 : -1));
      wheel.current = { acc: 0, until: now + 650 };
    }
  };
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const onPointerDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, textarea')) return;
    drag.current = { x: e.clientX, y: e.clientY, cx: camera.cx, cy: camera.cy, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || zoom === 1) return;
    const k = (e.currentTarget as HTMLElement).clientWidth / PAGE_W / zoom || 1;
    d.moved = true;
    setDragging(true);
    setUserPage(viewPage);
    setPan({ cx: d.cx - (e.clientX - d.x) / k, cy: d.cy - (e.clientY - d.y) / k });
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (!d || zoom !== 1) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) > 70) goPage(viewPage + (dy < 0 ? 1 : -1));
  };

  // 答错、不会：把作答交给老师，诊断错因、必要时补前置知识再问一次（同一步第二次答错就讲透）；
  // 「想一想」没思路：老师给一个台阶。回应插在这一拍之后；没接模型或失败就照常往下讲。
  const misses = useRef<Record<string, number>>({});
  const answer = (a: Answer, feedback?: { text: string; tone: Aside['tone'] }, given?: string) => {
    dispatch({ type: 'answer', answer: a, feedback });
    const i = beat.interaction;
    if (!onAsk) return;
    if (i.kind === 'predict' && a === 'unsure') {
      void onAsk({ question: '没思路', after: beat.id, mode: 'stuck' }).catch(() => undefined);
      return;
    }
    if (i.kind !== 'choice' && i.kind !== 'input') return;
    const wrong = a === 'unsure' || (i.kind === 'choice' && typeof a === 'number' && a !== i.answer) || (i.kind === 'input' && feedback?.tone === 'wrong');
    if (!wrong) return;
    const said = a === 'unsure' ? '不会' : i.kind === 'choice' && typeof a === 'number' ? i.options[a] : given ?? '';
    const key = i.step ?? beat.id;
    const attempt = (misses.current[key] = (misses.current[key] ?? 0) + 1);
    void onAsk({ question: `答错：${said}`, after: beat.id, mode: 'wrong', answer: { given: said, attempt } }).catch(() => undefined);
  };
  // 「想一想」里写下的想法交给老师：回应插在这一拍之后，到了就跳过去；没接模型或失败就照常往下讲。
  const shareIdea = async (text: string) => {
    if (!onAsk || isAcknowledgement(text)) {
      answer('done');
      return;
    }
    try {
      const added = await onAsk({ question: text, after: beat.id, mode: 'idea' });
      if (added === 0) answer('done');
    } catch {
      answer('done', { text: '想法没送到老师那里，我们接着往下讲。', tone: 'info' });
    }
  };
  const part = useMemo(() => {
    let current: string | null = null;
    for (const b of lesson.beats.slice(0, state.cursor.beat + 1)) {
      for (const a of b.actions) if (a.op === 'write' && a.item.kind === 'heading') current = partOfHeading(a.item.text) ?? current;
    }
    return current;
  }, [lesson.beats, state.cursor.beat]);
  const interaction = beat.interaction;
  const answered = state.answers[beat.id];
  const showCard = state.mode === 'waiting' || (state.mode === 'aside' && state.aside?.beat === state.cursor.beat) || state.mode === 'ended';

  const subBoxRef = useRef<HTMLDivElement>(null);
  const subCaretRef = useRef<HTMLSpanElement>(null);
  const subtitle = state.mode === 'aside' && state.aside
    ? { text: state.aside.text, spoken: spokenCharsAt(estimateCharTimes(state.aside.text), state.aside.t), tone: state.aside.tone }
    : state.mode === 'buffering'
      ? { text: live?.status ?? '老师在想下一步怎么讲…', spoken: 0, tone: 'wait' as const }
      : { text: timeline.spoken.text, spoken: spokenCharsAt(timeline.charTimes, state.cursor.t), tone: 'info' as const };

  // Keep the currently spoken words inside the 2-line subtitle window.
  useLayoutEffect(() => {
    const box = subBoxRef.current;
    const caret = subCaretRef.current;
    if (!box || !caret) return;
    const lineH = parseFloat(getComputedStyle(box).lineHeight) || 30;
    const targetTop = Math.max(0, caret.offsetTop - lineH);
    if (Math.abs(box.scrollTop - targetTop) > 2) box.scrollTop = targetTop;
  }, [subtitle.text, subtitle.spoken]);

  return (
    <div className="bb-root" data-theme={theme} style={{ ['--bb-noise' as string]: noise ? `url(${noise})` : 'none' }}>
      <div
        className="bb-main"
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { drag.current = null; setDragging(false); }}
      >
        {layout ? (
          <BoardView
            plan={plan}
            layout={layout}
            snapshot={snapshot}
            camera={camera}
            visiblePages={writtenPages}
            dragging={dragging}
            onItemClick={onAsk ? (id) => { if (!drag.current?.moved) setAsk({ about: id }); } : undefined}
          />
        ) : (
          <div className="bb-loading">正在摆好黑板…</div>
        )}

        <nav className="bb-rail" aria-label="黑板页">
          {Array.from({ length: writtenPages }, (_, page) => (
            <button
              key={page}
              type="button"
              className={`bb-rail-dot${page === viewPage ? ' is-view' : ''}${page === teacherPage ? ' is-teacher' : ''}`}
              title={`第 ${page + 1} 页${page === teacherPage ? '（老师在这里）' : ''}`}
              onClick={() => goPage(page)}
            />
          ))}
        </nav>

        {!following && state.mode !== 'idle' && (
          <button type="button" className="bb-follow" onClick={follow}>回到老师 ↩</button>
        )}

        {state.mode === 'idle' && layout && (
          <div className="bb-start">
            <div className="bb-start-title">{lesson.title}</div>
            <button type="button" onClick={() => dispatch({ type: 'start' })}>▶ 开始上课</button>
            <div className="bb-start-hint">滚轮 / 上下滑动翻页 · 空格暂停 · 点黑板上的任意一处可以提问</div>
          </div>
        )}
      </div>

      <div className="bb-dock">
        <div className="bb-card-slot">
        {showCard && (
          <InteractionCard
            key={beat.id}
            beatIndex={state.cursor.beat}
            interaction={state.mode === 'ended' ? { kind: 'end' } : interaction}
            answered={answered}
            liveParam={state.liveParam ?? snapshot.figures[interaction.kind === 'play' ? interaction.figure : '']?.params[interaction.kind === 'play' ? interaction.param : ''] ?? 0}
            plan={plan}
            inputValue={inputValue}
            setInputValue={setInputValue}
            onAnswer={answer}
            onIdea={shareIdea}
            onAgain={() => dispatch({ type: 'replay' })}
            onAsk={onAsk ? () => setAsk({}) : undefined}
            onLiveParam={(value) => dispatch({ type: 'live_param', value })}
            onRestart={() => { follow(); dispatch({ type: 'restart' }); }}
          />
        )}
        </div>

        <div ref={subBoxRef} className={`bb-subtitle is-${subtitle.tone}`} aria-live="polite">
          <span className="is-spoken">{subtitle.text.slice(0, subtitle.spoken)}</span>
          <span ref={subCaretRef} className="bb-sub-caret" />
          <span className="is-unspoken">{subtitle.text.slice(subtitle.spoken)}</span>
        </div>

        <div className="bb-controls">
          <button type="button" onClick={() => dispatch({ type: 'jump', beat: state.cursor.beat - 1 })} disabled={state.cursor.beat === 0} title="上一拍">⏮</button>
          <button type="button" className="bb-play" onClick={() => (state.mode === 'idle' ? dispatch({ type: 'start' }) : dispatch({ type: 'pause' }))} title="暂停 / 继续（空格）">
            {state.mode === 'idle' || state.paused ? '▶' : '❚❚'}
          </button>
          <button type="button" onClick={() => dispatch({ type: 'replay' })} disabled={state.mode === 'idle'} title="重讲这一拍">↺ 重讲</button>
          <button type="button" onClick={() => dispatch({ type: 'jump', beat: state.cursor.beat + 1 })} disabled={state.cursor.beat >= lesson.beats.length - 1} title="下一拍">⏭</button>
          <button type="button" onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])} title="语速">{speed}×</button>
          <span className="bb-progress">
            {part && <strong className="bb-part">第（{part}）问</strong>}
            第 {state.cursor.beat + 1} / {lesson.beats.length}{pending ? '+' : ''} 拍
          </span>
          {onAsk && (
            <button type="button" className="bb-hand" onClick={() => setAsk({})} disabled={state.mode === 'idle'} title="举手提问">✋ 举手</button>
          )}
          <span className="bb-tools">
            <button type="button" onClick={() => changeZoom(-0.25)} disabled={zoom <= 1} title="缩小（Ctrl/⌘ + 滚轮）">－</button>
            <span className="bb-zoom">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => changeZoom(0.25)} disabled={zoom >= 2.5} title="放大（Ctrl/⌘ + 滚轮）">＋</button>
            <button
              type="button"
              title="黑板亮度"
              onClick={() => setTheme((t) => THEMES[(THEMES.findIndex((x) => x.id === t) + 1) % THEMES.length].id)}
            >
              ☀ {THEMES.find((x) => x.id === theme)?.label}
            </button>
          </span>
        </div>
      </div>

      {ask && (
        <AskPanel
          about={ask.about ? plan.items.find((i) => i.id === ask.about) : undefined}
          reply={ask.reply}
          busy={ask.busy}
          onSend={async (question) => {
            if (!onAsk) {
              setAsk({ ...ask, reply: '（样板课）这里不接模型。去「真实题目 · 整课」里举手，老师会插进来回答，讲完再接着讲。' });
              return;
            }
            // 讲到一半、或者题还没答就举手：回答插在这一拍前面，答完从这一拍开头重讲、题再出一次；
            // 这一拍已经讲完答完：插在它后面。
            const i = Math.min(state.cursor.beat, lesson.beats.length - 1);
            const current = lesson.beats[i];
            const midBeat = state.mode === 'playing' && state.cursor.t > 0;
            const openQuestion = state.mode === 'waiting' && ANSWERING_KINDS.has(current.interaction.kind) && !(current.id in state.answers);
            const after = lesson.beats[(midBeat || openQuestion) && i > 0 ? i - 1 : i].id;
            setAsk({ ...ask, busy: true });
            try {
              await onAsk({ question, about: ask.about ? { item: ask.about } : undefined, after });
            } catch (error) {
              setAsk((a) => a && { ...a, busy: false, reply: `没问成：${error instanceof Error ? error.message : String(error)}` });
            }
          }}
          onClose={() => setAsk(null)}
        />
      )}

      {active && unmeasured.length > 0 && <Measurer items={unmeasured} onMeasured={onMeasured} />}
    </div>
  );
}

function InteractionCard({
  beatIndex,
  interaction,
  answered,
  liveParam,
  plan,
  inputValue,
  setInputValue,
  onAnswer,
  onIdea,
  onAgain,
  onAsk,
  onLiveParam,
  onRestart,
}: {
  beatIndex: number;
  interaction: Interaction;
  answered: Answer | undefined;
  liveParam: number;
  plan: LessonPlan;
  inputValue: string;
  setInputValue: (v: string) => void;
  onAnswer: (a: Answer, feedback?: { text: string; tone: 'right' | 'wrong' | 'info' }, given?: string) => void;
  onIdea: (text: string) => Promise<void>;
  onAgain: () => void;
  onAsk?: () => void;
  onLiveParam: (v: number) => void;
  onRestart: () => void;
}) {
  const locked = answered !== undefined;
  switch (interaction.kind) {
    case 'check':
      return (
        <div className="bb-card">
          <div className="bb-card-prompt">{CHECK_PROMPTS[beatIndex % CHECK_PROMPTS.length]}</div>
          <div className="bb-card-actions">
            <button type="button" className="is-primary" onClick={() => onAnswer('done')}>明白了</button>
            <button type="button" onClick={onAgain}>再讲一遍</button>
            {onAsk && <button type="button" onClick={onAsk}>我有问题</button>}
          </div>
        </div>
      );
    case 'choice':
      return (
        <div className="bb-card">
          <div className="bb-card-prompt"><Rich text={interaction.prompt} /></div>
          <div className="bb-card-options">
            {interaction.options.map((opt, i) => {
              const verdict = !locked ? '' : i === interaction.answer ? ' is-right' : answered === i ? ' is-wrong' : '';
              return (
                <button
                  key={i}
                  type="button"
                  className={`bb-option${verdict}`}
                  disabled={locked}
                  onClick={() => onAnswer(i, { text: interaction.feedback[i] ?? '', tone: i === interaction.answer ? 'right' : 'wrong' })}
                >
                  <span className="bb-option-key">{String.fromCharCode(65 + i)}</span>
                  <Rich text={opt} />
                </button>
              );
            })}
            <button
              type="button"
              className={`bb-option is-unsure${answered === 'unsure' ? ' is-picked' : ''}`}
              disabled={locked}
              onClick={() => onAnswer('unsure', { text: interaction.unsure ?? '没关系，我们一起来看。', tone: 'info' })}
            >
              <span className="bb-option-key">?</span>我不确定
            </button>
          </div>
        </div>
      );
    case 'judge':
      return (
        <div className="bb-card">
          <div className="bb-card-prompt"><Rich text={interaction.prompt} /></div>
          <div className="bb-card-actions">
            {([true, false] as const).map((v) => {
              const verdict = !locked ? '' : v === interaction.answer ? ' is-right' : answered === v ? ' is-wrong' : '';
              return (
                <button
                  key={String(v)}
                  type="button"
                  className={`bb-option${verdict}`}
                  disabled={locked}
                  onClick={() => onAnswer(v, v === interaction.answer
                    ? { text: interaction.feedback.right, tone: 'right' }
                    : { text: interaction.feedback.wrong, tone: 'wrong' })}
                >
                  {v ? '对' : '不对'}
                </button>
              );
            })}
          </div>
        </div>
      );
    case 'input':
      return (
        <form
          className="bb-card"
          onSubmit={(e) => {
            e.preventDefault();
            if (locked || !inputValue.trim()) return;
            const right = checkInput(inputValue, interaction);
            onAnswer('done', right ? { text: interaction.feedback.right, tone: 'right' } : { text: interaction.feedback.wrong, tone: 'wrong' }, inputValue.trim());
            setInputValue('');
          }}
        >
          <div className="bb-card-prompt"><Rich text={interaction.prompt} /></div>
          <div className="bb-card-actions">
            <input
              className="bb-input"
              value={inputValue}
              disabled={locked}
              autoFocus
              placeholder="写下你的答案"
              onChange={(e) => setInputValue(e.target.value)}
            />
            {interaction.unit && <span className="bb-unit">{interaction.unit}</span>}
            <button type="submit" className="is-primary" disabled={locked || !inputValue.trim()}>提交</button>
            <button type="button" disabled={locked} onClick={() => onAnswer('unsure', { text: interaction.feedback.wrong, tone: 'info' })}>我不会</button>
          </div>
        </form>
      );
    case 'predict':
      return <PredictCard prompt={interaction.prompt} locked={locked} onAnswer={onAnswer} onIdea={onIdea} />;
    case 'play': {
      const param = plan.figures[interaction.figure]?.params.find((p) => p.id === interaction.param);
      return (
        <div className="bb-card">
          <div className="bb-card-prompt">{interaction.prompt}</div>
          <div className="bb-card-actions">
            <span className="bb-unit">{param?.label ?? ''}</span>
            <input
              type="range"
              className="bb-slider"
              min={param?.min ?? 0}
              max={param?.max ?? 1}
              step={0.01}
              value={liveParam}
              onChange={(e) => onLiveParam(Number(e.target.value))}
            />
            <button type="button" className="is-primary" onClick={() => onAnswer('done')}>继续</button>
          </div>
        </div>
      );
    }
    case 'end':
      return (
        <div className="bb-card is-end">
          <div className="bb-card-prompt">这道题讲完了。</div>
          <div className="bb-card-actions">
            <button type="button" onClick={onRestart}>从头再看一遍</button>
          </div>
        </div>
      );
    default:
      return null;
  }
}

/** 想一想：可以只在心里想（想好了 / 没思路），也可以写下来让老师接着说。 */
function PredictCard({
  prompt,
  locked,
  onAnswer,
  onIdea,
}: {
  prompt: string;
  locked: boolean;
  onAnswer: (a: Answer, feedback?: { text: string; tone: 'right' | 'wrong' | 'info' }) => void;
  onIdea: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const idea = text.trim();
  return (
    <form
      className="bb-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (locked || busy) return;
        if (!idea) { onAnswer('done'); return; }
        setBusy(true);
        void onIdea(idea).finally(() => setBusy(false));
      }}
    >
      <div className="bb-card-prompt"><Rich text={prompt} /></div>
      <div className="bb-card-actions">
        <input
          className="bb-input bb-idea"
          value={text}
          disabled={locked || busy}
          placeholder="写下你的想法（可以不写）"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="is-primary" disabled={locked || busy}>
          {busy ? '老师在看…' : idea ? '说给老师听' : '想好了'}
        </button>
        <button type="button" disabled={locked || busy} onClick={() => onAnswer('unsure', { text: '没关系，我们一起来看。', tone: 'info' })}>没思路，听老师讲</button>
      </div>
    </form>
  );
}

function AskPanel({ about, reply, busy, onSend, onClose }: { about?: AnyItem; reply?: string; busy?: boolean; onSend: (question: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const preview = about && about.kind !== 'figure' ? about.text : about ? '这张图' : '';
  return (
    <div className="bb-ask" role="dialog" aria-label="提问">
      <div className="bb-ask-head">
        <span>✋ 向老师提问</span>
        <button type="button" onClick={onClose} aria-label="关闭">✕</button>
      </div>
      {about && (
        <div className="bb-ask-about">
          关于：<Rich text={preview} />
        </div>
      )}
      {reply ? (
        <div className="bb-ask-reply">{reply}</div>
      ) : busy ? (
        <div className="bb-ask-reply is-wait">老师在想怎么回答…</div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSend(text.trim()); }}>
          <textarea
            autoFocus
            rows={2}
            value={text}
            placeholder={about ? '这一步为什么？这个数从哪来？' : '哪里没听懂？'}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="bb-ask-actions">
            <button type="submit" className="is-primary" disabled={!text.trim()}>发送</button>
          </div>
        </form>
      )}
    </div>
  );
}
