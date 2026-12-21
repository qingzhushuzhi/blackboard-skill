// 课堂播放器：时钟、互动、翻页与镜头。黑板内容一律由 snapshotAt(plan, cursor) 算出。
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
import Icon from '../Icon.tsx';
import { PLAYER, STRINGS, type Locale } from '../i18n.ts';
import { followUpPrompt, type FollowUp } from './follow-up.ts';
import { BoardView, type Camera } from './BoardView.tsx';
import { figureAspect } from './figure.ts';
import { partOfHeading } from './parts.ts';
import { checkInput, isAcknowledgement } from './student-input.ts';

import { COLUMN_W, figureMeasure, layoutBoard, type BoardLayout, type Measure } from './layout.ts';
import { richHtml } from './rich.ts';
import { planLesson, snapshotAt, type Cursor, type LessonPlan } from './snapshot.ts';
import { asideDuration, estimateCharTimes, spokenCharsAt } from './timeline.ts';
import type { AnyItem, Interaction, Lesson } from './types.ts';

export interface SpeechCue {
  key: string;
  text: string;
  rate: number;
  playing: boolean;
}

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
  replay: number;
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
  replay: 0,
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
        return { ...s, replay: s.replay + 1, cursor: { ...s.cursor, t: 0 }, mode: 'playing', aside: null, paused: false };
      case 'jump': {
        const beat = Math.max(0, Math.min(beats.length - 1, action.beat));
        return { ...s, replay: s.replay + 1, cursor: { beat, t: 0 }, mode: 'playing', aside: null, liveParam: null, paused: false };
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

const SPEEDS = [0.75, 1, 1.25, 1.5, 2, 3];
const THEMES = ['board', 'dim', 'light'] as const;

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

export default function ClassroomPlayer({
  lesson,
  autoplay = false,
  live,
  locale = 'zh-CN',
  port = 4321,
  jumpTo,
  onEnd,
  onReach,
  onSpeech,
  active = true,
}: {
  lesson: Lesson;
  autoplay?: boolean;
  live?: LiveStatus;
  locale?: Locale;
  port?: number;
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
  const ui = PLAYER[locale];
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
  const [theme, setTheme] = useState(0);
  const [userPage, setUserPage] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const media = useMemo(() => window.matchMedia('(max-width: 680px) and (orientation: portrait)'), []);
  const [portrait, setPortrait] = useState(media.matches);
  useEffect(() => {
    const resize = () => {
      setPortrait(media.matches);
      setUserPage(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    };
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [media]);
  const [dragging, setDragging] = useState(false);
  const [ask, setAsk] = useState<FollowUp | null>(null);
  const noise = useMemo(makeNoise, []);

  const layout: BoardLayout | null = useMemo(() => {
    if (!measures) return null;
    const all: Record<string, Measure> = { ...measures };
    for (const item of basePlan.items) {
      if (item.kind === 'figure') all[item.id] = figureMeasure(figureAspect(basePlan.figures[item.figure]), item.size);
    }
    return layoutBoard(basePlan.items, all, portrait);
  }, [measures, basePlan, portrait]);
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
    setPan({ x: 0, y: 0 });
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
    ? `${lesson.id}:${beat.id}:${state.replay}`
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
  const camera: Camera = { page: viewPage, zoom, cx: (layout?.width ?? 0) / 2 + pan.x, cy: (layout?.height ?? 0) / 2 + pan.y };

  const goPage = (page: number) => {
    const next = Math.max(0, Math.min(writtenPages - 1, page));
    setUserPage(next === teacherPage && zoom === 1 ? null : next);
  };
  const follow = () => {
    setUserPage(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };
  const changeZoom = (delta: number) => {
    const next = Math.max(1, Math.min(2.5, Math.round((zoom + delta) * 100) / 100));
    if (next === 1) setPan({ x: 0, y: 0 });
    setZoom(next);
  };

  const waiting = state.mode === 'waiting';
  const togglePlayback = () => {
    if (waiting) return;
    if (ended) { follow(); dispatch({ type: 'restart' }); }
    else if (state.mode === 'idle') dispatch({ type: 'start' });
    else dispatch({ type: 'pause' });
  };
  const playLabel = state.mode === 'idle' ? ui.begin : ended ? ui.restart : state.paused || waiting ? ui.resume : ui.pause;
  const jump = (index: number) => {
    follow();
    dispatch({ type: 'jump', beat: index });
  };

  // 键盘：上下翻页，空格暂停。处理函数每帧都会变，监听只挂一次。
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (ask || target?.closest('input, textarea, select, [contenteditable], dialog')) return;
    if (e.key === ' ' && target?.closest('button')?.matches(':focus-visible')) return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); goPage(viewPage + 1); }
    if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); goPage(viewPage - 1); }
    if (e.key === ' ' && !e.repeat) { e.preventDefault(); togglePlayback(); }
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
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const moved = useRef(false);
  const onPointerDown = (e: ReactPointerEvent) => {
    moved.current = false;
    if ((e.target as HTMLElement).closest('button, input, textarea')) return;
    drag.current = { x: e.clientX, y: e.clientY, cx: pan.x, cy: pan.y };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) moved.current = true;
    if (zoom === 1 || !moved.current) return;
    if (!layout) return;
    const stage = e.currentTarget;
    const k = Math.min(stage.clientWidth / layout.width, stage.clientHeight / layout.height) * 0.94 * zoom || 1;
    setDragging(true);
    setUserPage(viewPage);
    setPan({ x: d.cx - (e.clientX - d.x) / k, y: d.cy - (e.clientY - d.y) / k });
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (!d || zoom !== 1) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) > 70) goPage(viewPage + (dy < 0 ? 1 : -1));
  };

  const answer = (answer: Answer, feedback?: { text: string; tone: Aside['tone'] }) =>
    dispatch({ type: 'answer', answer, feedback });
  const shareIdea = (text: string) => {
    if (isAcknowledgement(text)) answer('done');
    else setAsk({ idea: text });
  };
  const part = useMemo(() => {
    let current: string | null = null;
    for (const b of lesson.beats.slice(0, state.cursor.beat + 1)) {
      for (const a of b.actions) if (a.op === 'write' && a.item.kind === 'heading') current = partOfHeading(a.item.text) ?? current;
    }
    return current;
  }, [lesson.beats, state.cursor.beat]);
  const interaction = beat.interaction;
  // A revisited question must accept another answer. Only lock during feedback.
  const answered = state.mode === 'aside' ? state.answers[beat.id] : undefined;
  const showCard = state.mode === 'waiting' || (state.mode === 'aside' && state.aside?.beat === state.cursor.beat) || state.mode === 'ended';

  const subBoxRef = useRef<HTMLDivElement>(null);
  const subCaretRef = useRef<HTMLSpanElement>(null);
  const subtitle = state.mode === 'aside' && state.aside
    ? { text: state.aside.text, spoken: spokenCharsAt(estimateCharTimes(state.aside.text), state.aside.t), tone: state.aside.tone }
    : state.mode === 'buffering'
      ? { text: live?.status ?? ui.thinking, spoken: 0, tone: 'wait' as const }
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
    <div className="bb-root" data-theme={THEMES[theme]} style={{ ['--bb-noise' as string]: noise ? `url(${noise})` : 'none' }}>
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
            onItemClick={(id) => {
              if (!moved.current) setAsk({ about: plan.items.find((item) => item.id === id) });
            }}
          />
        ) : (
          <div className="bb-loading">{ui.loading}</div>
        )}

        {writtenPages > 1 && <nav className="bb-rail" aria-label={ui.page}>
          {Array.from({ length: writtenPages }, (_, page) => (
            <button
              key={page}
              type="button"
              className={`bb-rail-dot${page === viewPage ? ' is-view' : ''}${page === teacherPage ? ' is-teacher' : ''}`}
              title={`${ui.page} ${page + 1}`}
              onClick={() => goPage(page)}
            />
          ))}
        </nav>}

        {!following && state.mode !== 'idle' && (
          <button type="button" className="bb-follow" onClick={follow}>{ui.follow} ↩</button>
        )}

        {state.mode === 'idle' && layout && (
          <div className="bb-start">
            <div className="bb-start-title">{lesson.title}</div>
            <Rich className="bb-start-problem" text={lesson.problem} />
            <button type="button" onClick={togglePlayback}><Icon name="play" />{ui.begin}</button>
            <div className="bb-start-hint">{ui.hint}</div>
          </div>
        )}
      </div>

      <div className={`bb-dock${state.mode === 'idle' ? ' is-idle' : ''}`}>
        <div className="bb-card-slot">
        {showCard && (
          <InteractionCard
            key={beat.id}
            beatIndex={state.cursor.beat}
            interaction={state.mode === 'ended' ? { kind: 'end' } : interaction}
            answered={answered}
            liveParam={state.liveParam ?? snapshot.figures[interaction.kind === 'play' ? interaction.figure : '']?.params[interaction.kind === 'play' ? interaction.param : ''] ?? 0}
            plan={plan}
            ui={ui}
            onAnswer={answer}
            onIdea={shareIdea}
            onAgain={() => dispatch({ type: 'replay' })}
            onAsk={() => setAsk({})}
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

        <div className="bb-transport" onClickCapture={(e) => {
          // Pointer navigation should leave Space available for play/pause.
          if (e.detail > 0) (e.target as Element).closest('button')?.blur();
        }}>
          <nav className="bb-timeline" aria-label={ui.step}>
            {lesson.beats.map((b, i) => (
              <button type="button" key={b.id} onClick={() => jump(i)}
                title={`${i + 1}. ${plan.timelines[i].spoken.text}`}
                className={i < state.cursor.beat || ended ? 'is-past' : ''}
                aria-current={i === state.cursor.beat ? 'step' : undefined} />
            ))}
          </nav>
          <div className="bb-controls">
            <div className="bb-playback">
              <button type="button" onClick={() => jump(state.cursor.beat - 1)} disabled={state.cursor.beat === 0} title={ui.previous}><Icon name="prev" /></button>
              <button type="button" className="bb-play" onClick={togglePlayback} disabled={waiting} title={playLabel}>
                <Icon name={ended ? 'replay' : running ? 'pause' : 'play'} />
              </button>
              <button type="button" onClick={() => jump(state.cursor.beat + 1)} disabled={state.cursor.beat >= lesson.beats.length - 1} title={ui.next}><Icon name="next" /></button>
              <button type="button" onClick={() => dispatch({ type: 'replay' })} disabled={state.mode === 'idle'} title={ui.replay}><Icon name="replay" size={16} /><span>{ui.replay}</span></button>
              <button type="button" onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])} title={ui.speed}>{speed}×</button>
            </div>
            <span className="bb-progress">
              {part && <strong className="bb-part">{ui.part.replace('{n}', part)}</strong>}
              {state.cursor.beat + 1} / {lesson.beats.length}{pending ? '+' : ''}
            </span>
            <button type="button" className="bb-hand" onClick={() => setAsk({})} disabled={state.mode === 'idle'} title={ui.ask}>
              <Icon name="hand" />{ui.hand}
            </button>
            <div className="bb-tools">
              <button type="button" onClick={() => changeZoom(-0.25)} disabled={zoom <= 1} title={ui.zoomOut}><Icon name="minus" /></button>
              <span className="bb-zoom">{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => changeZoom(0.25)} disabled={zoom >= 2.5} title={ui.zoomIn}><Icon name="plus" /></button>
              <button type="button" title={ui.theme} onClick={() => setTheme((t) => (t + 1) % THEMES.length)}>
                <Icon name="sun" />{ui.themes[theme]}
              </button>
            </div>
          </div>
        </div>
      </div>

      {ask && (
        <AskPanel request={ask} lesson={lesson} index={state.cursor.beat} locale={locale} port={port}
          onClose={() => setAsk(null)} />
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
  ui,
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
  ui: typeof PLAYER[Locale];
  onAnswer: (a: Answer, feedback?: { text: string; tone: 'right' | 'wrong' | 'info' }) => void;
  onIdea: (text: string) => void;
  onAgain: () => void;
  onAsk?: () => void;
  onLiveParam: (v: number) => void;
  onRestart: () => void;
}) {
  const [inputValue, setInputValue] = useState('');
  const locked = answered !== undefined;
  switch (interaction.kind) {
    case 'check':
      return (
        <div className="bb-card">
          <div className="bb-card-prompt">{ui.check[beatIndex % ui.check.length]}</div>
          <div className="bb-card-actions">
            <button type="button" className="is-primary" onClick={() => onAnswer('done')}>{ui.gotIt}</button>
            <button type="button" onClick={onAgain}>{ui.again}</button>
            {onAsk && <button type="button" onClick={onAsk}>{ui.ask}</button>}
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
              onClick={() => onAnswer('unsure', { text: interaction.unsure ?? ui.fine, tone: 'info' })}
            >
              <span className="bb-option-key">?</span>{ui.unsure}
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
                  {v ? ui.yes : ui.no}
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
            onAnswer('done', right ? { text: interaction.feedback.right, tone: 'right' } : { text: interaction.feedback.wrong, tone: 'wrong' });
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
              placeholder={ui.input}
              onChange={(e) => setInputValue(e.target.value)}
            />
            {interaction.unit && <span className="bb-unit">{interaction.unit}</span>}
            <button type="submit" className="is-primary" disabled={locked || !inputValue.trim()}>{ui.submit}</button>
            <button type="button" disabled={locked} onClick={() => onAnswer('unsure', { text: interaction.feedback.wrong, tone: 'info' })}>{ui.skip}</button>
          </div>
        </form>
      );
    case 'predict':
      return <PredictCard ui={ui} prompt={interaction.prompt} locked={locked} onAnswer={onAnswer} onIdea={onIdea} />;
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
              aria-label={param?.label ?? interaction.prompt}
              min={param?.min ?? 0}
              max={param?.max ?? 1}
              step={0.01}
              value={liveParam}
              onChange={(e) => onLiveParam(Number(e.target.value))}
            />
            <button type="button" className="is-primary" onClick={() => onAnswer('done')}>{ui.resume}</button>
          </div>
        </div>
      );
    }
    case 'end':
      return (
        <div className="bb-card is-end">
          <div className="bb-card-prompt">{ui.end}</div>
          <div className="bb-card-actions">
            <button type="button" onClick={onRestart}>{ui.restart}</button>
          </div>
        </div>
      );
    default:
      return null;
  }
}

