import type { Thread } from '../types';

/** The last part of a folder path. */
export const folderName = (dir: string) => dir.split(/[/\\]/).filter(Boolean).pop() ?? dir;

/** The folder a task works in. Tasks from older versions did not record one, so they use the open project. */
export const workspaceOf = (thread: Thread | undefined, open: string | null): string | null =>
  thread?.worktree?.path ?? (thread?.workspace === undefined ? open : thread.workspace);

/** The heading a task is listed under. Conversations without a project used to be filed under "Chats". */
export function projectOf(thread: Thread): { key: string; name: string } {
  if (thread.workspace) return { key: thread.workspace, name: folderName(thread.workspace) };
  const name = thread.folder === 'Chats' ? 'No project' : thread.folder;
  return { key: name, name };
}
