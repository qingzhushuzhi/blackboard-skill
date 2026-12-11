// 课程结构校验：Phase 1 用来守住手写样板，Phase 3 用来逐拍校验模型产出（docs/blackboard-classroom.md §7）。
import { parseSay } from './timeline.ts';
import type { Beat, BoardItem, FigureProgram, Interaction, Lesson, Target } from './types.ts';

export interface LessonIssue {
  beat: string;
  message: string;
}

const ANSWERING: ReadonlySet<Interaction['kind']> = new Set(['choice', 'judge', 'input', 'predict', 'play']);

/** 讲稿最后一句是不是在向学生提问（反问句「是不是很简单？」也算，交给互动去接）。 */
export function endsWithQuestion(say: string): boolean {
  return /[？?]\s*$/.test(parseSay(say).text.trim());
}

function marksIn(text: string): Set<string> {
  return new Set([...text.matchAll(/\\mark\{([A-Za-z0-9_-]+)\}/g)].map((m) => m[1]));
}

function textOf(item: BoardItem): string {
  return item.kind === 'figure' ? '' : item.text;
}

export function lessonIssues(lesson: Lesson): LessonIssue[] {
  const issues: LessonIssue[] = [];
  const figures = new Map<string, FigureProgram>(lesson.figures.map((f) => [f.id, f]));
  const written = new Map<string, BoardItem>();
  const drawnFigures = new Set<string>();
  const beatIds = new Set<string>();

  const checkTarget = (beat: Beat, target: Target) => {
    if ('problem' in target) {
      if (!lesson.problem.includes(target.problem)) issues.push({ beat: beat.id, message: `题面里没有「${target.problem}」` });
      return;
    }
    if ('item' in target) {
      const item = written.get(target.item);
      if (!item) issues.push({ beat: beat.id, message: `板书项 ${target.item} 还没写` });
      else if (target.span && !marksIn(textOf(item)).has(target.span)) issues.push({ beat: beat.id, message: `${target.item} 里没有片段 ${target.span}` });
      return;
    }
    const figure = figures.get(target.fig);
    if (!figure) issues.push({ beat: beat.id, message: `没有图 ${target.fig}` });
    else if (!figure.objects.some((o) => o.id === target.el)) issues.push({ beat: beat.id, message: `图 ${target.fig} 里没有 ${target.el}` });
  };

  const checkFigureRef = (beat: Beat, figureId: string, elements: string[] = [], param?: string) => {
    const figure = figures.get(figureId);
    if (!figure) { issues.push({ beat: beat.id, message: `没有图 ${figureId}` }); return; }
    if (!drawnFigures.has(figureId)) issues.push({ beat: beat.id, message: `图 ${figureId} 还没画上黑板` });
    for (const el of elements) {
      if (!figure.objects.some((o) => o.id === el)) issues.push({ beat: beat.id, message: `图 ${figureId} 里没有 ${el}` });
    }
    if (param && !figure.params.some((p) => p.id === param)) issues.push({ beat: beat.id, message: `图 ${figureId} 没有参数 ${param}` });
  };

  for (const beat of lesson.beats) {
    if (beatIds.has(beat.id)) issues.push({ beat: beat.id, message: '拍 id 重复' });
    beatIds.add(beat.id);
    if (beat.say.includes('$')) issues.push({ beat: beat.id, message: '讲稿里不能有 LaTeX（字幕直接显示讲稿，公式写在黑板上）' });
    const anchors = parseSay(beat.say).anchors;

    for (const action of beat.actions) {
      if (action.at !== undefined && action.at !== 0 && anchors[action.at] === undefined) {
        issues.push({ beat: beat.id, message: `讲稿里没有锚点 [[${action.at}]]` });
      }
      switch (action.op) {
        case 'write':
          if (written.has(action.item.id)) issues.push({ beat: beat.id, message: `板书项 ${action.item.id} 重复` });
          written.set(action.item.id, action.item);
          if (action.item.kind === 'figure') {
            if (!figures.has(action.item.figure)) issues.push({ beat: beat.id, message: `没有图 ${action.item.figure}` });
            drawnFigures.add(action.item.figure);
          }
          break;
        case 'mark':
        case 'point':
          checkTarget(beat, action.target);
          break;
        case 'arrow':
          checkTarget(beat, action.from);
          checkTarget(beat, action.to);
          break;
        case 'fig':
          checkFigureRef(beat, action.figure, [...(action.show ?? []), ...(action.hide ?? []), ...Object.keys(action.color ?? {})]);
          break;
        case 'fig_play':
          checkFigureRef(beat, action.figure, [], action.param);
          break;
        case 'solid':
        case 'solid_view':
          checkFigureRef(beat, action.figure);
          break;
      }
    }

    const interaction = beat.interaction;
    const asks = endsWithQuestion(beat.say);
    if (asks && !ANSWERING.has(interaction.kind)) {
      issues.push({ beat: beat.id, message: `讲稿在提问，互动却是 ${interaction.kind}` });
    }
    if (interaction.kind === 'check' && asks) issues.push({ beat: beat.id, message: 'check 的问句由系统给，讲稿不要再问' });
    if (interaction.kind === 'choice') {
      if (interaction.answer < 0 || interaction.answer >= interaction.options.length) issues.push({ beat: beat.id, message: '选择题答案越界' });
      if (interaction.feedback.length !== interaction.options.length) issues.push({ beat: beat.id, message: '选项反馈与选项数不一致' });
      if (interaction.feedback.some((f) => f.includes('$'))) issues.push({ beat: beat.id, message: '反馈是口语，不能有 LaTeX' });
    }
    if ((interaction.kind === 'judge' || interaction.kind === 'input')
      && (interaction.feedback.right.includes('$') || interaction.feedback.wrong.includes('$'))) {
      issues.push({ beat: beat.id, message: '反馈是口语，不能有 LaTeX' });
    }
    if (interaction.kind === 'play') checkFigureRef(beat, interaction.figure, [], interaction.param);
  }

  const last = lesson.beats[lesson.beats.length - 1];
  if (last && last.interaction.kind !== 'end') issues.push({ beat: last.id, message: '最后一拍必须是 end' });
  return issues;
}
