// Line diff grouped into hunks, so each change can be accepted or rejected on its own.
import type { DiffHunk, HunkLine } from '../../src/types/ipc.js';

type Kind = 'ctx' | 'add' | 'del';
type Op = { type: Kind; text: string; hunk: number };
const CONTEXT = 3;

/** LCS diff of two files; very large changes collapse into replace-all. */
function diffOps(a: string[], b: string[]): { type: Kind; text: string }[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const am = a.slice(head, a.length - tail);
  const bm = b.slice(head, b.length - tail);
  const mid: { type: Kind; text: string }[] = [];
  if (am.length * bm.length > 4_000_000) {
    am.forEach((text) => mid.push({ type: 'del', text }));
    bm.forEach((text) => mid.push({ type: 'add', text }));
  } else {
    const w = bm.length + 1;
    const dp = new Uint32Array((am.length + 1) * w);
    for (let i = am.length - 1; i >= 0; i--)
      for (let j = bm.length - 1; j >= 0; j--)
        dp[i * w + j] = am[i] === bm[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < am.length && j < bm.length) {
      if (am[i] === bm[j]) {
        mid.push({ type: 'ctx', text: am[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) mid.push({ type: 'del', text: am[i++] });
      else mid.push({ type: 'add', text: bm[j++] });
    }
    while (i < am.length) mid.push({ type: 'del', text: am[i++] });
    while (j < bm.length) mid.push({ type: 'add', text: bm[j++] });
  }
  return [
    ...a.slice(0, head).map((text) => ({ type: 'ctx' as const, text })),
    ...mid,
    ...a.slice(a.length - tail).map((text) => ({ type: 'ctx' as const, text })),
  ];
}

/** Tags each change with a hunk id; changes more than 2*CONTEXT unchanged lines apart start a new hunk. */
function tag(ops: { type: Kind; text: string }[]): Op[] {
  const out: Op[] = ops.map((o) => ({ ...o, hunk: -1 }));
  let hunk = -1;
  let gap = Infinity;
  for (const op of out) {
    if (op.type === 'ctx') {
      gap++;
      continue;
    }
    if (gap > CONTEXT * 2) hunk++;
    gap = 0;
    op.hunk = hunk;
  }
  return out;
}

const split = (text: string) => text.split(/\r?\n/);

export function buildHunks(before: string, after: string): DiffHunk[] {
  const ops = tag(diffOps(split(before), split(after)));
  const count = ops.reduce((m, o) => Math.max(m, o.hunk + 1), 0);
  const hunks: DiffHunk[] = [];
  for (let h = 0; h < count; h++) {
    const first = ops.findIndex((o) => o.hunk === h);
    let last = first;
    ops.forEach((o, i) => {
      if (o.hunk === h) last = i;
    });
    const from = Math.max(0, first - CONTEXT);
    const to = Math.min(ops.length, last + CONTEXT + 1);
    const lines: HunkLine[] = ops.slice(from, to).map((o) => ({ type: o.type, text: o.text }));
    hunks.push({
      id: h,
      oldStart: ops.slice(0, from).filter((o) => o.type !== 'add').length + 1,
      newStart: ops.slice(0, from).filter((o) => o.type !== 'del').length + 1,
      lines,
    });
  }
  return hunks;
}

/** Rebuilds the file with every hunk in `rejected` reverted to its "before" text. */
export function rejectHunks(before: string, after: string, rejected: Set<number>): string {
  const ops = tag(diffOps(split(before), split(after)));
  const eol = after.includes('\r\n') ? '\r\n' : '\n';
  return ops
    .filter((o) => o.type === 'ctx' || (o.type === 'add' ? !rejected.has(o.hunk) : rejected.has(o.hunk)))
    .map((o) => o.text)
    .join(eol);
}
