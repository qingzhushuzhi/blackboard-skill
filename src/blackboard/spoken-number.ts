// 讲稿里有没有把答案先说出来：答案的念法（中文、数字、几分之几、根号几、几倍根号几）跟在「是 / 等于 / 得 / 为」后面。
// 只认这种说法，避免把「三角形」里的「三」当成答案。纯函数，beat-repair 用。

const DIGITS = '零一二三四五六七八九';

/** 0–99999 的中文念法：148 → 一百四十八，10 → 十，2 → 二。 */
export function chineseNumber(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 99_999) return '';
  if (n === 0) return '零';
  const units = ['', '十', '百', '千', '万'];
  const digits = String(n).split('').map(Number);
  let out = '';
  let zero = false;
  digits.forEach((d, i) => {
    const unit = units[digits.length - 1 - i];
    if (d === 0) { zero = out !== ''; return; }
    if (zero) { out += '零'; zero = false; }
    out += (d === 1 && unit === '十' && out === '' ? '' : DIGITS[d]) + unit;
  });
  return out;
}

function numberForms(raw: string): string[] {
  const n = Number(raw);
  if (!Number.isFinite(n)) return [];
  const forms = [raw];
  if (Number.isInteger(n) && n >= 0) forms.push(chineseNumber(n));
  if (!Number.isInteger(n) && n > 0) {
    const [i, f] = raw.split('.');
    if (f) forms.push(`${chineseNumber(Number(i))}点${f.split('').map((d) => DIGITS[Number(d)]).join('')}`);
  }
  if (n === 2) forms.push('两');
  return forms.filter(Boolean);
}

/** 一个结果值（ASCII 表达式）的念法；认不出的形式返回空数组。 */
export function spokenForms(value: string): string[] {
  const v = value.replace(/\s+/g, '');
  let m = v.match(/^(-?\d+(?:\.\d+)?)$/);
  if (m) return numberForms(m[1].replace(/^-/, '')).map((f) => (m![1].startsWith('-') ? `负${f}` : f));
  m = v.match(/^(\d+)\/(\d+)$/);
  if (m) {
    const [a, b] = [numberForms(m[1]), numberForms(m[2])];
    return [`${m[1]}/${m[2]}`, ...b.flatMap((bb) => a.map((aa) => `${bb}分之${aa}`))];
  }
  m = v.match(/^(?:(\d+)\*)?sqrt\((\d+)\)$/);
  if (m) {
    const roots = numberForms(m[2]).map((r) => `根号${r}`);
    if (!m[1]) return roots;
    return numberForms(m[1]).flatMap((k) => roots.flatMap((r) => [`${k}倍${r}`, `${k}${r}`]));
  }
  return [];
}

/** 「不是 / 不等于」是否定，不算说出了答案。 */
const LEAD = '(?:(?<!不)是|(?<!不)等于|得到?|为|=|＝)';
/** 答案后面只能是句子结束、标点或单位：「三角形」「3x」「三十」都不算说出了 3。 */
const FOLLOW = '(?=$|[，。！？、；：,!?;:）)]|\\.(?!\\d)|度|°|厘米|毫米|米|cm|平方|个|人|种|份|元|岁)';

/** 讲稿里用「是 / 等于 / 得……」说出了这个值。 */
export function saysValue(say: string, value: string): boolean {
  const text = say.replace(/\[\[\d+\]\]/g, '').replace(/\s+/g, '');
  return spokenForms(value).some((form) => {
    const escaped = form.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    return new RegExp(`${LEAD}${escaped}${FOLLOW}`).test(text);
  });
}
