// 混排文本（文字 + $…$ 公式）→ 黑板 HTML。\mark{id}{…} 标出可被批注的片段，
// 公式内编译为 KaTeX \htmlClass（只对这一个命令开启 trust），文字内包成 <span>。
import katex from 'katex';

export const SPAN_CLASS = 'bb-span';
const SPAN_ID_PREFIX = 'bb-span--';

export function spanClass(id: string): string {
  return `${SPAN_CLASS} ${SPAN_ID_PREFIX}${id}`;
}

/** 从 DOM class 里读回片段 id。 */
export function spanIdOf(className: string): string | null {
  const m = className.match(/(?:^|\s)bb-span--([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

/** 读一个花括号组：src[open] 必须是 '{'，返回内容与右括号之后的位置。 */
function readGroup(src: string, open: number): { inner: string; next: number } | null {
  if (src[open] !== '{') return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { inner: src.slice(open + 1, i), next: i + 1 };
    }
  }
  return null;
}

/** 把 \mark{id}{…} 交给 wrap 处理，其余原样保留。 */
function rewriteMarks(src: string, wrap: (id: string, inner: string) => string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const at = src.indexOf('\\mark{', i);
    if (at < 0) { out += src.slice(i); break; }
    const id = readGroup(src, at + 5);
    const body = id ? readGroup(src, id.next) : null;
    if (!id || !body || !/^[A-Za-z0-9_-]+$/.test(id.inner)) {
      out += src.slice(i, at + 6);
      i = at + 6;
      continue;
    }
    out += src.slice(i, at) + wrap(id.inner, body.inner);
    i = body.next;
  }
  return out;
}

export function mathHtml(tex: string): string {
  const withClasses = rewriteMarks(tex, (id, inner) => `\\htmlClass{${spanClass(id)}}{${inner}}`);
  return katex.renderToString(withClasses, {
    throwOnError: false,
    output: 'html',
    strict: 'ignore',
    trust: (context) => context.command === '\\htmlClass',
  });
}

interface Segment {
  math: boolean;
  text: string;
  /** 在原串里的起止（含 $ 定界符）。 */
  from: number;
  to: number;
}

function normalizeDelimiters(text: string): string {
  return text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, g: string) => `$${g.trim()}$`);
}

/** 按未转义的 $ 切成文字段与公式段。落单的 $ 当文字。 */
export function splitMath(text: string): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  let textStart = 0;
  while (i < text.length) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] !== '$') { i++; continue; }
    let j = i + 1;
    while (j < text.length && !(text[j] === '$' && text[j - 1] !== '\\')) j++;
    if (j >= text.length) break;
    if (i > textStart) out.push({ math: false, text: text.slice(textStart, i), from: textStart, to: i });
    out.push({ math: true, text: text.slice(i + 1, j), from: i, to: j + 1 });
    i = j + 1;
    textStart = i;
  }
  if (textStart < text.length) out.push({ math: false, text: text.slice(textStart), from: textStart, to: text.length });
  return out;
}

function textHtml(text: string): string {
  return escapeHtml(text).replace(/\n/g, '<br/>');
}

/** 混排文本 → HTML。文字层的 \mark 可以包住公式（题面里跨公式的引用）。 */
export function richHtml(source: string): string {
  const text = normalizeDelimiters(source);
  let out = '';
  let cursor = 0;
  // 先处理文字层的 \mark：它的内容本身也是混排文本，递归渲染。
  const segments = splitMath(text);
  const inMath = (pos: number) => segments.some((s) => s.math && pos > s.from && pos < s.to);
  let search = 0;
  while (search < text.length) {
    const at = text.indexOf('\\mark{', search);
    if (at < 0) break;
    if (inMath(at)) { search = at + 6; continue; }
    const id = readGroup(text, at + 5);
    const body = id ? readGroup(text, id.next) : null;
    if (!id || !body || !/^[A-Za-z0-9_-]+$/.test(id.inner)) { search = at + 6; continue; }
    out += plainRich(text.slice(cursor, at));
    out += `<span class="${spanClass(id.inner)}">${richHtml(body.inner)}</span>`;
    cursor = body.next;
    search = body.next;
  }
  return out + plainRich(text.slice(cursor));
}

function plainRich(text: string): string {
  return splitMath(text).map((s) => (s.math ? mathHtml(s.text) : textHtml(s.text))).join('');
}

function bracesBalanced(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '{') depth++;
    if (text[i] === '}') depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * 给题面里被引用的片段加上 \mark，返回新文本与「片段 → span id」。
 * 片段在一个公式内部时标在公式里；跨过公式边界时，扩到整段公式，在文字层包住。
 */
export function markQuotes(problem: string, quotes: string[]): { text: string; ids: Record<string, string> } {
  let text = normalizeDelimiters(problem);
  const ids: Record<string, string> = {};
  quotes.forEach((quote, n) => {
    if (!quote || ids[quote]) return;
    const at = text.indexOf(quote);
    if (at < 0) return;
    const id = `q${n}`;
    const end = at + quote.length;
    const segments = splitMath(text);
    const host = segments.find((s) => s.math && at > s.from && end < s.to);
    if (host && bracesBalanced(quote)) {
      text = `${text.slice(0, at)}\\mark{${id}}{${quote}}${text.slice(end)}`;
    } else {
      let from = at;
      let to = end;
      for (const s of segments) {
        if (!s.math) continue;
        if (from > s.from && from < s.to) from = s.from;
        if (to > s.from && to < s.to) to = s.to;
      }
      text = `${text.slice(0, from)}\\mark{${id}}{${text.slice(from, to)}}${text.slice(to)}`;
    }
    ids[quote] = id;
  });
  return { text, ids };
}

/** 混排文本里渲染不出来的公式（KaTeX 报错），返回错误说明。用于校验模型写的板书。 */
export function richErrors(source: string): string[] {
  const errors: string[] = [];
  for (const seg of splitMath(normalizeDelimiters(source))) {
    if (!seg.math) continue;
    const tex = rewriteMarks(seg.text, (id, inner) => `\\htmlClass{${spanClass(id)}}{${inner}}`);
    try {
      katex.renderToString(tex, { throwOnError: true, strict: 'ignore', trust: (context) => context.command === '\\htmlClass' });
    } catch (error) {
      errors.push(`$${seg.text}$：${error instanceof Error ? error.message.replace(/^KaTeX parse error:\s*/, '') : String(error)}`);
    }
  }
  return errors;
}
