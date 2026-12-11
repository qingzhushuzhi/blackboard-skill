// 粉笔画的图：作图程序求值后用 SVG 手绘笔触渲染。元素的出现、变色、动画都来自快照。
import { memo, useId, useMemo } from 'react';
import {
  evaluateFigure,
  figureBounds,
  figureTransform,
  flapOpacity,
  foldLabelShown,
  isPointObject,
  type FigureGeometry,
  type FigureTransform,
  type Vec,
} from './figure.ts';
import { hashSeed, sketchLine } from './sketch.ts';
import { revealOf, type FigureState } from './snapshot.ts';
import type { Chalk, FigureObject, FigureProgram, LabelDir } from './types.ts';

const CHALKS = new Set<string>(['white', 'yellow', 'pink', 'blue', 'green']);

const LABEL_OFFSET: Record<LabelDir, [number, number]> = {
  n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0],
  ne: [0.75, -0.75], nw: [-0.75, -0.75], se: [0.75, 0.75], sw: [-0.75, 0.75],
};

const chalkVar = (c: Chalk) => `var(--bb-${c})`;

/** 原题图的照片（要会话才拿得到，见 useAuthedImage）；拿不到时画一个虚线框，提示看上方的原图。 */
function Photo({ asset, x, y, w, h, opacity, px, crop }: {
  asset: string;
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number;
  px?: [number, number];
  crop?: [number, number, number, number];
}) {
  const src = /^(https?:|data:|\/)/.test(asset) ? asset : `/api/assets/${encodeURIComponent(asset)}`;
  if (!src) {
    return <rect x={x} y={y} width={w} height={h} fill="none" stroke="var(--bb-white)" strokeDasharray="10 8" opacity={0.5 * opacity} />;
  }
  if (!px || !crop) return <image href={src} x={x} y={y} width={w} height={h} preserveAspectRatio="xMidYMid meet" opacity={opacity} />;
  // 只露出配图那一块：内层 svg 的 viewBox 取原图里的这一块，整张图按原像素画进去。
  const [W, H] = px;
  return (
    <svg x={x} y={y} width={w} height={h} viewBox={`${crop[0] * W} ${crop[1] * H} ${crop[2] * W} ${crop[3] * H}`} preserveAspectRatio="xMidYMid meet" opacity={opacity}>
      <image href={src} x={0} y={0} width={W} height={H} />
    </svg>
  );
}

/** 可擦写的一笔：pathLength=1 让描边进度直接等于 reveal。 */
function Stroke({ d, color, reveal, dashed, width = 3.4, fade = 1 }: { d: string; color: Chalk; reveal: number; dashed?: boolean; width?: number; fade?: number }) {
  if (reveal <= 0) return null;
  const drawing = !dashed && reveal < 1;
  return (
    <path
      d={d}
      fill="none"
      stroke={chalkVar(color)}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      pathLength={drawing ? 1 : undefined}
      strokeDasharray={dashed ? '12 10' : drawing ? '1' : undefined}
      strokeDashoffset={drawing ? 1 - reveal : undefined}
      opacity={(dashed ? 0.7 * reveal : 0.95) * fade}
    />
  );
}

function edgePaths(pts: Vec[], seed: number, closed: boolean): string[] {
  const out: string[] = [];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) out.push(sketchLine(pts[i], pts[(i + 1) % pts.length], seed + i, 1.1));
  return out;
}

