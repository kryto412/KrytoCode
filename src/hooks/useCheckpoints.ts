import { useState, type Dispatch, type SetStateAction } from 'react';
import type { CheckpointDiff, FileHunks } from '../types/ipc';
import type { Thread } from '../types';
import type { ToastState } from './useToast';

export type DiffModalState = { workspaceDir: string; diff: CheckpointDiff; hunks?: FileHunks[]; threadId: string | null };

type Deps = {
  activeId: string | null;
  setStatus: (threadId: string, status: Thread['status']) => void;
  setToast: Dispatch<SetStateAction<ToastState | null>>;
};

/** The file-checkpoint diff viewer and revert, for replies that edited the workspace. */
export function useCheckpoints({ activeId, setStatus, setToast }: Deps) {
  const [diffModal, setDiffModal] = useState<DiffModalState | null>(null);

  const openCheckpointDiff = async (cp: { workspaceDir: string; filesCount: number }, messageId: number) => {
    if (!window.krytocode?.checkpoints) return;
    try {
      const cps = window.krytocode.checkpoints;
      const hunks = await cps.hunks?.(cp.workspaceDir, messageId).catch(() => undefined);
      const diff: CheckpointDiff = hunks?.length
        ? { messageId, createdAt: '', files: [] }
        : await cps.diff(cp.workspaceDir, messageId);
      setDiffModal({ workspaceDir: cp.workspaceDir, diff, hunks: hunks?.length ? hunks : undefined, threadId: activeId });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  const revertCheckpoint = async (cpWorkspace: string, messageId: number) => {
    if (!window.krytocode?.checkpoints) return;
    try {
      const res = await window.krytocode.checkpoints.revert(cpWorkspace, messageId);
      setDiffModal(null);
      if (activeId) setStatus(activeId, 'done');
      setToast({ text: `Reverted ${res.restoredCount} file${res.restoredCount === 1 ? '' : 's'} to pre-edit checkpoint` });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  return { diffModal, setDiffModal, openCheckpointDiff, revertCheckpoint };
}
