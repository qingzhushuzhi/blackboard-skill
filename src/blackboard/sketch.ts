// 粉笔手绘笔触：带种子的轻微抖动，同一个批注每次渲染都一样。输出 SVG path 的 d。
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 折行的行内片段：每一行各自的框（下划线、波浪线按行画）。 */
  lines?: Rect[];
}
interface P { x: number; y: number }

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seed: number): () => number {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n: number) => n.toFixed(1);

/** 略带弧度、两端稍有偏移的一笔直线。 */
export function sketchLine(a: P, b: P, seed: number, wobble = 1.6): string {
  const r = rng(seed);
  const j = () => (r() - 0.5) * 2 * wobble;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  const bow = (r() - 0.5) * Math.min(6, len * 0.02);
  const mx = (a.x + b.x) / 2 + nx * bow;
  const my = (a.y + b.y) / 2 + ny * bow;
  return `M${f(a.x + j())} ${f(a.y + j())} Q${f(mx)} ${f(my)} ${f(b.x + j())} ${f(b.y + j())}`;
}

export function sketchUnderline(rect: Rect, seed: number): string {
  const y = rect.y + rect.h + 5;
  return sketchLine({ x: rect.x - 4, y: y + 1 }, { x: rect.x + rect.w + 6, y: y - 1 }, seed, 1.2);
}

export function sketchWave(rect: Rect, seed: number): string {
  const r = rng(seed);
  const y = rect.y + rect.h + 7;
  const step = 14;
  let d = `M${f(rect.x - 2)} ${f(y)}`;
  // 最后一段不越过字尾太多：波长取整后剩下的不足半个波就不画。
  for (let x = rect.x - 2, up = true; x + step / 2 < rect.x + rect.w + 2; x += step, up = !up) {
    d += ` Q${f(x + step / 2)} ${f(y + (up ? -5 : 5) + (r() - 0.5))} ${f(x + step)} ${f(y)}`;
  }
  return d;
}

/** 手画圈：一圈多一点，起笔收笔不完全闭合。 */
export function sketchEllipse(rect: Rect, seed: number): string {
  const r = rng(seed);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const rx = rect.w / 2 + 12;
  const ry = rect.h / 2 + 9;
  const start = -Math.PI * (0.6 + r() * 0.2);
  const sweep = Math.PI * 2 * (1.08 + r() * 0.05);
  const steps = 36;
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const t = start + (sweep * i) / steps;
    const k = 1 + (r() - 0.5) * 0.04 + (i / steps) * 0.05;
    const x = cx + Math.cos(t) * rx * k;
    const y = cy + Math.sin(t) * ry * k;
    d += `${i === 0 ? 'M' : 'L'}${f(x)} ${f(y)} `;
  }
  return d.trim();
}

export function sketchBox(rect: Rect, seed: number): string {
  const pad = 8;
  const x0 = rect.x - pad; const y0 = rect.y - pad;
  const x1 = rect.x + rect.w + pad; const y1 = rect.y + rect.h + pad;
  const s = (n: number) => seed + n * 7919;
  return [
    sketchLine({ x: x0 - 3, y: y0 }, { x: x1 + 2, y: y0 }, s(1), 1.4),
    sketchLine({ x: x1, y: y0 - 2 }, { x: x1, y: y1 + 3 }, s(2), 1.4),
    sketchLine({ x: x1 + 2, y: y1 }, { x: x0 - 2, y: y1 }, s(3), 1.4),
    sketchLine({ x: x0, y: y1 + 2 }, { x: x0, y: y0 - 3 }, s(4), 1.4),
  ].join(' ');
}

export function sketchCheck(rect: Rect, seed: number): string {
  const x = rect.x + rect.w + 14;
  const y = rect.y + rect.h / 2;
  const s = Math.max(16, Math.min(28, rect.h * 0.7));
  return `${sketchLine({ x, y }, { x: x + s * 0.4, y: y + s * 0.45 }, seed, 0.8)} ${sketchLine({ x: x + s * 0.4, y: y + s * 0.45 }, { x: x + s, y: y - s * 0.6 }, seed + 1, 0.8)}`;
}

export function sketchCross(rect: Rect, seed: number): string {
  return `${sketchLine({ x: rect.x, y: rect.y + rect.h }, { x: rect.x + rect.w, y: rect.y }, seed, 1.2)} ${sketchLine({ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }, seed + 1, 1.2)}`;
}

/** 从一个框边缘弯到另一个框边缘的箭头，返回主干与箭头两段。 */
export function sketchArrow(from: Rect, to: Rect, seed: number): { body: string; head: string } {
  const c1 = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const c2 = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  const edge = (rect: Rect, toward: P): P => {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const dx = toward.x - cx;
    const dy = toward.y - cy;
    const sx = dx === 0 ? Infinity : (rect.w / 2 + 8) / Math.abs(dx);
    const sy = dy === 0 ? Infinity : (rect.h / 2 + 8) / Math.abs(dy);
    const s = Math.min(sx, sy);
    return { x: cx + dx * s, y: cy + dy * s };
  };
  const a = edge(from, c2);
  const b = edge(to, c1);
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const r = rng(seed);
  const bend = (r() > 0.5 ? 1 : -1) * Math.min(60, len * 0.18);
  const mx = (a.x + b.x) / 2 - ((b.y - a.y) / len) * bend;
  const my = (a.y + b.y) / 2 + ((b.x - a.x) / len) * bend;
  const body = `M${f(a.x)} ${f(a.y)} Q${f(mx)} ${f(my)} ${f(b.x)} ${f(b.y)}`;
  const ang = Math.atan2(b.y - my, b.x - mx);
  const size = 16;
  const h1 = { x: b.x - Math.cos(ang - 0.45) * size, y: b.y - Math.sin(ang - 0.45) * size };
  const h2 = { x: b.x - Math.cos(ang + 0.45) * size, y: b.y - Math.sin(ang + 0.45) * size };
  return { body, head: `M${f(h1.x)} ${f(h1.y)} L${f(b.x)} ${f(b.y)} L${f(h2.x)} ${f(h2.y)}` };
}
