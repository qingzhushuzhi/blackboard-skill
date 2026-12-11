// 黑板课堂的数据契约。设计见 docs/blackboard-classroom.md §4。
// 所有指令只引用 id（板书项、片段、图形元素），不引用页码与坐标：排版与分页由呈现层决定。

export type GeoWorldOp = Record<string, unknown>;
export interface PlaneScene {
  view: { xRange: [number, number]; yRange: [number, number] };
  [key: string]: unknown;
}
export interface SolidConfig {
  spheres: string[];
  elements: Record<string, unknown>;
  [key: string]: unknown;
}

export type Chalk = 'white' | 'yellow' | 'pink' | 'blue' | 'green';

/**
 * 批注目标。
 * - problem：题面原文里的一个片段（原样出现）。
 * - item / span：板书项，或项内用 \mark{span}{…} 标出的片段。
 * - fig / el：图形元素。
 */
export type Target =
  | { problem: string }
  | { item: string; span?: string }
  | { fig: string; el: string };

/** 板书项的文本是「混排文本」：普通文字 + `$…$` 公式；两处都可以用 \mark{id}{…} 标出可批注的片段。 */
interface ItemBase {
  id: string;
  /** 从下一栏 / 新的一页开始写。 */
  break?: 'column' | 'page';
}

export type BoardItem =
  | (ItemBase & { kind: 'heading'; text: string })
  | (ItemBase & { kind: 'line'; text: string; step?: string; tone?: 'key' })
  | (ItemBase & { kind: 'note'; text: string })
  | (ItemBase & { kind: 'figure'; figure: string; size?: 'half' | 'full' })
  | (ItemBase & { kind: 'answer'; text: string });

/** 题目项由系统写，模型不写。 */
export interface ProblemItem {
  id: 'problem';
  kind: 'problem';
  text: string;
}

export type AnyItem = BoardItem | ProblemItem;

export type MarkStyle = 'underline' | 'circle' | 'box' | 'wave' | 'check' | 'cross' | 'fill';

export type BoardAction = { at?: number } & (
  | { op: 'write'; item: BoardItem }
  | { op: 'mark'; target: Target; style: MarkStyle; color?: Chalk }
  | { op: 'arrow'; from: Target; to: Target; color?: Chalk }
  | { op: 'point'; target: Target }
  | { op: 'fig'; figure: string; show?: string[]; hide?: string[]; color?: Record<string, Chalk> }
  | { op: 'fig_play'; figure: string; param: string; to: number; ms?: number }
  /** 3D 立体画板（作图程序里的 solid 对象）上的一条画板指令，词汇表同 geo 线（显示 / 辅助线 / 取点 / 标角 / 量 / 闪 / 机位）。 */
  | { op: 'solid'; figure: string; world: GeoWorldOp }
  /** 3D 画板切到某个方向看（三视图）：front 主视、top 俯视、left 左视、right 右视、free 斜着看；lock 锁住不让学生转。 */
  | { op: 'solid_view'; figure: string; view: 'front' | 'top' | 'left' | 'right' | 'free'; lock?: boolean }
);

export type Interaction =
  | { kind: 'none' }
  | { kind: 'check' }
  | {
    kind: 'choice';
    prompt: string;
    options: string[];
    answer: number;
    step?: string;
    /** 与 options 对齐；口语，不含 LaTeX。 */
    feedback: string[];
    unsure?: string;
  }
  | { kind: 'judge'; prompt: string; answer: boolean; step?: string; feedback: { right: string; wrong: string } }
  | { kind: 'input'; prompt: string; value: string; unit?: string; step?: string; feedback: { right: string; wrong: string } }
  | { kind: 'predict'; prompt: string }
  | { kind: 'play'; prompt: string; figure: string; param: string }
  | { kind: 'end' };

export interface Beat {
  id: string;
  phase: 'open' | 'read' | 'teach' | 'wrap';
  /** 口语讲稿，不含 LaTeX；[[n]] 是动作锚点，朗读与字幕前去掉。 */
  say: string;
  actions: BoardAction[];
  interaction: Interaction;
  steps?: string[];
}

// ---------------------------------------------------------------------------
// 图形层：作图程序。坐标由程序求出，模型与讲稿都不写坐标。

export type Num = number | string; // string 是表达式，变量为 params 与 scalar

