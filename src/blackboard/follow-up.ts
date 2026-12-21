import { parseSay } from './timeline.ts';
import type { AnyItem, Lesson, Target } from './types.ts';

export interface FollowUp {
  about?: AnyItem;
  idea?: string;
}

/** Keep the student's problem, selected writing and question separate from instructions. */
export function followUpPrompt(lesson: Lesson, index: number, request: FollowUp, question: string, port: number): string {
  const beat = lesson.beats[index];
  const item = request.about;
  const target: Target | null = !item ? null : item.kind === 'problem' ? { problem: lesson.problem } : { item: item.id };
  const detail = item?.kind === 'figure'
    ? { figureId: item.figure, elements: lesson.figures.find((f) => f.id === item.figure)?.objects.map((o) => o.id) }
    : item && item.kind !== 'problem' ? { text: item.text } : undefined;
  const context = {
    lessonId: lesson.id,
    title: lesson.title,
    port,
    problem: lesson.problem,
    afterBeatId: beat.id,
    say: parseSay(beat.say).text,
    prompt: 'prompt' in beat.interaction ? beat.interaction.prompt : undefined,
    target,
    detail,
    mode: request.idea ? 'idea' : 'ask',
    question: question.trim(),
  };
  return '[Blackboard Follow-up]\n' + JSON.stringify(context, null, 2);
}
