// 黑板上的题面：选择题选项按长短排成一行或两行一组，而不是每个选项占一行。
// 识图按「选项逐行保留」输出，短选项竖着排一溜；入口归一化又常把整行选项包进一个公式，
// 公式里的空格会被吞掉（「A.75°B.70°」）。后端在开课、预热、举手三个入口都先整理一遍，
// 模型引用的题面片段和黑板上显示的是同一份文字。纯函数、可重复调用（结果不变）。

const LABEL = /(^|\s)([(（]\s*([A-D])\s*[)）]|([A-D])\s*[.．、])\s*/g;
const SPACE = '　　';
/** 一个选项最多这么多可见字符，四个选项才并成一行；超过但不超过 ONE_PAIR 就两个一行。 */
const ONE_ROW = 8;
const ONE_PAIR = 16;
const ROW_TOTAL = 30;

interface Option {
  letter: string;
  label: string;
  body: string;
}

function visible(text: string): number {
  return text.replace(/\\[A-Za-z]+|[$\s{}^_]/g, '').length;
}

/** 公式里装着几个选项（`$A. 75^\circ B. 70^\circ$`）：把字母拿到公式外面，每个选项的内容各自成公式。 */
function unwrapMathOptions(line: string): string {
  return line.replace(/\$([^$]+)\$/g, (whole, inner: string) => {
    const labels = [...inner.matchAll(LABEL)];
    if (!labels.length || (labels.length === 1 && labels[0].index !== 0)) return whole;
    if (labels[0].index !== 0 && inner.slice(0, labels[0].index).trim()) return whole;
    let out = '';
    labels.forEach((m, i) => {
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < labels.length ? labels[i + 1].index ?? inner.length : inner.length;
      const body = inner.slice(start, end).trim();
      out += `${i ? ' ' : ''}${m[2].replace(/\s+/g, '')} ${body ? `$${body}$` : ''}`.trimEnd();
    });
    return out;
  });
}

/** 一行全是选项时拆出来；不是选项行返回 null。 */
function parseOptionLine(line: string): Option[] | null {
  const text = unwrapMathOptions(line.trim());
  if (!text) return null;
  const marks: { at: number; end: number; letter: string; label: string }[] = [];
  let inMath = false;
  let last = 0;
  for (const m of text.matchAll(LABEL)) {
    const at = (m.index ?? 0) + m[1].length;
    for (let i = last; i < at; i++) if (text[i] === '$' && text[i - 1] !== '\\') inMath = !inMath;
    last = at;
    if (inMath) continue;
    marks.push({ at, end: (m.index ?? 0) + m[0].length, letter: m[3] ?? m[4], label: m[2].replace(/\s+/g, '') });
  }
  if (!marks.length || marks[0].at !== 0) return null;
  return marks.map((mark, i) => ({
    letter: mark.letter,
    label: mark.label,
    body: text.slice(mark.end, i + 1 < marks.length ? marks[i + 1].at : text.length).trim(),
  }));
}

function layout(options: Option[]): string[] {
  const texts = options.map((o) => `${o.label} ${o.body}`.trim());
  const sizes = options.map((o) => visible(o.body) + 2);
  if (sizes.every((n) => n <= ONE_ROW) && sizes.reduce((a, b) => a + b, 0) <= ROW_TOTAL) return [texts.join(SPACE)];
  if (sizes.every((n) => n <= ONE_PAIR)) {
    const rows: string[] = [];
    for (let i = 0; i < texts.length; i += 2) rows.push(texts.slice(i, i + 2).join(SPACE));
    return rows;
  }
  return texts;
}

/**
 * 多问的子问题面带着编排用的标记（【共同题干】【已完成小问结论】【当前只处理】，见 src/loop/problem-sequence.ts）：
 * 黑板上和模型看到的都换成题目自己的样子——题干，前面几问的结论，「本问：」加这一问。
 */
function unwrapPartMarkers(problem: string): string {
  if (!problem.includes('【当前只处理】')) return problem;
  return problem
    .replace(/【共同题干】\s*\n?/, '')
    .replace(/【已完成小问结论】\s*\n([\s\S]*?)(?=\n\s*\n|【当前只处理】|$)/, (_, body: string) => {
      const facts = body.split('\n').map((l) => l.replace(/^\s*part_\d+\s*[:：]\s*/, '').trim()).filter(Boolean);
      return facts.length ? `前面几问的结论：${facts.join('；')}` : '';
    })
    // problem-sequence 写的是「label: question」（半角冒号加空格）；label 是规划器的转述，去掉。
    .replace(/【当前只处理】\s*\n?(?:[^\n]*?: (?=\S))?/, '本问：')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function tidyProblemText(raw: string): string {
  const problem = unwrapPartMarkers(raw);
  const lines = problem.split('\n');
  const out: string[] = [];
  let block: Option[] = [];
  let expect = 'A';
  const flush = () => {
    if (block.length >= 2) out.push(...layout(block));
    else if (block.length) out.push(`${block[0].label} ${block[0].body}`.trim());
    block = [];
    expect = 'A';
  };
  for (const line of lines) {
    const options = parseOptionLine(line);
    // 只认从 A 起按字母顺序连下去的选项，避免把正文里偶然出现的「A.」当选项。
    if (options && options[0].letter === expect && options.every((o, i) => o.letter === String.fromCharCode(expect.charCodeAt(0) + i))) {
      block.push(...options);
      expect = String.fromCharCode(expect.charCodeAt(0) + options.length);
      continue;
    }
    flush();
    out.push(line);
  }
  flush();
  return out.join('\n');
}