export type LabelDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface Visibility {
  /** 只在参数落在区间内时显示标签（如折叠到位后才标 Q）。 */
  param: string;
  min?: number;
  max?: number;
}

interface FigBase {
  id: string;
  color?: Chalk;
}

interface PointBase extends FigBase {
  label?: string;
  dir?: LabelDir;
  /** 不画点，只用于构造。 */
  hidden?: boolean;
  labelWhen?: Visibility;
}

export type LineRef = string | [string, string];

export type FigureObject =
  /** 由表达式算出的数（变量是参数、前面的数与未知数）。 */
  | (FigBase & { kind: 'scalar'; expr: Num })
  /** 未知数：由约束解出，near 是初值。 */
  | (FigBase & { kind: 'var'; near: number })
  /** 点。free 时 at 只是初值，位置由约束解出。 */
  | (PointBase & { kind: 'point'; at: [Num, Num]; free?: boolean })
  | (PointBase & { kind: 'midpoint'; of: [string, string] })
  /** 定比分点：从 of[0] 走向 of[1] 的 t 处（t 可以是参数或未知数，做动点）。 */
  | (PointBase & { kind: 'section'; of: [string, string]; t: Num })
  | (PointBase & { kind: 'intersect'; of: [LineRef, LineRef] })
  /** 圆与直线的交点；有两个时取 pick（0 或 1，按沿直线方向的先后）。 */
  | (PointBase & { kind: 'circle_line'; circle: string; line: LineRef; pick?: 0 | 1 })
  | (PointBase & { kind: 'foot'; point: string; line: LineRef })
  | (PointBase & { kind: 'reflect'; point: string; axis: [string, string] })
  /** 绕轴翻折：t=0 原处，t=1 为关于轴的对称点；中间是空间翻折的正投影。 */
  | (PointBase & { kind: 'fold'; point: string; axis: [string, string]; t: Num })
  /** 函数图像上的点：(x, f(x))；x 可以是参数或未知数（动点、交点）。 */
  | (PointBase & { kind: 'on_graph'; fn: string; x: Num })
  /** 绕 center 转 deg 度（逆时针为正）。 */
  | (PointBase & { kind: 'rotate'; point: string; center: string; deg: Num })
  /** 圆上一点：圆心、半径、方位角（度，从 x 轴正向逆时针）。 */
  | (PointBase & { kind: 'polar'; center: string; r: Num; deg: Num })
  | (FigBase & { kind: 'perp_bisector'; of: [string, string] })
  | (FigBase & { kind: 'segment'; a: string; b: string; dashed?: boolean; label?: string; ticks?: 1 | 2 | 3 })
  | (FigBase & { kind: 'polygon'; pts: string[]; fill?: Chalk; dashed?: boolean })
  /** 圆：给半径或给圆上一点。 */
  | (FigBase & { kind: 'circle'; center: string; r?: Num; through?: string; dashed?: boolean })
  /** 水平放置的椭圆（圆锥、圆柱底面的直观图）；backDashed 时上半圈（背面）画虚线。 */
  | (FigBase & { kind: 'ellipse'; center: string; rx: Num; ry: Num; backDashed?: boolean })
  /** 圆锥直观图：底面椭圆（背面虚线）+ 顶点到底面左右两端的母线。题目点名的底面点另行定义。 */
  | (FigBase & { kind: 'cone'; apex: string; center: string; rx: Num; ry: Num })
  /** 圆柱直观图：下底（背面虚线）、上底、两条母线。center 是下底中心，h 是高。 */
  | (FigBase & { kind: 'cylinder'; center: string; rx: Num; ry: Num; h: Num })
  | (FigBase & { kind: 'angle'; pts: [string, string, string]; label?: string; right?: boolean })
  /** 坐标轴：x、y 的显示范围同时就是图框；step 是刻度间隔（缺省自动）。 */
  | (FigBase & { kind: 'axes'; x: [Num, Num]; y: [Num, Num]; step?: Num; grid?: boolean })
  /** 函数图像 y = expr(x)，表达式可以用参数（拖动参数曲线跟着变）；domain 缺省为坐标轴的 x 范围。 */
  | (FigBase & { kind: 'function'; expr: string; domain?: [Num, Num]; label?: string; dashed?: boolean })
  /**
   * 原题图的照片（vision 资产），占据世界坐标 (0,0)–(w,h)。图形层画不了时系统贴上它，老师只能整张指、圈，
   * 不能上色、添线。模型不写这种对象。
   */
  | (FigBase & {
    kind: 'image';
    asset: string;
    w: number;
    h: number;
    /** 原图像素尺寸与只显示的区域（相对原图的比例 x、y、宽、高）：题图常是整道题的截图，只露出图形那一块。 */
    px?: [number, number];
    crop?: [number, number, number, number];
  })
  /**
   * 3D 立体画板：kernel 求出的场景（顶点、棱、可切换元素、精确坐标）。黑板上嵌一块可旋转的画板，
   * 老师用 solid 动作驱动它。模型不写这种对象。
   */
  | (FigBase & {
    kind: 'solid';
    solid: SolidConfig;
    title?: string;
    /** 一直显示的元素（小正方体堆露在外面的面）。 */
    faces?: string[];
    /** 小正方体堆的格子坐标 [x 左→右, y 前→后, z 下→上]（三视图题，作图层给出）。 */
    cubes?: [number, number, number][];
  })
  /**
   * 解析几何画板：kernel 给出的声明式场景（坐标系、圆锥曲线、点、派生构造、读数）。
   * 场景的参数就是作图程序的参数，老师 fig_play 演示、学生 play 拖动都照常用。模型不写这种对象。
   */
  | (FigBase & { kind: 'plane'; scene: PlaneScene });

