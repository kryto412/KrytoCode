import { useEffect } from 'react';
import type { ApprovalRequest } from '../types/ipc';

interface Props {
  request: ApprovalRequest;
  /** How many more are waiting after this one. */
  queued: number;
  /** `always` saves the command's pattern so it runs without asking in this project. */
  onAnswer: (approved: boolean, always?: boolean) => void;
}

/** Sits above the composer while the agent waits to edit a file or run a command. */
export default function ApprovalCard({ request, queued, onAnswer }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        onAnswer(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAnswer]);

  return (
    <section
      role="alertdialog"
      aria-label={request.title}
      className="animate-pop mb-2 overflow-hidden rounded-xl border border-line-strong bg-raised"
    >
      <header className="flex items-center justify-between gap-2 px-3 pt-2 text-xs">
        <span className="font-medium text-ink">{request.title}</span>
        <span className="text-muted">{request.tool === 'command' ? 'Command' : request.tool === 'mcp' ? 'MCP tool' : 'File edit'}{queued ? ` · ${queued} more waiting` : ''}</span>
      </header>
      <pre className="mx-3 my-2 max-h-48 overflow-auto rounded-lg bg-sidebar p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink">
        {request.detail}
      </pre>
      <footer className="flex items-center justify-end gap-2 px-3 pb-2">
        <button type="button" className="chip text-xs" onClick={() => onAnswer(false)}>
          Deny
        </button>
        {request.pattern && (
          <button
            type="button"
            className="chip text-xs"
            onClick={() => onAnswer(true, true)}
            title={`Run "${request.pattern}" (with or without more arguments) in this project without asking. Remove it in Settings, General.`}
          >
            Always allow in this project
          </button>
        )}
        <button
          type="button"
          autoFocus
          className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-accent-ink transition-opacity duration-150 hover:opacity-90"
          onClick={() => onAnswer(true)}
          title="Allow (Ctrl+Enter)"
        >
          Allow
        </button>
      </footer>
    </section>
  );
}
