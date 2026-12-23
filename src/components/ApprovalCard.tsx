import { useEffect, useRef } from 'react';
import { langOf } from '../lib/highlight';
import type { ApprovalRequest, HunkLine } from '../types/ipc';
import CodeLines from './CodeLines';
import { StepRow } from './StepList';
import { tr, trn } from '../lib/i18n';

interface Props {
  request: ApprovalRequest;
  /** How many more are waiting after this one. */
  queued: number;
  /** `always` saves the command's pattern so it runs without asking in this project. */
  onAnswer: (approved: boolean, always?: boolean) => void;
  /** Allows this edit and every later one in the same reply. */
  onAllowEdits: () => void;
}

/** What the agent wants to do, in plain words, with the lines it would change (see `allowed` in electron/backend/agent.ts). */
function explain(request: ApprovalRequest): { title: string; lines?: HunkLine[]; lang: string } {
  const [, verb, file] = /^(Edit|Create|Overwrite) ([\s\S]+)$/.exec(request.title) ?? [];
  if (request.tool !== 'edit' || !verb) {
    return { title: request.tool === 'command' ? tr('Wants to run a command') : tr('Wants to do this: {title}', { title: request.title }), lang: request.tool === 'command' ? 'sh' : 'json' };
  }
  const lang = langOf(file);
  const all = request.detail.split('\n');
  if (verb === 'Create') return { title: tr('Wants to create {file}', { file }), lines: all.map((text) => ({ type: 'add', text })), lang };
  const lines = all.map((text): HunkLine => ({ type: text.startsWith('- ') ? 'del' : text.startsWith('+ ') ? 'add' : 'ctx', text: text.replace(/^[-+ ] /, '') }));
  const count = Math.max(lines.filter((l) => l.type === 'del').length, lines.filter((l) => l.type === 'add').length);
  if (!count) return { title: tr('Wants to save {file} again without changing its text', { file }), lang };
  return { title: trn(count, 'Wants to change {n} line in {file}', 'Wants to change {n} lines in {file}', { file }), lines, lang };
}

/** The step where the agent waits for a yes or no before it edits a file or runs a command. */
export default function ApprovalCard({ request, queued, onAnswer, onAllowEdits }: Props) {
  const card = useRef<HTMLDivElement>(null);
  // The card never takes the cursor: someone still typing must not approve an edit with a space or Enter.
  useEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable], dialog')) return;
      e.preventDefault();
      onAnswer(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAnswer]);

  const { title, lines, lang } = explain(request);
  return (
    <section ref={card} aria-label={title} className="animate-pop w-full">
      <p role="status" className="sr-only">{title}. {tr('Waiting for your answer.')}</p>
      <ol className="steps">
        <StepRow turn icon={request.tool === 'edit' ? 'pencil' : request.tool === 'command' ? 'terminal' : 'bolt'} title={title}>
          <div className="mt-2 rounded-xl bg-surface p-3.5">
            <div className="max-h-64 overflow-auto rounded-lg">
              {lines ? <CodeLines lines={lines} lang={lang} /> : <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{request.detail}</pre>}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn border-transparent bg-turn font-semibold text-turn-ink hover:not-disabled:bg-turn hover:not-disabled:opacity-90" title={tr('Ctrl+Enter')} onClick={() => onAnswer(true)}>
                {request.tool === 'edit' ? tr('Allow this edit') : request.tool === 'command' ? tr('Allow this command') : tr('Allow')}
              </button>
              <button type="button" className="btn" onClick={() => onAnswer(false)}>
                {tr('Don\'t allow')}
              </button>
              {request.tool === 'edit' && (
                <button type="button" className="chip" title={tr('Edits still show up in the review, and you can undo them. Commands keep asking.')} onClick={onAllowEdits}>
                  {tr('Allow all edits in this reply')}
                </button>
              )}
              {request.pattern && (
                <button type="button" className="chip" onClick={() => onAnswer(true, true)} title={tr('Run "{pattern}" (with or without more arguments) in this project without asking. Remove it in Settings, General.', { pattern: request.pattern })}>
                  {tr('Always allow in this project')}
                </button>
              )}
              {queued > 0 && <span className="text-sm text-muted">{tr('{queued} more waiting', { queued })}</span>}
            </div>
          </div>
        </StepRow>
      </ol>
    </section>
  );
}