/** 约束只描述静态的图（题目给的度量与关系），由求解器在默认参数下解出未知数。 */
export type FigureConstraint =
  | { kind: 'on'; point: string; line?: [string, string]; circle?: string; fn?: string }
  /** 点的横坐标 / 纵坐标等于给定值（如与 x 轴的交点：y=0）。 */
  | { kind: 'x' | 'y'; point: string; value: Num }
  | { kind: 'length'; of: [string, string]; value: Num }
  | { kind: 'equal'; a: [string, string]; b: [string, string] }
  | { kind: 'angle'; pts: [string, string, string]; deg: Num }
  | { kind: 'parallel'; a: [string, string]; b: [string, string] }
  | { kind: 'perp'; a: [string, string]; b: [string, string] };

export interface FigureParam {
  id: string;
  value: number;
  min: number;
  max: number;
  label?: string;
}

export interface FigureProgram {
  id: string;
  params: FigureParam[];
  objects: FigureObject[];
  constraints?: FigureConstraint[];
  /** 题目里点名的对象：缺一个、或算不出来，这张图就不合格。 */
  required?: string[];
  /** 图第一次画上黑板时出现的元素；其余由老师用 fig 指令逐步画出。 */
  initial: string[];
}

export interface Lesson {
  id: string;
  title: string;
  problem: string;
  figures: FigureProgram[];
  beats: Beat[];
}

// ---------------------------------------------------------------------------
// 数学层：老师的解题底稿。学生看不到；教学层照着它讲，互动的对错也从这里来（docs/blackboard-classroom.md §3.2）。

export interface MathStep {
  /** s1、s2…，按讲课顺序。 */
  id: string;
  /** 这一步得到的结论（混排文本：文字 + $…$）。 */
  claim: string;
  /** 依据：定理、条件、为什么能这样做。 */
  why: string;
  /** 这一步算出的量：名字 → ASCII 表达式（角度只写度数）。互动的答案只认这里的值。 */
  results?: Record<string, string>;
}

/**
 * 画不画图由讲法决定，不为画而画：
 * - given：题目本身带图，照原题画；
 * - helpful：题目没图，但这道题的讲法要靠图（数形结合、动点、几何关系），brief 写画什么；
 * - none：图帮不上忙（纯计算、代数变形、概率统计……），不画。
 */
export interface FigureUse {
  use: 'given' | 'helpful' | 'none';
  brief?: string;
  why?: string;
}

export interface MathPlan {
  answer: { text: string; value?: string; option?: string };
  method: string;
  alternatives: string[];
  /** 突破口：第一眼该看什么、为什么想到这样做。 */
  insight: string;
  steps: MathStep[];
  checks: { left: string; right: string }[];
  pitfalls: string[];
  prerequisites: string[];
  level: 'easy' | 'medium' | 'hard';
  conflicts: { what: string; resolution: string }[];
  figure: FigureUse;
  /** 引擎核验与答案一致性检查是否全部通过。没通过时只出不判对错的互动。 */
  verified: boolean;
  /** 没通过的检查（verified 为 false 时）。 */
  issues?: string[];
}
