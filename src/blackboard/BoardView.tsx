// 黑板：横版页上下排列（上滑看下一页），板书项按排版绝对定位，粉笔批注画在每页的 SVG 覆盖层上。
import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { elementBox, evaluateFigure, figureBounds, figureTransform } from './figure.ts';
import { FigureView } from './FigureView.tsx';
import { COLUMN_W, type BoardLayout, type ItemBox } from './layout.ts';
import { richHtml, SPAN_CLASS, spanIdOf } from './rich.ts';
import {
  hashSeed,
  sketchArrow,
  sketchBox,
  sketchCheck,
  sketchCross,
  sketchEllipse,
  sketchUnderline,
  sketchWave,
  type Rect,
} from './sketch.ts';
import type { LessonPlan, MarkState, Snapshot } from './snapshot.ts';
import type { AnyItem, Chalk, Target } from './types.ts';

export const PAGE_GAP = 72;

export interface Camera {
  page: number;
  zoom: number;
  /** 镜头中心（页内逻辑坐标）。 */
  cx: number;
  cy: number;
}

type SpanRects = Record<string, Record<string, Rect>>;

const chalkVar = (c: Chalk) => `var(--bb-${c})`;

function itemClass(item: AnyItem): string {
  const tone = item.kind === 'line' && item.tone === 'key' ? ' is-key' : '';
  return `bb-item bb-${item.kind}${tone}`;
}

function itemText(item: AnyItem): string {
  return item.kind === 'figure' ? '' : item.text;
}

/** 书写效果：单行从左往右擦出，多行从上往下。 */
function revealStyle(progress: number, multiline: boolean): CSSProperties {
  if (progress >= 1) return {};
  const edge = progress * 100;
  const mask = multiline
    ? `linear-gradient(180deg, #000 ${edge}%, transparent ${Math.min(100, edge + 6)}%)`
    : `linear-gradient(90deg, #000 ${edge}%, transparent ${Math.min(100, edge + 4)}%)`;
  return { WebkitMaskImage: mask, maskImage: mask };
}

const ItemContent = memo(function ItemContent({ item }: { item: AnyItem }) {
  const html = useMemo(() => richHtml(itemText(item)), [item]);
  return <div className="bb-item-text" dangerouslySetInnerHTML={{ __html: html }} />;
});