function angleArc(geometry: FigureGeometry, tf: FigureTransform, pts: [string, string, string]) {
  const [a, v, b] = pts.map((id) => geometry.points[id]);
  if (!a || !v || !b) return null;
  const A = tf.toBox(a); const V = tf.toBox(v); const B = tf.toBox(b);
  const a1 = Math.atan2(A.y - V.y, A.x - V.x);
  const a2 = Math.atan2(B.y - V.y, B.x - V.x);
  let delta = a2 - a1;
  while (delta <= -Math.PI) delta += 2 * Math.PI;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  const r = 30;
  const p1 = { x: V.x + Math.cos(a1) * r, y: V.y + Math.sin(a1) * r };
  const p2 = { x: V.x + Math.cos(a1 + delta) * r, y: V.y + Math.sin(a1 + delta) * r };
  const mid = a1 + delta / 2;
  return {
    d: `M${p1.x.toFixed(1)} ${p1.y.toFixed(1)} A${r} ${r} 0 0 ${delta > 0 ? 1 : 0} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
    label: { x: V.x + Math.cos(mid) * (r + 28), y: V.y + Math.sin(mid) * (r + 28) },
  };
}

/** 手画的圆：略微不圆、收笔稍有重叠。 */
function sketchCircle(c: { x: number; y: number }, r: number, seed: number): string {
  const steps = Math.max(36, Math.round(r / 4));
  const wobble = Math.min(2.2, r * 0.012);
  let d = '';
  for (let i = 0; i <= steps + 2; i++) {
    const t = (i / steps) * Math.PI * 2;
    const k = r + Math.sin(t * 3 + seed) * wobble;
    d += `${i === 0 ? 'M' : 'L'}${(c.x + Math.cos(t) * k).toFixed(1)} ${(c.y + Math.sin(t) * k).toFixed(1)} `;
  }
  return d.trim();
}

function rightAngle(geometry: FigureGeometry, tf: FigureTransform, pts: [string, string, string]) {
  const [a, v, b] = pts.map((id) => geometry.points[id]);
  if (!a || !v || !b) return null;
  const A = tf.toBox(a); const V = tf.toBox(v); const B = tf.toBox(b);
  const unit = (p: { x: number; y: number }) => {
    const l = Math.hypot(p.x - V.x, p.y - V.y) || 1;
    return { x: (p.x - V.x) / l, y: (p.y - V.y) / l };
  };
  const u = unit(A);
  const w = unit(B);
  const s = 18;
  const p1 = { x: V.x + u.x * s, y: V.y + u.y * s };
  const p2 = { x: V.x + (u.x + w.x) * s, y: V.y + (u.y + w.y) * s };
  const p3 = { x: V.x + w.x * s, y: V.y + w.y * s };
  return { d: `M${p1.x} ${p1.y} L${p2.x} ${p2.y} L${p3.x} ${p3.y}`, label: p2 };
}

/** 1、2、5 × 10^k 里最接近的刻度间隔。 */
function niceStep(span: number): number {
  const raw = span / 8;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

const fmtTick = (v: number) => String(Math.round(v * 1000) / 1000);

function labelVisible(obj: FigureObject, params: Record<string, number>, geometry: FigureGeometry): boolean {
  if (!('labelWhen' in obj) || !obj.labelWhen) return foldLabelShown(geometry, obj.id);
  const v = params[obj.labelWhen.param];
  if (v === undefined) return true;
  return (obj.labelWhen.min === undefined || v >= obj.labelWhen.min) && (obj.labelWhen.max === undefined || v <= obj.labelWhen.max);
}

export const FigureView = memo(function FigureView({
  program,
  state,
  width,
  height,
}: {
  program: FigureProgram;
  state: FigureState | undefined;
  width: number;
  height: number;
}) {
  const clipId = `bb-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const bounds = useMemo(() => figureBounds(program), [program]);
  const tf = useMemo(() => figureTransform(bounds, width, height), [bounds, width, height]);
  const params = state?.params ?? {};
  const geometry = useMemo(() => evaluateFigure(program, params), [program, params]);
  if (!state) return null;
  const center = tf.toBox({ x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 });

  const view = Object.values(geometry.axes)[0];
  const viewBox = view && { a: tf.toBox({ x: view.x0, y: view.y1 }), b: tf.toBox({ x: view.x1, y: view.y0 }) };
  const curves: JSX.Element[] = [];
  const fills: JSX.Element[] = [];
  const strokes: JSX.Element[] = [];
  const marks: JSX.Element[] = [];
  const dots: JSX.Element[] = [];
  const labels: JSX.Element[] = [];

  for (const obj of program.objects) {
    const reveal = revealOf(program, state, obj.id);
    if (reveal <= 0 || geometry.invalid.includes(obj.id)) continue;
    const color = state.colors[obj.id] ?? obj.color ?? 'white';
    const seed = hashSeed(`${program.id}:${obj.id}`);
    if (obj.kind === 'polygon') {
      const pts = obj.pts.map((id) => geometry.points[id]).filter(Boolean).map(tf.toBox);
      if (pts.length < 3) continue;
      const fade = flapOpacity(geometry, obj.pts);
      // 模型偶尔写 fill: "none"：不是粉笔色就当没有填充。
      if (obj.fill && CHALKS.has(obj.fill)) {
        fills.push(
          <polygon key={`f-${obj.id}`} points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill={chalkVar(obj.fill)} opacity={0.22 * reveal * fade} />,
        );
      }
      edgePaths(pts, seed, true).forEach((d, i) => strokes.push(
        <Stroke key={`p-${obj.id}-${i}`} d={d} color={color} reveal={reveal} dashed={obj.dashed} fade={fade} />,
      ));
    } else if (obj.kind === 'segment') {
      const a = geometry.points[obj.a];
      const b = geometry.points[obj.b];
      if (!a || !b) continue;
      const A = tf.toBox(a);
      const B = tf.toBox(b);
      strokes.push(<Stroke key={`s-${obj.id}`} d={sketchLine(A, B, seed, 1.1)} color={color} reveal={reveal} dashed={obj.dashed} width={4} fade={flapOpacity(geometry, [obj.a, obj.b])} />);
      const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
      // 法向朝图外，标注与刻度都放在线段外侧。
      let nx = -(B.y - A.y) / len;
      let ny = (B.x - A.x) / len;
      const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      if ((mid.x - center.x) * nx + (mid.y - center.y) * ny < 0) { nx = -nx; ny = -ny; }
      if (obj.ticks) {
        const ux = (B.x - A.x) / len;
        const uy = (B.y - A.y) / len;
        for (let k = 0; k < obj.ticks; k++) {
          const off = (k - (obj.ticks - 1) / 2) * 8;
          const c = { x: mid.x + ux * off, y: mid.y + uy * off };
          marks.push(<Stroke key={`t-${obj.id}-${k}`} d={`M${c.x - nx * 9} ${c.y - ny * 9} L${c.x + nx * 9} ${c.y + ny * 9}`} color={color} reveal={reveal} width={3} />);
        }
      }
      if (obj.label) {
        labels.push(
          <text key={`sl-${obj.id}`} x={mid.x + nx * 26} y={mid.y + ny * 26} className="bb-fig-label is-small" fill={chalkVar(color)} opacity={reveal}>
            {obj.label}
          </text>,
        );
      }
    } else if (obj.kind === 'circle') {
      const circle = geometry.circles[obj.id];
      if (!circle) continue;
      const c = tf.toBox(circle.c);
      const r = circle.r * tf.scale;
      strokes.push(<Stroke key={`c-${obj.id}`} d={sketchCircle(c, r, seed)} color={color} reveal={reveal} dashed={obj.dashed} />);
    } else if (obj.kind === 'ellipse') {
      const e = geometry.ellipses[obj.id];
      if (!e) continue;
      const c = tf.toBox(e.c);
      const rx = e.rx * tf.scale;
      const ry = e.ry * tf.scale;
      // 直观图的习惯：前半圈（下）实线，背面（上）虚线。
      const half = (from: number) => {
        let d = '';
        for (let i = 0; i <= 24; i++) {
          const t = from + (i / 24) * Math.PI;
          d += `${i === 0 ? 'M' : 'L'}${(c.x + Math.cos(t) * rx).toFixed(1)} ${(c.y + Math.sin(t) * ry).toFixed(1)} `;
        }
        return d.trim();
      };
      strokes.push(<Stroke key={`ef-${obj.id}`} d={half(0)} color={color} reveal={reveal} />);
      strokes.push(<Stroke key={`eb-${obj.id}`} d={half(Math.PI)} color={color} reveal={reveal} dashed={obj.backDashed} />);
    } else if (obj.kind === 'cone' || obj.kind === 'cylinder') {
      const solid = geometry.solids[obj.id];
      if (!solid) continue;
      const c = tf.toBox(solid.c);
      const rx = solid.rx * tf.scale;
      const ry = solid.ry * tf.scale;
      const arc = (cy: number, from: number, to: number) => {
        let d = '';
        for (let i = 0; i <= 24; i++) {
          const t = from + ((to - from) * i) / 24;
          d += `${i === 0 ? 'M' : 'L'}${(c.x + Math.cos(t) * rx).toFixed(1)} ${(cy + Math.sin(t) * ry).toFixed(1)} `;
        }
        return d.trim();
      };
      // 下底：前半圈实线、背面虚线。
      strokes.push(<Stroke key={`sf-${obj.id}`} d={arc(c.y, 0, Math.PI)} color={color} reveal={reveal} />);
      strokes.push(<Stroke key={`sb-${obj.id}`} d={arc(c.y, Math.PI, 2 * Math.PI)} color={color} reveal={reveal} dashed />);
      if (solid.apex) {
        const a = tf.toBox(solid.apex);
        strokes.push(<Stroke key={`gl-${obj.id}`} d={sketchLine(a, { x: c.x - rx, y: c.y }, seed, 1.1)} color={color} reveal={reveal} />);
        strokes.push(<Stroke key={`gr-${obj.id}`} d={sketchLine(a, { x: c.x + rx, y: c.y }, seed + 1, 1.1)} color={color} reveal={reveal} />);
      } else if (solid.h) {
        const topY = c.y - solid.h * tf.scale;
        strokes.push(<Stroke key={`st-${obj.id}`} d={`${arc(topY, 0, Math.PI)} ${arc(topY, Math.PI, 2 * Math.PI).replace(/^M/, 'L')}`} color={color} reveal={reveal} />);
        strokes.push(<Stroke key={`gl-${obj.id}`} d={sketchLine({ x: c.x - rx, y: topY }, { x: c.x - rx, y: c.y }, seed, 1.1)} color={color} reveal={reveal} />);
        strokes.push(<Stroke key={`gr-${obj.id}`} d={sketchLine({ x: c.x + rx, y: topY }, { x: c.x + rx, y: c.y }, seed + 1, 1.1)} color={color} reveal={reveal} />);
      }
    } else if (obj.kind === 'image') {
      // 原题图的照片：像贴在黑板上的一张纸，整张出现。
      const a = tf.toBox({ x: 0, y: obj.h });
      const b = tf.toBox({ x: obj.w, y: 0 });
      fills.push(<Photo key={`img-${obj.id}`} asset={obj.asset} x={a.x} y={a.y} w={b.x - a.x} h={b.y - a.y} opacity={reveal} px={obj.px} crop={obj.crop} />);
    } else if (obj.kind === 'axes') {
      const ax = geometry.axes[obj.id];
      if (!ax) continue;
      const yAt = ax.y0 <= 0 && 0 <= ax.y1 ? 0 : ax.y0;
      const xAt = ax.x0 <= 0 && 0 <= ax.x1 ? 0 : ax.x0;
      const L = tf.toBox({ x: ax.x0, y: yAt });
      const R = tf.toBox({ x: ax.x1, y: yAt });
      const Bm = tf.toBox({ x: xAt, y: ax.y0 });
      const T = tf.toBox({ x: xAt, y: ax.y1 });
      strokes.push(<Stroke key={`ax-${obj.id}`} d={`M${L.x} ${L.y} L${R.x + 14} ${R.y} M${R.x + 2} ${R.y - 8} L${R.x + 14} ${R.y} L${R.x + 2} ${R.y + 8}`} color={color} reveal={reveal} width={3} />);
      strokes.push(<Stroke key={`ay-${obj.id}`} d={`M${Bm.x} ${Bm.y} L${T.x} ${T.y - 14} M${T.x - 8} ${T.y - 2} L${T.x} ${T.y - 14} L${T.x + 8} ${T.y - 2}`} color={color} reveal={reveal} width={3} />);
      labels.push(<text key={`axl-x-${obj.id}`} x={R.x + 12} y={R.y - 20} className="bb-fig-label is-small" fill={chalkVar(color)} opacity={reveal}>x</text>);
      labels.push(<text key={`axl-y-${obj.id}`} x={T.x + 22} y={T.y - 10} className="bb-fig-label is-small" fill={chalkVar(color)} opacity={reveal}>y</text>);
      const O = tf.toBox({ x: xAt, y: yAt });
      if (xAt === 0 && yAt === 0) labels.push(<text key={`axl-o-${obj.id}`} x={O.x - 16} y={O.y + 22} className="bb-fig-label is-small" fill={chalkVar(color)} opacity={reveal}>O</text>);
      const step = ax.step && ax.step > 0 ? ax.step : niceStep(Math.max(ax.x1 - ax.x0, ax.y1 - ax.y0));
      const px = step * tf.scale;
      const showText = px >= 30;
      for (let v = Math.ceil(ax.x0 / step) * step; v <= ax.x1 + 1e-9; v += step) {
        if (Math.abs(v) < step / 2 && xAt === 0) continue;
        const p = tf.toBox({ x: v, y: yAt });
        if (obj.grid) fills.push(<line key={`gx-${obj.id}-${v}`} x1={p.x} y1={viewBox!.a.y} x2={p.x} y2={viewBox!.b.y} stroke={chalkVar(color)} strokeWidth={1} opacity={0.12 * reveal} />);
        marks.push(<Stroke key={`tx-${obj.id}-${v}`} d={`M${p.x} ${p.y - 6} L${p.x} ${p.y + 6}`} color={color} reveal={reveal} width={2} />);
        if (showText) labels.push(<text key={`txl-${obj.id}-${v}`} x={p.x} y={p.y + 26} className="bb-fig-label is-tick" fill={chalkVar(color)} opacity={0.8 * reveal}>{fmtTick(v)}</text>);
      }
      for (let v = Math.ceil(ax.y0 / step) * step; v <= ax.y1 + 1e-9; v += step) {
        if (Math.abs(v) < step / 2 && yAt === 0) continue;
        const p = tf.toBox({ x: xAt, y: v });
        if (obj.grid) fills.push(<line key={`gy-${obj.id}-${v}`} x1={viewBox!.a.x} y1={p.y} x2={viewBox!.b.x} y2={p.y} stroke={chalkVar(color)} strokeWidth={1} opacity={0.12 * reveal} />);
        marks.push(<Stroke key={`ty-${obj.id}-${v}`} d={`M${p.x - 6} ${p.y} L${p.x + 6} ${p.y}`} color={color} reveal={reveal} width={2} />);
        if (showText) labels.push(<text key={`tyl-${obj.id}-${v}`} x={p.x - 22} y={p.y} className="bb-fig-label is-tick" fill={chalkVar(color)} opacity={0.8 * reveal}>{fmtTick(v)}</text>);
      }
    } else if (obj.kind === 'function') {
      const fn = geometry.functions[obj.id];
      if (!fn || !view) continue;
      const span = view.y1 - view.y0;
      const N = 360;
      let d = '';
      let open = false;
      let prevY: number | null = null;
      let last: { x: number; y: number } | null = null;
      for (let i = 0; i <= N; i++) {
        const x = fn.x0 + ((fn.x1 - fn.x0) * i) / N;
        let y: number;
        try { y = fn.f(x); } catch { y = NaN; }
        // 断开：算不出来、离图框太远，或相邻两点跳得太大（渐近线）。
        const usable = Number.isFinite(y) && y > view.y0 - span && y < view.y1 + span;
        if (!usable || (prevY !== null && Math.abs(y - prevY) > span * 0.6)) {
          open = false;
          prevY = usable ? y : null;
          if (!usable) continue;
        }
        const p = tf.toBox({ x, y });
        d += `${open ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
        open = true;
        prevY = y;
        if (y >= view.y0 && y <= view.y1) last = p;
      }
      if (!d) continue;
      curves.push(<Stroke key={`fn-${obj.id}`} d={d.trim()} color={color} reveal={reveal} dashed={obj.dashed} width={3.6} />);
      if (obj.label && last) {
        labels.push(
          <text key={`fnl-${obj.id}`} x={last.x - 8} y={last.y - 18} className="bb-fig-label is-small is-end" fill={chalkVar(color)} opacity={reveal}>
            {obj.label}
          </text>,
        );
      }
    } else if (obj.kind === 'angle') {
      const arc = obj.right ? rightAngle(geometry, tf, obj.pts) : angleArc(geometry, tf, obj.pts);
      if (!arc) continue;
      marks.push(<Stroke key={`a-${obj.id}`} d={arc.d} color={color} reveal={reveal} width={3} />);
      if (obj.label) {
        labels.push(
          <text key={`al-${obj.id}`} x={arc.label.x} y={arc.label.y} className="bb-fig-label is-small" fill={chalkVar(color)} opacity={reveal}>
            {obj.label}
          </text>,
        );
      }
    } else if (isPointObject(obj) && !obj.hidden) {
      const p = geometry.points[obj.id];
      if (!p) continue;
      const at = tf.toBox(p);
      dots.push(<circle key={`d-${obj.id}`} cx={at.x} cy={at.y} r={5} fill={chalkVar(color)} opacity={reveal * flapOpacity(geometry, [obj.id])} />);
      if (obj.label && labelVisible(obj, params, geometry)) {
        let [dx, dy] = obj.dir ? LABEL_OFFSET[obj.dir] : [at.x - center.x, at.y - center.y];
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        labels.push(
          <text key={`l-${obj.id}`} x={at.x + dx * 26} y={at.y + dy * 26} className="bb-fig-label" fill={chalkVar(obj.color ?? 'white')} opacity={reveal}>
            {obj.label}
          </text>,
        );
      }
    }
  }

  return (
    <svg className="bb-figure" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <g>{fills}</g>
      {viewBox && (
        <defs>
          <clipPath id={clipId}>
            <rect x={viewBox.a.x - 2} y={viewBox.a.y - 2} width={viewBox.b.x - viewBox.a.x + 4} height={viewBox.b.y - viewBox.a.y + 4} />
          </clipPath>
        </defs>
      )}
      <g filter="url(#bb-chalk)" clipPath={viewBox ? `url(#${clipId})` : undefined}>{curves}</g>
      <g filter="url(#bb-chalk)">{strokes}{marks}{dots}</g>
      <g>{labels}</g>
    </svg>
  );
});
