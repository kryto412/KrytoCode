// How a task stands, for the mark beside it.
import type { Message, Thread } from '../types';
import { outcome } from './reply.ts';

/** 'turn' waits for the user, 'working' runs, 'kept' ended in a kept change, 'bad' went wrong, 'quiet' needs nothing. */
export type State = 'turn' | 'working' | 'kept' | 'bad' | 'quiet';

/** The task whose reply is being written, and the one whose agent waits for an answer. */
export interface Now {
  workingId?: string;
  needsYouId?: string;
}

export function taskState(thread: Thread, messages: Message[] = [], { workingId, needsYouId }: Now): State {
  if (thread.id === needsYouId) return 'turn';
  if (thread.id === workingId) return 'working';
  if (outcome(messages, thread.status).review) return 'turn';
  const last = messages.at(-1);
  if (last?.error && last.text !== 'Stopped.') return 'bad';
  const change = messages.filter((m) => m.checkpoint).at(-1)?.checkpoint;
  return change?.kept && !change.reverted ? 'kept' : 'quiet';
}
