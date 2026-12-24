import { explainSystem, explainRequest, partKey, readExplanations } from '../lib/explain';
import { errorMessage, platform } from '../lib/platform';
import { countChanges } from '../lib/reply';
import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { CheckpointDiff, DiffHunk, FileHunks, VerifyResult } from '../types/ipc';
import type { Message, Model, Thread } from '../types';
import type { ToastState } from './useToast';
import { answerIn, tr, trn } from '../lib/i18n';

export type ReviewState = { workspaceDir: string; diff: CheckpointDiff; hunks?: FileHunks[]; threadId: string | null };

/** The files of an open review, each with its changed parts. */
export const reviewFiles = (review: ReviewState): { path: string; hunks: (Omit<DiffHunk, 'id'> & { id?: number })[] }[] =>
  review.hunks ?? review.diff.files.map((f) => ({ path: f.path, hunks: [{ oldStart: 1, newStart: 1, lines: f.lines }] }));

type Deps = {
  activeId: string | null;
  setStatus: (threadId: string, status: Thread['status']) => void;
  patch: (threadId: string, messageId: number, change: (message: Message) => Message) => void;
  setToast: Dispatch<SetStateAction<ToastState | null>>;
};

type CheckpointCheck = NonNullable<NonNullable<Message['checkpoint']>['check']>;

export function projectCheckStatus(result: VerifyResult | null): CheckpointCheck {
  if (!result) return { state: 'unavailable' };
  if (result.skipped) return { state: 'unconfigured' };
  return {
    state: result.ok ? 'passed' : 'failed',
    command: result.command,
    detail: result.ok ? undefined : [tr('Exit code {code}', { code: result.exitCode }), ...result.errors.slice(0, 4)].join('\n').slice(0, 600),
  };
}

/** The file-checkpoint diff viewer and revert, for replies that edited the workspace. */
export function useCheckpoints({ activeId, setStatus, setToast, patch }: Deps) {
  const [review, setReview] = useState<ReviewState | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const checking = useRef(false);
  const reverting = useRef(false);

  const openReview = async (cp: { workspaceDir: string; filesCount: number }, messageId: number, threadId: string | null = activeId) => {
    if (!window.krytocode?.checkpoints || checking.current) return;
    try {
      const cps = window.krytocode.checkpoints;
      const hunks = await cps.hunks?.(cp.workspaceDir, messageId).catch(() => undefined);
      const diff: CheckpointDiff = hunks?.length
        ? { messageId, createdAt: '', files: [] }
        : await cps.diff(cp.workspaceDir, messageId);
      if (checking.current) return;
      setReview({ workspaceDir: cp.workspaceDir, diff, hunks: hunks?.length ? hunks : undefined, threadId });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  const revertCheckpoint = async (cpWorkspace: string, messageId: number, threadId: string | null = activeId) => {
    if (!window.krytocode?.checkpoints || reverting.current || checking.current) return;
    reverting.current = true;
    try {
      const res = await window.krytocode.checkpoints.revert(cpWorkspace, messageId);
      setReview(null);
      if (threadId) {
        patch(threadId, messageId, (m) => m.checkpoint ? { ...m, checkpoint: { ...m.checkpoint, reverted: true } } : m);
        setStatus(threadId, 'done');
      }
      setToast({ text: trn(res.restoredCount, 'Undone: {n} file is back to how it was', 'Undone: {n} files are back to how they were') });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    } finally {
      reverting.current = false;
    }
  };

  /** Keeps the open review's change, first putting back the parts the user left out. */
  const keepReview = async (leftOut: { path: string; hunkIds: number[] }[]) => {
    if (!review || !window.krytocode?.checkpoints || reverting.current || checking.current) return;
    reverting.current = true;
    const { workspaceDir, threadId, diff: { messageId } } = review;
    try {
      const removed = leftOut.length ? (await window.krytocode.checkpoints.applyHunks(workspaceDir, messageId, leftOut)).revertedCount : 0;
      const files = removed ? await window.krytocode.checkpoints.hunks(workspaceDir, messageId).then(countChanges, () => undefined) : undefined;
      setReview(null);
      if (threadId) {
        // Leaving parts out changes the files again, so an earlier check result no longer counts.
        patch(threadId, messageId, (m) => m.checkpoint
          ? { ...m, checkpoint: { ...m.checkpoint, kept: true, ...(files && { files, filesCount: files.length }), ...(removed && m.checkpoint.check ? { check: { state: 'idle' as const } } : {}) } }
          : m);
        setStatus(threadId, 'done');
      }
      setToast({ text: removed ? trn(removed, 'Kept, without the part you left out', 'Kept, without the {n} parts you left out') : tr('Kept the change') });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    } finally {
      reverting.current = false;
    }
  };

  /** Asks the model in use what each part of the open review does. The answers are kept with the reply. */
  const explainReview = async (model: Model) => {
    if (!review?.threadId || explaining) return;
    const { threadId, diff: { messageId } } = review;
    const parts = reviewFiles(review).flatMap((f) => f.hunks.map((h) => ({ path: f.path, lines: h.lines })));
    setExplaining(true);
    try {
      let answer = '';
      await platform.chat(
        { provider: model.provider, modelId: model.modelId, system: explainSystem(answerIn()), messages: [{ role: 'user', content: explainRequest(parts) }] },
        (text) => (answer += text),
        AbortSignal.timeout(180_000),
      );
      const words = readExplanations(answer, parts.length);
      const found = Object.fromEntries(parts.flatMap((part, i) => (words[i] ? [[partKey(part), words[i]]] : [])));
      if (!Object.keys(found).length) throw new Error(tr('{name} did not explain the change. Try again, or choose another model.', { name: model.name }));
      patch(threadId, messageId, (m) => (m.checkpoint ? { ...m, checkpoint: { ...m.checkpoint, explained: { ...m.checkpoint.explained, ...found } } } : m));
    } catch (error) {
      setToast({ text: errorMessage(error) });
    } finally {
      setExplaining(false);
    }
  };

  const runProjectCheck = async (threadId: string, messageId: number, workspaceDir: string) => {
    const verifier = window.krytocode?.verify;
    if (!verifier || checking.current || reverting.current) return;
    checking.current = true;
    setCheckingId(messageId);
    const update = (check: CheckpointCheck) =>
      patch(threadId, messageId, (m) => m.checkpoint?.check && !m.checkpoint.reverted
        ? { ...m, checkpoint: { ...m.checkpoint, check } }
        : m);
    update({ state: 'running' });
    try {
      const result = await verifier.run(workspaceDir);
      update(projectCheckStatus(result));
      if (result.skipped) setToast({ text: tr('Set a check command under +, Verify until green.') });
    } catch (error) {
      update({ state: 'unavailable', detail: error instanceof Error ? error.message : String(error) });
    } finally {
      checking.current = false;
      setCheckingId(null);
    }
  };

  return { explaining, explainReview, review, setReview, openReview, keepReview, revertCheckpoint, checkingId, runProjectCheck };
}
