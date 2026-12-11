// 一题多问：从题面认出小问编号，教学层按问写小标题，播放器据此显示「正在讲第几问」。
// 只认题面里成对出现、从 1 连续编号的（1）（2）……，避免把「(1,2)」之类的坐标当成小问。

const PART = /[（(]\s*([1-9])\s*[）)]/g;

/** 题面里的小问编号（至少两问才算多问），如 ['1', '2']；不是多问返回空数组。 */
export function problemParts(problem: string): string[] {
  const seen: string[] = [];
  for (const m of problem.matchAll(PART)) {
    const n = m[1];
    if (n === String(seen.length + 1)) seen.push(n);
  }
  return seen.length >= 2 ? seen : [];
}

/** 小标题是不是「第（n）问」这一类，返回编号。 */
export function partOfHeading(text: string): string | null {
  const m = text.replace(/\$/g, '').match(/^\s*(?:第\s*)?[（(]\s*([1-9])\s*[）)]\s*(?:问|小题)?/);
  return m ? m[1] : null;
}

const CN: Record<string, string> = { 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' };

/** 讲稿里说到的最大的问号（「第一问证完了，第二问……」算第 2 问）；没说到返回 null。 */
export function partSpoken(say: string): string | null {
  const found = [...say.matchAll(/第\s*[（(]?\s*([一二三四五六七八九1-9])\s*[）)]?\s*(?:问|小题)/g)].map((m) => Number(CN[m[1]] ?? m[1]));
  return found.length ? String(Math.max(...found)) : null;
}
