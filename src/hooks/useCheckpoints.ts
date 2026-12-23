import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { CheckpointDiff, FileHunks, VerifyResult } from '../types/ipc';
import type { Message, Thread } from '../types';
import type { ToastState } from './useToast';

export type DiffModalState = { workspaceDir: string; diff: CheckpointDiff; hunks?: FileHunks[]; threadId: string | null };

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
    detail: result.ok ? undefined : [`Exit code ${result.exitCode}`, ...result.errors.slice(0, 4)].join('\n').slice(0, 600),
  };
}

/** The file-checkpoint diff viewer and revert, for replies that edited the workspace. */
export function useCheckpoints({ activeId, setStatus, setToast, patch }: Deps) {
  const [diffModal, setDiffModal] = useState<DiffModalState | null>(null);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const checking = useRef(false);
  const reverting = useRef(false);

  const openCheckpointDiff = async (cp: { workspaceDir: string; filesCount: number }, messageId: number) => {
    if (!window.krytocode?.checkpoints || checking.current) return;
    try {
      const cps = window.krytocode.checkpoints;
      const hunks = await cps.hunks?.(cp.workspaceDir, messageId).catch(() => undefined);
      const diff: CheckpointDiff = hunks?.length
        ? { messageId, createdAt: '', files: [] }
        : await cps.diff(cp.workspaceDir, messageId);
      if (checking.current) return;
      setDiffModal({ workspaceDir: cp.workspaceDir, diff, hunks: hunks?.length ? hunks : undefined, threadId: activeId });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  const revertCheckpoint = async (cpWorkspace: string, messageId: number, threadId: string | null = activeId) => {
    if (!window.krytocode?.checkpoints || reverting.current || checking.current) return;
    reverting.current = true;
    try {
      const res = await window.krytocode.checkpoints.revert(cpWorkspace, messageId);
      setDiffModal(null);
      if (threadId) {
        patch(threadId, messageId, (m) => m.checkpoint ? { ...m, checkpoint: { ...m.checkpoint, reverted: true } } : m);
        setStatus(threadId, 'done');
      }
      setToast({ text: `Reverted ${res.restoredCount} file${res.restoredCount === 1 ? '' : 's'} to pre-edit checkpoint` });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    } finally {
      reverting.current = false;
    }
  };

  const invalidateCheck = (threadId: string, messageId: number) =>
    patch(threadId, messageId, (m) => m.checkpoint?.check
      ? { ...m, checkpoint: { ...m.checkpoint, check: { state: 'idle' } } }
      : m);

  const runProjectCheck = async (threadId: string, messageId: number, workspaceDir: string) => {
    const verifier = window.krytocode?.verify;
    if (!verifier || checking.current || reverting.current || diffModal) return;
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
      if (result.skipped) setToast({ text: 'Set a check command under Attach & Tools → Verify until green.' });
    } catch (error) {
      update({ state: 'unavailable', detail: error instanceof Error ? error.message : String(error) });
    } finally {
      checking.current = false;
      setCheckingId(null);
    }
  };

  return { diffModal, setDiffModal, openCheckpointDiff, revertCheckpoint, invalidateCheck, checkingId, runProjectCheck };
}