export function BoardView({
  plan,
  layout,
  snapshot,
  camera,
  visiblePages,
  dragging,
  onItemClick,
}: {
  plan: LessonPlan;
  layout: BoardLayout;
  snapshot: Snapshot;
  camera: Camera;
  /** 老师还没写到的页不露出来（仍留在 DOM 里，片段位置要先量好）。 */
  visiblePages: number;
  dragging: boolean;
  onItemClick?: (itemId: string) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [spanRects, setSpanRects] = useState<SpanRects>({});

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setStage({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // 片段的位置只取决于排版与字体，测一次即可（与镜头缩放无关：按页面实际缩放换回逻辑坐标）。
  useLayoutEffect(() => {
    const measure = () => {
      const out: SpanRects = {};
      pageRefs.current.forEach((page) => {
        if (!page) return;
        const pr = page.getBoundingClientRect();
        const k = pr.width / layout.width || 1;
        page.querySelectorAll<HTMLElement>(`[data-item] .${SPAN_CLASS}`).forEach((span) => {
          const itemId = span.closest<HTMLElement>('[data-item]')?.dataset.item;
          const id = spanIdOf(span.className);
          if (!itemId || !id) return;
          const toRect = (r: DOMRect): Rect => ({ x: (r.left - pr.left) / k, y: (r.top - pr.top) / k, w: r.width / k, h: r.height / k });
          // 折行的片段：外接框比字宽，下划线要按行画，否则会画到没有字的地方。
          const lines = [...span.getClientRects()].filter((r) => r.width > 1).map(toRect);
          (out[itemId] ??= {})[id] = { ...toRect(span.getBoundingClientRect()), ...(lines.length > 1 ? { lines } : {}) };
        });
      });
      setSpanRects(out);
    };
    measure();
    void document.fonts?.ready.then(measure);
  }, [layout, stage.w, stage.h]);

  const base = stage.w && stage.h ? Math.min(stage.w / layout.width, stage.h / layout.height) * 0.94 : 0;
  const k = base * camera.zoom;
  const pageTop = (page: number) => page * (layout.height + PAGE_GAP);
  const transform = `translate(${stage.w / 2}px, ${stage.h / 2}px) scale(${k}) translate(${-camera.cx}px, ${-(pageTop(camera.page) + camera.cy)}px)`;

  const boxOf = (id: string): ItemBox | undefined => layout.boxes[id];

  const targetRect = (target: Target): { page: number; rect: Rect } | null => {
    if ('problem' in target) {
      const box = boxOf('problem');
      if (!box) return null;
      const span = spanRects.problem?.[plan.quoteIds[target.problem]];
      return { page: box.page, rect: span ?? box };
    }
    if ('item' in target) {
      const box = boxOf(target.item);
      if (!box) return null;
      const span = target.span ? spanRects[target.item]?.[target.span] : undefined;
      return { page: box.page, rect: span ?? box };
    }
    const itemId = plan.figureItem[target.fig];
    const box = itemId ? boxOf(itemId) : undefined;
    const program = plan.figures[target.fig];
    const state = snapshot.figures[target.fig];
    if (!box || !program || !state) return null;
    const tf = figureTransform(figureBounds(program), box.w, box.h);
    const el = elementBox(program, evaluateFigure(program, state.params), tf, target.el);
    return el ? { page: box.page, rect: { x: box.x + el.x, y: box.y + el.y, w: el.w, h: el.h } } : null;
  };

  return (
    <div className="bb-stage" ref={stageRef}>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
        <defs>
          <filter id="bb-chalk" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="2.4" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          {/* 3D 立体图：WebGL 的线只有 1 像素，先膨胀加粗成粉笔笔画，再加一点粉笔的抖动。 */}
          <filter id="bb-solid-chalk" x="-2%" y="-2%" width="104%" height="104%">
            <feMorphology in="SourceGraphic" operator="dilate" radius="1" result="thick" />
            <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7" result="noise" />
            <feDisplacementMap in="thick" in2="noise" scale="1.8" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      {base > 0 && (
        <div className={`bb-strip${dragging ? ' is-dragging' : ''}`} style={{ transform, width: layout.width }}>
          {Array.from({ length: layout.pages }, (_, page) => (
            <div
              key={page}
              ref={(el) => { pageRefs.current[page] = el; }}
              className={`bb-page${page === camera.page ? ' is-current' : ''}`}
              style={{ top: pageTop(page), width: layout.width, height: layout.height, visibility: page < visiblePages ? 'visible' : 'hidden' }}
            >
              {plan.items.map((item) => {
                const box = layout.boxes[item.id];
                if (!box || box.page !== page) return null;
                const progress = snapshot.items[item.id] ?? 0;
                const multiline = item.kind === 'problem' || box.h / box.scale > 80;
                return (
                  <div
                    key={item.id}
                    data-item={item.id}
                    className={itemClass(item)}
                    style={{
                      left: box.x,
                      top: box.y,
                      width: item.kind === 'figure' ? box.w : item.kind === 'problem' ? COLUMN_W : undefined,
                      height: item.kind === 'figure' ? box.h : undefined,
                      visibility: progress > 0 ? 'visible' : 'hidden',
                      ...(item.kind === 'figure' ? {} : revealStyle(progress, multiline)),
                    }}
                    onClick={progress > 0 && onItemClick ? () => onItemClick(item.id) : undefined}
                  >
                    {item.kind === 'figure' ? (
                      <FigureView program={plan.figures[item.figure]} state={snapshot.figures[item.figure]} width={box.w} height={box.h} />
                    ) : (
                      <div className="bb-item-scale" style={{ transform: box.scale < 1 ? `scale(${box.scale})` : undefined }}>
                        <ItemContent item={item} />
                      </div>
                    )}
                  </div>
                );
              })}
              <Ink page={page} plan={plan} layout={layout} snapshot={snapshot} targetRect={targetRect} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function markPath(mark: MarkState, rect: Rect, seed: number): string {
  switch (mark.style) {
    case 'underline': return (rect.lines ?? [rect]).map((line, i) => sketchUnderline(line, seed + i)).join(' ');
    case 'wave': return (rect.lines ?? [rect]).map((line, i) => sketchWave(line, seed + i)).join(' ');
    case 'circle': return sketchEllipse(rect, seed);
    case 'box': return sketchBox(rect, seed);
    case 'check': return sketchCheck(rect, seed);
    case 'cross': return sketchCross(rect, seed);
    default: return '';
  }
}

function InkStroke({ d, color, progress, faded, width = 4.2 }: { d: string; color: Chalk; progress: number; faded?: boolean; width?: number }) {
  if (!d || progress <= 0) return null;
  return (
    <path
      d={d}
      fill="none"
      stroke={chalkVar(color)}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      pathLength={1}
      strokeDasharray="1"
      strokeDashoffset={1 - progress}
      opacity={faded ? 0.5 : 0.95}
    />
  );
}

function Ink({
  page,
  plan,
  layout,
  snapshot,
  targetRect,
}: {
  page: number;
  plan: LessonPlan;
  layout: BoardLayout;
  snapshot: Snapshot;
  targetRect: (t: Target) => { page: number; rect: Rect } | null;
}) {
  const strokes: JSX.Element[] = [];
  const fills: JSX.Element[] = [];

  // 答案框：随答案写出来一起画上。
  for (const item of plan.items) {
    if (item.kind !== 'answer') continue;
    const box = layout.boxes[item.id];
    const p = snapshot.items[item.id] ?? 0;
    if (!box || box.page !== page || p <= 0) continue;
    strokes.push(<InkStroke key={`ans-${item.id}`} d={sketchBox(box, hashSeed(item.id))} color="green" progress={p} />);
  }

  for (const mark of snapshot.marks) {
    const seed = hashSeed(mark.key);
    if (mark.op === 'mark' && mark.target) {
      const hit = targetRect(mark.target);
      if (!hit || hit.page !== page) continue;
      if (mark.style === 'fill') {
        fills.push(
          <rect key={mark.key} x={hit.rect.x - 6} y={hit.rect.y - 4} width={hit.rect.w + 12} height={hit.rect.h + 8} rx={8}
            fill={chalkVar(mark.color)} opacity={(mark.current ? 0.22 : 0.12) * mark.progress} />,
        );
        continue;
      }
      strokes.push(<InkStroke key={mark.key} d={markPath(mark, hit.rect, seed)} color={mark.color} progress={mark.progress} faded={!mark.current} />);
    } else if (mark.op === 'arrow' && mark.from && mark.to) {
      const a = targetRect(mark.from);
      const b = targetRect(mark.to);
      if (!a || !b) continue;
      if (a.page === b.page) {
        if (a.page !== page) continue;
        const arrow = sketchArrow(a.rect, b.rect, seed);
        strokes.push(<InkStroke key={`${mark.key}-b`} d={arrow.body} color={mark.color} progress={Math.min(1, mark.progress / 0.8)} faded={!mark.current} />);
        strokes.push(<InkStroke key={`${mark.key}-h`} d={arrow.head} color={mark.color} progress={Math.max(0, (mark.progress - 0.8) / 0.2)} faded={!mark.current} />);
      } else {
        // 跨页的两端各圈一下，不画穿页的箭头。
        for (const [end, hit] of [['a', a], ['b', b]] as const) {
          if (hit.page !== page) continue;
          strokes.push(<InkStroke key={`${mark.key}-${end}`} d={sketchEllipse(hit.rect, seed)} color={mark.color} progress={mark.progress} faded={!mark.current} />);
        }
      }
    }
  }

  const pointers = snapshot.points.flatMap((point) => {
    const hit = targetRect(point.target);
    if (!hit || hit.page !== page) return [];
    const p = point.progress;
    const opacity = p < 0.12 ? p / 0.12 : p > 0.8 ? (1 - p) / 0.2 : 1;
    return [
      <circle key={point.key} cx={hit.rect.x + hit.rect.w / 2} cy={hit.rect.y + hit.rect.h / 2} r={22}
        className="bb-pointer" opacity={opacity} />,
    ];
  });

  return (
    <svg className="bb-ink" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`}>
      <g>{fills}</g>
      <g filter="url(#bb-chalk)">{strokes}</g>
      <g>{pointers}</g>
    </svg>
  );
}
