// The star tiles: their shape, and which change or task each one stands for.
import type { Message, Thread } from '../types';
import { outcome } from './reply.ts';

/** Gold is your turn, glazed is kept, a moving outline is the AI at work, a plain outline needs nothing, red went wrong. */
export type StarState = 'kept' | 'turn' | 'working' | 'quiet' | 'bad';

export interface WallTile {
  state: 'kept' | 'turn' | 'working';
  threadId: string;
  messageId: number;
  title: string;
}

/** The reply being written, and the task whose agent waits for an answer. */
export interface Now {
  workingId?: string;
  needsYouId?: string;
}

/** Glazes: body, shadow, light. */
export const GLAZES = [
  ['#2f9f97', '#0f5f66', '#e9f0e6'],
  ['#1f6fae', '#123f77', '#8fd3cb'],
  ['#3bb3a6', '#17707a', '#f0f4ea'],
  ['#245f9c', '#0f3563', '#e9f0e6'],
  ['#177f86', '#0c4a58', '#8fd3cb'],
] as const;
export const GOLD = ['#efb65a', '#a8671a', '#fff4da'] as const;
export const PATTERNS = 3;

/** Which glaze and pattern a change gets: always the same for one change. */
export const seedOf = (messageId: number): number => (Math.imul(messageId % 0x7fffffff, 0x9e3779b1) >>> 8) % (GLAZES.length * PATTERNS);

const NOTCH = 0.7654;
const at = (cx: number, cy: number, r: number, angle: number) => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
const path = (points: number[][]) => `M${points.map((p) => p.map((n) => n.toFixed(2)).join(' ')).join('L')}Z`;

/** The eight-pointed star. */
export const starPath = (cx: number, cy: number, r: number, turn = 0) =>
  path(Array.from({ length: 16 }, (_, i) => at(cx, cy, i % 2 ? r * NOTCH : r, turn + (i * Math.PI) / 8)));

export const octagonPath = (cx: number, cy: number, r: number) =>
  path(Array.from({ length: 8 }, (_, i) => at(cx, cy, r, Math.PI / 8 + (i * Math.PI) / 4)));

export const petalsPath = (cx: number, cy: number, r: number, turn = 0) =>
  Array.from({ length: 8 }, (_, i) => {
    const a = turn + (i * Math.PI) / 4;
    return path([at(cx, cy, r * 0.68, a), at(cx, cy, r * 0.42, a + 0.36), at(cx, cy, r * 0.2, a), at(cx, cy, r * 0.42, a - 0.36)]);
  }).join('');

/** The cross between four stars that stand `size` apart, centred on the corner where they meet. */
export function crossPath(x: number, y: number, size: number): string {
  const r = size / 2 - 1;
  const corners = [[1, 1, Math.PI], [1, -1, Math.PI / 2], [-1, -1, 0], [-1, 1, -Math.PI / 2]];
  return path(corners.flatMap(([sx, sy, from]) => Array.from({ length: 5 }, (_, i) => at(x + (sx * size) / 2, y + (sy * size) / 2, i % 2 ? r * NOTCH : r, from + (i * Math.PI) / 8))));
}

const isKept = (m: Message) => Boolean(m.checkpoint?.kept && !m.checkpoint.reverted);

/** Every change the user kept, oldest first, then what waits for them and what is being worked on. */
export function wallTiles(threads: Thread[], messages: Record<string, Message[]>, { workingId, needsYouId }: Now): WallTile[] {
  const kept: WallTile[] = [];
  const open: WallTile[] = [];
  for (const thread of threads) {
    const list = messages[thread.id] ?? [];
    // A copied chat brings its replies along, but each change was made only once.
    const before = new Set((messages[thread.forkedFrom?.id ?? ''] ?? []).filter((m) => m.checkpoint).map((m) => m.text));
    const tile = (state: WallTile['state'], messageId: number): WallTile => ({ state, threadId: thread.id, messageId, title: thread.title });
    for (const m of list) if (isKept(m) && !before.has(m.text)) kept.push(tile('kept', m.id));
    if (thread.id === workingId) open.push(tile(thread.id === needsYouId ? 'turn' : 'working', list.at(-1)?.id ?? 0));
    else {
      const { review } = outcome(list, thread.status);
      if (review) open.push(tile('turn', review.messageId));
    }
  }
  const rank = (t: WallTile) => (t.state === 'turn' ? 0 : 1);
  return [...kept.sort((a, b) => a.messageId - b.messageId), ...open.sort((a, b) => rank(a) - rank(b) || a.messageId - b.messageId)];
}

/** The newest tiles that fit. Whole rows go, so the others keep their column. */
export const visibleTiles = <T>(tiles: T[], room: number, columns: number): T[] =>
  room < 1 ? [] : tiles.slice(Math.max(0, Math.ceil((tiles.length - room) / columns) * columns));

/** The star beside a task: what it needs, or the last change that was kept in it. */
export function taskStar(thread: Thread, messages: Message[] = [], { workingId, needsYouId }: Now): { state: StarState; seed: number } {
  if (thread.id === needsYouId) return { state: 'turn', seed: 0 };
  if (thread.id === workingId) return { state: 'working', seed: 0 };
  if (outcome(messages, thread.status).review) return { state: 'turn', seed: 0 };
  const last = messages.at(-1);
  if (last?.error && last.text !== 'Stopped.') return { state: 'bad', seed: 0 };
  const change = messages.filter((m) => m.checkpoint).at(-1);
  return change && isKept(change) ? { state: 'kept', seed: seedOf(change.id) } : { state: 'quiet', seed: 0 };
}
