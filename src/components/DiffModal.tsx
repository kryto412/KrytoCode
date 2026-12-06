import { useState } from 'react';
import type { CheckpointDiff, FileHunks } from '../types/ipc';
import Modal from './Modal';

interface Props {
  diff: CheckpointDiff;
  hunks?: FileHunks[];
  workspaceDir: string;
  onRevert: () => void;
  onApplied: (revertedCount: number) => void;
  onClose: () => void;
}

const lineClass = (type: 'ctx' | 'add' | 'del') =>
  type === 'add' ? 'bg-good/10 text-good' : type === 'del' ? 'bg-bad/10 text-bad' : 'text-muted';
const sign = (type: 'ctx' | 'add' | 'del') => (type === 'add' ? '+' : type === 'del' ? '-' : ' ');

export default function DiffModal({ diff, hunks, workspaceDir, onRevert, onApplied, onClose }: Props) {
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const key = (path: string, id: number) => `${path}\u0000${id}`;
  const useHunks = Boolean(hunks && hunks.length);
  const fileCount = useHunks ? hunks!.length : diff.files.length;

  const toggle = (path: string, id: number, reject: boolean) =>
    setRejected((prev) => {
      const next = new Set(prev);
      if (reject) next.add(key(path, id));
      else next.delete(key(path, id));
      return next;
    });

  const apply = async () => {
    if (!hunks || !window.krytocode?.checkpoints) return;
    const payload = hunks
      .map((f) => ({ path: f.path, hunkIds: f.hunks.filter((h) => rejected.has(key(f.path, h.id))).map((h) => h.id) }))
      .filter((f) => f.hunkIds.length);
    setApplying(true);
    setError('');
    try {
      const res = payload.length
        ? await window.krytocode.checkpoints.applyHunks(workspaceDir, diff.messageId, payload)
        : { revertedCount: 0 };
      onApplied(res.revertedCount);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setApplying(false);
    }
  };

  return (
    <Modal title={`Checkpoint Diff (${fileCount} file${fileCount === 1 ? '' : 's'})`} onClose={onClose} width="max-w-3xl">
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto p-4">
        {useHunks
          ? hunks!.map((file) => (
              <figure key={file.path} className="overflow-hidden rounded-xl border border-[var(--border)] bg-sidebar">
                <figcaption className="border-b border-[var(--border)] px-3 py-1.5 font-mono text-xs font-semibold text-ink">{file.path}</figcaption>
                {file.hunks.map((h) => {
                  const isRejected = rejected.has(key(file.path, h.id));
                  return (
                    <div key={h.id} className={`border-b border-line last:border-b-0 ${isRejected ? 'opacity-50' : ''}`}>
                      <div className="flex items-center justify-between gap-2 bg-raised/50 px-3 py-1">
                        <span className="truncate font-mono text-xs text-muted">{`@@ -${h.oldStart} +${h.newStart} @@`}</span>
                        <span className="flex shrink-0 gap-1">
                          <button type="button" aria-pressed={!isRejected} className={`chip text-xs ${!isRejected ? 'text-good' : ''}`} onClick={() => toggle(file.path, h.id, false)}>
                            Accept
                          </button>
                          <button type="button" aria-pressed={isRejected} className={`chip text-xs ${isRejected ? 'text-bad' : ''}`} onClick={() => toggle(file.path, h.id, true)}>
                            Reject
                          </button>
                        </span>
                      </div>
                      <pre className="max-h-60 overflow-auto p-2 font-mono text-xs leading-relaxed">
                        {h.lines.map((line, idx) => (
                          <div key={idx} className={lineClass(line.type)}>
                            <span className="inline-block w-4 select-none">{sign(line.type)}</span>
                            {line.text}
                          </div>
                        ))}
                      </pre>
                    </div>
                  );
                })}
              </figure>
            ))
          : diff.files.map((file) => (
              <figure key={file.path} className="overflow-hidden rounded-xl border border-[var(--border)] bg-sidebar">
                <figcaption className="border-b border-[var(--border)] px-3 py-1.5 font-mono text-xs font-semibold text-ink">{file.path}</figcaption>
                <pre className="max-h-72 overflow-auto p-2 font-mono text-xs leading-relaxed">
                  {file.lines.map((line, idx) => (
                    <div key={idx} className={lineClass(line.type)}>
                      <span className="inline-block w-4 select-none">{sign(line.type)}</span>
                      {line.text}
                    </div>
                  ))}
                  {!file.lines.length && <span className="text-muted">No text changes.</span>}
                </pre>
              </figure>
            ))}
        {!fileCount && <p className="text-sm text-muted">No file changes recorded in this checkpoint.</p>}
      </div>
      <footer className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-2.5">
        {error && <span className="mr-auto truncate text-xs text-bad">{error}</span>}
        <button type="button" className="btn text-xs" onClick={onClose}>
          Close
        </button>
        <button type="button" className="btn bg-raised text-xs" onClick={onRevert}>
          Revert all
        </button>
        {useHunks && (
          <button type="button" className="btn bg-accent text-xs text-accent-ink" disabled={applying} onClick={() => void apply()}>
            {applying ? 'Applying…' : rejected.size ? `Apply (${rejected.size} rejected)` : 'Apply'}
          </button>
        )}
      </footer>
    </Modal>
  );
}
