import type {NeedsInput} from '@/lib/pipeline/needs-input';

// #1827: the app writes the question for a typed entry (no photo) the model calls
// not food, so the wording does not depend on what the model returns or on its
// language. Photo entries keep the model's own question.
export function shownQuestion(question: NeedsInput, photoUrl: string | null | undefined, typedQuestion: string): string {
  return question.short === 'No food found' && !photoUrl ? typedQuestion : question.question;
}
