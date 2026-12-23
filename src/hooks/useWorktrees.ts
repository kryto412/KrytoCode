import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Message, Thread } from '../types';
import type { ToastState } from './useToast';
import { tr } from '../lib/i18n';

type Deps = {
  workspaceDir: string | null;
  thread: Thread | undefined;
  setThreads: Dispatch<SetStateAction<Thread[]>>;
  setMessagesByThread: Dispatch<SetStateAction<Record<string, Message[]>>>;
  setActiveId: Dispatch<SetStateAction<string | null>>;
  setEditing: Dispatch<SetStateAction<{ threadId: string; messageId: number } | null>>;
  setDraft: Dispatch<SetStateAction<string>>;
  input: RefObject<HTMLTextAreaElement | null>;
  setToast: Dispatch<SetStateAction<ToastState | null>>;
};

/** Git worktree threads: start one from the workspace, and merge it back into main. */
export function useWorktrees({ workspaceDir, thread, setThreads, setMessagesByThread, setActiveId, setEditing, setDraft, input, setToast }: Deps) {
  const newWorktree = async () => {
    if (!workspaceDir || !window.krytocode?.worktrees) return;
    try {
      const name = `kryto-${Date.now().toString(36)}`;
      const info = await window.krytocode.worktrees.create(workspaceDir, name);
      const id = `t-${Date.now()}`;
      const created: Thread = {
        id,
        folder: 'Worktrees',
        title: 'New worktree thread',
        worktree: { path: info.path, branch: info.branch ?? name },
        workspace: workspaceDir,
      };
      setThreads((all) => [created, ...all]);
      setMessagesByThread((all) => ({ ...all, [id]: [] }));
      setActiveId(id);
      setEditing(null);
      setDraft('');
      input.current?.focus();
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  const mergeWorktree = async () => {
    const wt = thread?.worktree;
    const tid = thread?.id;
    if (!wt || !tid || !workspaceDir || !window.krytocode?.worktrees) return;
    try {
      const res = await window.krytocode.worktrees.merge(workspaceDir, wt.path);
      setToast({
        text: res.message || (res.merged ? tr('Merged to main') : tr('Merge failed')),
        action: res.merged
          ? {
              label: tr('Remove the separate copy'),
              run: () =>
                void window.krytocode?.worktrees
                  ?.remove(workspaceDir, wt.path)
                  .then(() => {
                    setThreads((all) => all.map((t) => (t.id === tid ? { ...t, worktree: undefined } : t)));
                    setToast({ text: tr('The separate copy was removed') });
                  })
                  .catch((error) => setToast({ text: error instanceof Error ? error.message : String(error) })),
            }
          : undefined,
      });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  return { newWorktree, mergeWorktree };
}
