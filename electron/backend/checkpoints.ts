// Lightweight pre-edit file checkpoints & diff rewind in <workspace>/.krytocode/checkpoints/<messageId>/.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { buildHunks, rejectHunks } from './hunks.js';
import { atomicWriteFileSync } from './store.js';
import type { CheckpointDiff, CheckpointFileDiff, FileHunks } from '../../src/types/ipc.js';

interface FileEntry {
  relPath: string;
  existed: boolean;
  backupRel?: string;
}

interface Manifest {
  messageId: number;
  createdAt: string;
  workspaceDir: string;
  files: FileEntry[];
}

function safeResolve(workspaceDir: string, relPath: string): string {
  const root = path.resolve(workspaceDir);
  const full = path.resolve(root, relPath);
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Path escapes workspace: ${relPath}`);
  }
  return full;
}

function gitChangedFiles(workspaceDir: string): string[] {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd: workspaceDir,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    });
    return out
      .split(/\r?\n/)
      .map((line) => line.slice(3).trim())
      .filter((p) => p && !p.startsWith('.krytocode/'));
  } catch {
    return [];
  }
}

function simpleLineDiff(before: string, after: string): { type: 'ctx' | 'add' | 'del'; text: string }[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const out: { type: 'ctx' | 'add' | 'del'; text: string }[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max && out.length < 400; i++) {
    const la = a[i];
    const lb = b[i];
    if (la === lb) {
      if (la !== undefined) out.push({ type: 'ctx', text: la });
    } else {
      if (la !== undefined) out.push({ type: 'del', text: la });
      if (lb !== undefined) out.push({ type: 'add', text: lb });
    }
  }
  return out;
}

export class CheckpointManager {
  private dirFor(workspaceDir: string, messageId: number): string {
    return path.join(path.resolve(workspaceDir), '.krytocode', 'checkpoints', String(messageId));
  }

  /** Captures a pre-edit snapshot of the given relative paths (or current git-dirty files) before edits occur. */
  capture(workspaceDir: string, messageId: number, relPaths?: string[]): { filesCount: number } {
    const root = path.resolve(workspaceDir);
    if (!existsSync(root)) throw new Error('Workspace folder does not exist');
    const targets = [...new Set((relPaths && relPaths.length ? relPaths : gitChangedFiles(root)).map((p) => p.replace(/\\/g, '/')))];
    const cpDir = this.dirFor(root, messageId);
    const filesDir = path.join(cpDir, 'files');
    mkdirSync(filesDir, { recursive: true });

    const entries: FileEntry[] = targets.map((relPath, idx) => {
      const full = safeResolve(root, relPath);
      const existed = existsSync(full);
      if (existed) {
        const backupRel = `${idx}.bak`;
        copyFileSync(full, path.join(filesDir, backupRel));
        return { relPath, existed: true, backupRel };
      }
      return { relPath, existed: false };
    });

    const manifest: Manifest = {
      messageId,
      createdAt: new Date().toISOString(),
      workspaceDir: root,
      files: entries,
    };
    atomicWriteFileSync(path.join(cpDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 0o644);
    return { filesCount: entries.length };
  }

  /** Adds one file to the turn's checkpoint just before the agent first changes it. */
  track(workspaceDir: string, messageId: number, relPath: string): void {
    const root = path.resolve(workspaceDir);
    const cpDir = this.dirFor(root, messageId);
    const manifestPath = path.join(cpDir, 'manifest.json');
    const manifest: Manifest = existsSync(manifestPath)
      ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest)
      : { messageId, createdAt: new Date().toISOString(), workspaceDir: root, files: [] };
    if (manifest.files.some((f) => f.relPath === relPath)) return;
    const full = safeResolve(root, relPath);
    const entry: FileEntry = { relPath, existed: existsSync(full) };
    if (entry.existed) {
      mkdirSync(path.join(cpDir, 'files'), { recursive: true });
      entry.backupRel = `t${manifest.files.length}-${Date.now()}.bak`;
      copyFileSync(full, path.join(cpDir, 'files', entry.backupRel));
    }
    manifest.files.push(entry);
    atomicWriteFileSync(manifestPath, JSON.stringify(manifest, null, 2), 0o644);
  }

  /** Finalizes a turn: records any newly modified files since turn start; removes empty checkpoint. */
  finalize(workspaceDir: string, messageId: number): { filesCount: number } {
    const root = path.resolve(workspaceDir);
    const cpDir = this.dirFor(root, messageId);
    const manifestPath = path.join(cpDir, 'manifest.json');
    if (!existsSync(manifestPath)) return { filesCount: 0 };

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
    const nowDirty = gitChangedFiles(root);
    const known = new Set(manifest.files.map((f) => f.relPath));
    for (const relPath of nowDirty) {
      if (!known.has(relPath)) {
        manifest.files.push({ relPath, existed: false });
      }
    }
    if (!manifest.files.length) {
      rmSync(cpDir, { recursive: true, force: true });
      return { filesCount: 0 };
    }
    atomicWriteFileSync(manifestPath, JSON.stringify(manifest, null, 2), 0o644);
    return { filesCount: manifest.files.length };
  }

  diff(workspaceDir: string, messageId: number): CheckpointDiff {
    const root = path.resolve(workspaceDir);
    const cpDir = this.dirFor(root, messageId);
    const manifestPath = path.join(cpDir, 'manifest.json');
    if (!existsSync(manifestPath)) throw new Error('Checkpoint not found');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;

    const files: CheckpointFileDiff[] = manifest.files.map((entry) => {
      const before = entry.existed && entry.backupRel ? readFileSync(path.join(cpDir, 'files', entry.backupRel), 'utf8') : '';
      const full = safeResolve(root, entry.relPath);
      const after = existsSync(full) ? readFileSync(full, 'utf8') : '';
      return {
        path: entry.relPath,
        lines: simpleLineDiff(before, after),
      };
    });

    return {
      messageId: manifest.messageId,
      createdAt: manifest.createdAt,
      files,
    };
  }

  private readSides(root: string, messageId: number) {
    const cpDir = this.dirFor(root, messageId);
    const manifestPath = path.join(cpDir, 'manifest.json');
    if (!existsSync(manifestPath)) throw new Error('Checkpoint not found');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
    return manifest.files.map((entry) => {
      const full = safeResolve(root, entry.relPath);
      return {
        entry,
        full,
        before: entry.existed && entry.backupRel ? readFileSync(path.join(cpDir, 'files', entry.backupRel), 'utf8') : '',
        after: existsSync(full) ? readFileSync(full, 'utf8') : '',
      };
    });
  }

  hunks(workspaceDir: string, messageId: number): FileHunks[] {
    return this.readSides(path.resolve(workspaceDir), messageId)
      .map(({ entry, before, after }) => ({ path: entry.relPath, hunks: buildHunks(before, after) }))
      .filter((f) => f.hunks.length);
  }

  /** Reverts only the rejected hunks; the file is rewritten atomically. */
  applyHunks(workspaceDir: string, messageId: number, rejected: { path: string; hunkIds: number[] }[]): { revertedCount: number } {
    let revertedCount = 0;
    for (const { entry, full, before, after } of this.readSides(path.resolve(workspaceDir), messageId)) {
      const ids = new Set(rejected.find((r) => r.path === entry.relPath)?.hunkIds ?? []);
      if (!ids.size) continue;
      atomicWriteFileSync(full, rejectHunks(before, after, ids), 0o644);
      revertedCount += ids.size;
    }
    return { revertedCount };
  }

  revert(workspaceDir: string, messageId: number): { ok: true; restoredCount: number } {
    const root = path.resolve(workspaceDir);
    const cpDir = this.dirFor(root, messageId);
    const manifestPath = path.join(cpDir, 'manifest.json');
    if (!existsSync(manifestPath)) throw new Error('Checkpoint not found');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;

    let restoredCount = 0;
    for (const entry of manifest.files) {
      const full = safeResolve(root, entry.relPath);
      if (entry.existed && entry.backupRel) {
        mkdirSync(path.dirname(full), { recursive: true });
        copyFileSync(path.join(cpDir, 'files', entry.backupRel), full);
        restoredCount++;
      } else if (!entry.existed && existsSync(full)) {
        unlinkSync(full);
        restoredCount++;
      }
    }

    return { ok: true, restoredCount };
  }
}
