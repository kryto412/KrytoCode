// Reads a model's reply: the parts the chat draws differently, and how a task ended.
import type { Message, Thread } from '../types';
import { msg, tr, trn } from './i18n.ts';

/** Reasoning and tool blocks, and fenced code. Unclosed blocks run to the end, so streaming renders correctly. */
const BLOCK = /<(think|thinking|tool|tool_call)>([\s\S]*?)(?:<\/\1>|$)|```([^\n`]*)\n([\s\S]*?)(?:```|$)/g;
const NEXT_STEPS = /<next_steps>[\s\S]*?(?:<\/next_steps>|$)/g;

export type ReplyPart = { at: number; text: string } & ({ kind: 'text' | 'think' | 'tool' } | { kind: 'code'; language: string });

export function replyParts(text: string): ReplyPart[] {
  const parts: ReplyPart[] = [];
  let end = 0;
  const plain = (to: number) => {
    // Only blank lines are cut from the front: the first line's indent can matter in a nested list.
    const chunk = text.slice(end, to).replace(/^(?:[ \t]*\n)+/, '').trimEnd();
    if (chunk) parts.push({ kind: 'text', at: end, text: chunk });
  };
  for (const match of text.matchAll(BLOCK)) {
    const [whole, tag, inner, language, code] = match;
    plain(match.index);
    if (tag) parts.push({ kind: tag.startsWith('tool') ? 'tool' : 'think', at: match.index, text: inner.trim() });
    else parts.push({ kind: 'code', at: match.index, language: language.trim(), text: code.replace(/\n$/, '') });
    end = match.index + whole.length;
  }
  plain(text.length);
  return parts;
}

/** What the model wrote after its last step: its own account of the work, without code or suggestions. */
export function closingWords(text: string): string {
  const parts = replyParts(text.replace(NEXT_STEPS, ''));
  return parts
    .slice(parts.map((p) => p.kind).lastIndexOf('tool') + 1)
    .filter((p) => p.kind === 'text')
    .map((p) => p.text)
    .join('\n\n')
    .trim();
}

type Checkpoint = NonNullable<Message['checkpoint']>;

export interface Outcome {
  text: string;
  /** Set while a change waits for the user's decision. */
  review?: { messageId: number; checkpoint: Checkpoint };
}

const CHECK: Partial<Record<NonNullable<Checkpoint['check']>['state'], string>> = {
  passed: msg('project check passed'),
  failed: msg('project check failed'),
};

/** True while a change is neither kept nor undone. */
export const needsReview = (cp?: Checkpoint): cp is Checkpoint => Boolean(cp && !cp.reverted && !cp.kept);

/** One line on how a task ended, from its last reply. A task only waits for a review while its status says so. */
export function outcome(messages: Message[], status: Thread['status'] = 'review'): Outcome {
  const last = [...messages].reverse().find((m) => m.from === 'agent');
  if (!last) return { text: tr('Not started') };
  const cp = last.checkpoint;
  if (cp?.reverted) return { text: tr('The change was undone') };
  if (cp) {
    const waiting = needsReview(cp) && status === 'review';
    const parts = [trn(cp.filesCount, '{n} file changed', '{n} files changed'), cp.check && tr(CHECK[cp.check.state] ?? ''), cp.kept ? tr('kept') : waiting && tr('waiting for your review')];
    return { text: parts.filter(Boolean).join(', '), review: waiting ? { messageId: last.id, checkpoint: cp } : undefined };
  }
  if (last.error) return { text: last.text === 'Stopped.' ? tr('You stopped it') : tr('Stopped with an error') };
  const words = closingWords(last.text).split('\n').find((l) => l.trim()) ?? '';
  return { text: words.replace(/^[#>\-*\s]+/, '').replace(/[*_`]+/g, '').trim().slice(0, 140) || (last.text.trim() ? tr('Ended without a closing message') : tr('Stopped before it answered')) };
}

/** The tasks to offer on the home screen: those waiting for a review first, then the newest. */
export function pickups(threads: Thread[], messages: Record<string, Message[]>, limit: number) {
  const all = threads.filter((t) => messages[t.id]?.length).map((thread) => ({ thread, ...outcome(messages[thread.id], thread.status) }));
  return [...all.filter((p) => p.review), ...all.filter((p) => !p.review)].slice(0, limit);
}