/** 想一想：可以只在心里想（想好了 / 没思路），也可以写下来让老师接着说。 */
function PredictCard({
  ui,
  prompt,
  locked,
  onAnswer,
  onIdea,
}: {
  ui: typeof PLAYER[Locale];
  prompt: string;
  locked: boolean;
  onAnswer: (a: Answer, feedback?: { text: string; tone: 'right' | 'wrong' | 'info' }) => void;
  onIdea: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const idea = text.trim();
  return (
    <form
      className="bb-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (locked) return;
        if (!idea) { onAnswer('done'); return; }
        onIdea(idea);
      }}
    >
      <div className="bb-card-prompt"><Rich text={prompt} /></div>
      <div className="bb-card-actions">
        <input
          className="bb-input bb-idea"
          value={text}
          disabled={locked}
          placeholder={ui.idea}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="is-primary" disabled={locked}>
          {idea ? ui.share : ui.done}
        </button>
        <button type="button" disabled={locked} onClick={() => onAnswer('unsure', { text: ui.fine, tone: 'info' })}>{ui.stuck}</button>
      </div>
    </form>
  );
}

function AskPanel({ request, lesson, index, locale, port, onClose }: {
  request: FollowUp;
  lesson: Lesson;
  index: number;
  locale: Locale;
  port: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(request.idea ?? '');
  const [copied, setCopied] = useState<string | null>(null);
  const [fallback, setFallback] = useState('');
  const ui = PLAYER[locale];
  const t = STRINGS[locale];
  const item = request.about;
  const title = request.idea ? ui.share : ui.ask;
  const preview = !item || item.kind === 'problem' ? lesson.problem : item.kind === 'figure' ? ui.figure : item.text;

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('textarea')?.focus();
    return () => el.close();
  }, []);

  const copy = async () => {
    const prompt = followUpPrompt(lesson, index, request, text, port);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(text);
      setFallback('');
    } catch {
      setFallback(prompt);
    }
  };

  return (
    <dialog ref={dialog} className="bb-ask" aria-label={title} onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void copy(); }}>
        <div className="bb-ask-head">
          <Icon name="hand" size={22} />{title}
          <button type="button" onClick={onClose} aria-label={t.close}><Icon name="close" /></button>
        </div>
        <div className="bb-ask-about"><Rich text={preview} /></div>
        <textarea rows={3} value={text} placeholder={ui.placeholder} aria-label={title}
          onChange={(e) => { setText(e.target.value); setFallback(''); setCopied(null); }} />
        <p role="status" className={copied === text ? 'is-copied' : ''}>
          {fallback ? ui.fallback : copied === text ? t.copied : t.raiseHandDesc}
        </p>
        {fallback && (
          <textarea rows={5} readOnly value={fallback} aria-label={ui.context} onFocus={(e) => e.target.select()} />
        )}
        <div className="bb-ask-actions">
          <button type="button" onClick={onClose}>{t.close}</button>
          <button type="submit" className="is-primary" disabled={!text.trim()}><Icon name="copy" />{t.copyPrompt}</button>
        </div>
      </form>
    </dialog>
  );
}
