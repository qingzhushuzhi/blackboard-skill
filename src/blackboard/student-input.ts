import { equivalent } from '../lib/algebra-check.ts';
import { latexToExpr } from '../lib/latex-expr.ts';
import type { Interaction } from './types.ts';

const ACK = /^(?:ok|okay|好|好的|好吧|嗯+|哦+|噢+|行|可以|收到|明白|明白了|懂了|知道了|清楚了|对|是的|没问题|继续|go)[!！。.~～]*$/i;

export function isAcknowledgement(text: string): boolean {
  return ACK.test(text.trim().replace(/\s+/g, ''));
}

/** Never strip unknown operators: dropping the minus sign in “−3” would reverse the answer. */
export function checkInput(raw: string, interaction: Extract<Interaction, { kind: 'input' }>): boolean {
  let value = raw.trim();
  if (interaction.unit && value.endsWith(interaction.unit)) value = value.slice(0, -interaction.unit.length);
  const given = latexToExpr(value, { stripUnits: false });
  const expected = latexToExpr(interaction.value);
  if (!given || !expected) return false;
  const result = equivalent(given, expected);
  return result.equivalent && !result.error;
}
