// 黑板排版：横版 16:9 逻辑页，两栏，自上而下书写；写满一栏换栏，两栏写满换页（上滑看下一页）。
// 纯函数：输入板书项顺序与测量尺寸，输出每项所在页与位置。各端分页可以不同，指令只认 id。
import type { AnyItem } from './types.ts';

export const PAGE_W = 1600;
export const PAGE_H = 900;
export const PAD_X = 64;
export const PAD_TOP = 52;
export const PAD_BOTTOM = 52;
export const GUTTER = 72;
export const COLUMNS = 2;
export const COLUMN_W = (PAGE_W - 2 * PAD_X - GUTTER * (COLUMNS - 1)) / COLUMNS;
export const FULL_W = PAGE_W - 2 * PAD_X;
const COLUMN_H = PAGE_H - PAD_TOP - PAD_BOTTOM;
const GAP = 22;
/** 公式宽于栏宽时等比缩小，最小到这个比例；再小就看不清了，宁可溢出一点。 */
const MIN_SCALE = 0.62;

export interface Measure {
  /** scale=1 时的自然宽高（逻辑像素）。 */
  w: number;
  h: number;
}

export interface ItemBox {
  page: number;
  column: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 内容的缩放（过宽的公式）。 */
  scale: number;
}

export interface BoardLayout {
  boxes: Record<string, ItemBox>;
  pages: number;
}

/** 图的尺寸由宽高比决定；半宽图占一栏，整宽图占满一页宽。 */
export function figureMeasure(aspect: number, size: 'half' | 'full' = 'half'): Measure {
  const w = size === 'full' ? FULL_W : COLUMN_W;
  const maxH = COLUMN_H * 0.7;
  const h = Math.min(maxH, w / Math.max(0.3, aspect));
  return { w: Math.min(w, h * aspect + 2 * 46), h };
}

export function layoutBoard(items: AnyItem[], measures: Record<string, Measure>): BoardLayout {
  const boxes: Record<string, ItemBox> = {};
  const bottom = PAGE_H - PAD_BOTTOM;
  let page = 0;
  let column = 0;
  /** 本页每一栏下一行从哪里写。 */
  let colY = Array.from({ length: COLUMNS }, () => PAD_TOP);

  const fresh = (c: number) => colY[c] === PAD_TOP;
  const pageUsed = () => colY.some((y) => y > PAD_TOP);
  const newPage = () => {
    page += 1;
    column = 0;
    colY = colY.map(() => PAD_TOP);
  };
  const nextColumn = () => {
    if (column + 1 < COLUMNS) column += 1;
    else newPage();
  };
  const place = (id: string, c: number, y: number, w: number, h: number, scale: number, x = PAD_X + c * (COLUMN_W + GUTTER)) => {
    boxes[id] = { page, column: c, x, y, w, h, scale };
  };

  for (const item of items) {
    const m = measures[item.id] ?? { w: COLUMN_W, h: 60 };
    const brk = 'break' in item ? item.break : undefined;
    if (brk === 'page' && pageUsed()) newPage();
    else if (brk === 'column' && !fresh(column)) nextColumn();

    if (item.kind === 'figure' && item.size === 'full') {
      if (pageUsed()) newPage();
      const h = Math.min(m.h, bottom - PAD_TOP);
      place(item.id, 0, PAD_TOP, m.w, h, 1, PAD_X + (FULL_W - m.w) / 2);
      colY = colY.map(() => PAD_TOP + h + GAP);
      continue;
    }

    let scale = m.w > COLUMN_W ? Math.max(MIN_SCALE, COLUMN_W / m.w) : 1;
    let h = m.h * scale;
    const extra = item.kind === 'figure' ? 8 : 0;
    if (!fresh(column) && colY[column] + h > bottom) {
      // 图放不下当前栏：浮到下一栏顶部，文字仍从当前栏接着写，写满再接到图下面。
      if (item.kind === 'figure' && column + 1 < COLUMNS && fresh(column + 1)) {
        place(item.id, column + 1, PAD_TOP, Math.min(COLUMN_W, m.w * scale), h, scale);
        colY[column + 1] = PAD_TOP + h + GAP + extra;
        continue;
      }
      nextColumn();
    }
    const room = bottom - colY[column];
    if (h > room) {
      scale *= room / h;
      h = room;
    }
    place(item.id, column, colY[column], Math.min(COLUMN_W, m.w * scale), h, scale);
    colY[column] += h + GAP + extra;
  }
  return { boxes, pages: page + 1 };
}
