// Isolated Git worktrees so parallel threads never touch each other's files.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { WorktreeInfo } from '../../src/types/ipc.js';

export const git = (cwd: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, timeout: 60_000, maxBuffer: 8_000_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim().split(/\r?\n/).slice(-3).join(' ')));
      else resolve(stdout);
    });
  });

export const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** Parses `git worktree list --porcelain`; the first entry is the main checkout. */
export function parseWorktrees(out: string): WorktreeInfo[] {
  return out
    .split(/\r?\n\r?\n/)
    .filter(Boolean)
    .map((block, index) => {
      const info: WorktreeInfo = { path: '', branch: null, head: '', isMain: index === 0 };
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) info.path = path.normalize(line.slice(9));
        else if (line.startsWith('HEAD ')) info.head = line.slice(5, 12);
        else if (line.startsWith('branch ')) info.branch = line.slice(7).replace(/^refs\/heads\//, '');
      }
      return info;
    })
    .filter((w) => w.path);
}

export async function listWorktrees(workspaceDir: string): Promise<WorktreeInfo[]> {
  return parseWorktrees(await git(path.resolve(workspaceDir), ['worktree', 'list', '--porcelain']));
}

async function mustOwn(workspaceDir: string, worktreePath: string): Promise<{ main: WorktreeInfo; target: WorktreeInfo }> {
  const all = await listWorktrees(workspaceDir);
  const target = all.find((w) => path.resolve(w.path) === path.resolve(worktreePath));
  if (!target || target.isMain) throw new Error('Not a linked worktree of this project');
  return { main: all[0], target };
}

export async function createWorktree(workspaceDir: string, name: string): Promise<WorktreeInfo> {
  const slug = slugOf(name);
  if (!slug) throw new Error('Worktree name needs letters or numbers');
  const [main] = await listWorktrees(workspaceDir);
  const dir = path.join(path.dirname(main.path), `${path.basename(main.path)}.worktrees`, slug);
  if (existsSync(dir)) throw new Error('A worktree with that name already exists');
  const branch = `kryto/${slug}`;
  await git(main.path, ['worktree', 'add', '-b', branch, dir]);
  return { path: path.normalize(dir), branch, head: '', isMain: false };
}

/** Commits pending work in the worktree, then merges its branch into the main checkout. */
export async function mergeWorktree(workspaceDir: string, worktreePath: string): Promise<{ merged: boolean; message: string }> {
  const { main, target } = await mustOwn(workspaceDir, worktreePath);
  if (!target.branch) throw new Error('Worktree has no branch');
  if ((await git(target.path, ['status', '--porcelain'])).trim()) {
    await git(target.path, ['add', '-A']);
    await git(target.path, ['-c', 'user.name=KrytoCode', '-c', 'user.email=agent@krytocode.local', 'commit', '-m', `KrytoCode: ${target.branch}`]);
  }
  try {
    const out = await git(main.path, ['merge', '--no-ff', '--no-edit', target.branch]);
    return { merged: true, message: out.trim().split(/\r?\n/)[0] || 'Merged' };
  } catch (error) {
    await git(main.path, ['merge', '--abort']).catch(() => {});
    throw new Error(`Merge failed, main left untouched: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Local branches of the project and the one checked out; empty when the folder is not a git repo. */
export async function listBranches(workspaceDir: string): Promise<{ current: string | null; branches: string[] }> {
  const cwd = path.resolve(workspaceDir);
  try {
    const current = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    const branches = (await git(cwd, ['branch', '--format=%(refname:short)'])).split(/\r?\n/).map((b) => b.trim()).filter(Boolean);
    return { current: current === 'HEAD' ? null : current, branches };
  } catch {
    return { current: null, branches: [] };
  }
}

export async function checkoutBranch(workspaceDir: string, branch: string): Promise<void> {
  if (!/^[\w][\w./-]*$/.test(branch)) throw new Error('Invalid branch name');
  await git(path.resolve(workspaceDir), ['checkout', branch]);
}

export async function removeWorktree(workspaceDir: string, worktreePath: string): Promise<void> {
  const { main, target } = await mustOwn(workspaceDir, worktreePath);
  await git(main.path, ['worktree', 'remove', '--force', target.path]);
  if (target.branch?.startsWith('kryto/')) await git(main.path, ['branch', '-d', target.branch]).catch(() => {});
}
