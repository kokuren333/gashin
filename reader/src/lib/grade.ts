// Grading (client side, after the grading JSON is fetched). Pure.
import type { GradingEntry, PublicQuestion } from './types';
import type { Outcome } from './render';
import { inputKind } from './render';

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');

export function grade(q: PublicQuestion, e: GradingEntry, answer: string[]): Outcome {
  const g = e.grading;
  const perOption: Outcome['perOption'] = {};
  const picked = new Set(answer);
  const correctSet = new Set<string>(
    g.type === 'exact_set' ? g.answerLabels || []
      : g.type === 'accepted_sets' ? (g.acceptedLabelSets || []).find((s) => sameSet(s, answer)) || (g.acceptedLabelSets || [])[0] || []
        : g.type === 'exact_sequence' ? g.answerSequence || [] : [],
  );
  const kind = inputKind(q);
  for (const o of q.options || []) {
    if (g.type === 'excluded' || g.type === 'all_correct' || kind === 'numeric') { perOption[o.label] = 'none'; continue; }
    const p = picked.has(o.label), c = correctSet.has(o.label);
    perOption[o.label] = p && c ? 'picked-correct' : p && !c ? 'picked-wrong' : !p && c ? 'missed' : 'none';
  }
  if (g.type === 'excluded') return { result: 'excluded', perOption };
  if (g.type === 'all_correct') return { result: 'all_correct', perOption };
  if (!answer.length || (kind === 'numeric' && !answer[0])) return { result: 'unanswered', perOption };
  let ok = false;
  switch (g.type) {
    case 'exact_set': ok = sameSet(answer, g.answerLabels || []); break;
    case 'accepted_sets': ok = (g.acceptedLabelSets || []).some((s) => sameSet(s, answer)) || (!!g.answerLabels?.length && sameSet(answer, g.answerLabels)); break;
    case 'exact_sequence': ok = (g.answerSequence || []).join('\u0000') === answer.join('\u0000'); break;
    case 'exact_numeric': ok = (g.answerValuePrinted ?? String(g.answerValue)) === answer[0]; break; // printed-string comparison
    default: ok = false;
  }
  return { result: ok ? 'correct' : 'incorrect', perOption };
}
