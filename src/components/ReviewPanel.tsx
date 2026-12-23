import { useEffect, useRef, useState } from 'react';
import { reviewFiles, type ReviewState } from '../hooks/useCheckpoints';
import { partKey } from '../lib/explain';
import { langOf } from '../lib/highlight';
import { closingWords } from '../lib/reply';
import type { Message } from '../types';
import type { ChangePictures, HunkLine } from '../types/ipc';
import CodeLines from './CodeLines';
import Icon from './Icon';
import Markdown from './Markdown';
import { msg, tr, trn } from '../lib/i18n';

export type LeftOut = { path: string; hunkIds: number[] }[];

interface Props {
  review: ReviewState;
  message: Message;
  /** The project check is running, so files must stay as they are. */
  checking: boolean;
  onCheck?: () => void;
  /** Asks for each part in plain words. Absent when no model is ready. */
  onExplain?: () => void;
  explaining: boolean;
  /** Who explains, and where the code goes. */
  explainHint?: string;
  /** Keeps the change, except the parts in `leftOut`. */
  onKeep: (leftOut: LeftOut) => void;
  onUndo: () => void;
  onClose: () => void;
}

/** A replaced line counts once, so one line swapped for another reads as "1 line changed". */
function countLines(lines: HunkLine[]): number {
  let total = 0;
  let del = 0;
  let add = 0;
  for (const line of [...lines, { type: 'ctx' as const, text: '' }]) {
    if (line.type === 'del') del++;
    else if (line.type === 'add') add++;
    else {
      total += Math.max(del, add);
      del = add = 0;
    }
  }
  return total;
}

const lineLabel = (n: number) => trn(n, '{n} line changed', '{n} lines changed');

const CHECK_TEXT = {
  idle: msg('The project check has not run on this change yet.'),
  running: msg('The project check is running…'),
  passed: msg('The project check passed.'),
  failed: msg('The project check failed.'),
  unconfigured: msg('This project has no check yet. Set a command under Add files, Verify until green.'),
  unavailable: msg('The project check could not run.'),
};

/** Pictures of the site before and after. 'taking' only once they take a moment, so projects without a site show nothing. */
function usePictures(message: Message, wanted: boolean): ChangePictures | 'taking' | null {
  const [pictures, setPictures] = useState<ChangePictures | 'taking' | null>(null);
  const dir = message.checkpoint?.workspaceDir;
  useEffect(() => {
    if (!wanted || !dir || !window.krytocode) return;
    let open = true;
    const timer = setTimeout(() => setPictures('taking'), 150);
    const done = (result: ChangePictures | null) => {
      clearTimeout(timer);
      if (open) setPictures(result);
    };
    window.krytocode.checkpoints.pictures(dir, message.id).then(done, () => done(null));
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [dir, message.id, wanted]);
  return pictures;
}

/** Two pictures side by side; a click on one shows them large, one above the other. */
function BeforeAfter({ pictures }: { pictures: Exclude<ChangePictures, { same: true }> | 'taking' }) {
  const [large, setLarge] = useState(false);
  const taking = pictures === 'taking';
  return (
    <div role={taking ? 'status' : undefined} aria-label={taking ? tr('Taking pictures of your site…') : undefined} className={`mt-5 grid gap-3 ${large ? '' : 'grid-cols-2'}`}>
      {(['before', 'after'] as const).map((side) => (
        <figure key={side} className="min-w-0">
          <figcaption className={`pb-1.5 text-sm font-medium ${side === 'before' ? 'text-muted' : ''}`}>{side === 'before' ? tr('Before') : tr('After')}</figcaption>
          {taking ? (
            <div className="aspect-3/2 animate-pulse rounded-[10px] bg-raised" />
          ) : (
            <button type="button" aria-pressed={large} title={large ? tr('Show smaller') : tr('Show larger')} className="block w-full overflow-hidden rounded-[10px] border border-line" onClick={() => setLarge(!large)}>
              <img src={pictures[side]} alt={side === 'before' ? tr('Your site before the change') : tr('Your site after the change')} className={`block w-full ${side === 'before' ? 'opacity-60' : ''}`} />
            </button>
          )}
        </figure>
      ))}
    </div>
  );
}

/** Shows one reply's changes beside the chat: what changed, the code, and the choice to keep or undo it. */
export default function ReviewPanel({ review, message, checking, onCheck, onExplain, explaining, explainHint, onKeep, onUndo, onClose }: Props) {
  const [tab, setTab] = useState<'changes' | 'check'>('changes');
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set());
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    heading.current?.focus({ preventScroll: true });
    return () => {
      if (from?.isConnected) from.focus({ preventScroll: true });
    };
  }, []);

  const files = reviewFiles(review);
  const pictures = usePictures(message, files.length > 0);
  const explained = message.checkpoint?.explained ?? {};
  const parts = files.flatMap((f) => f.hunks);
  const unexplained = files.some((f) => f.hunks.some((h) => !explained[partKey({ path: f.path, lines: h.lines })]));
  const total = parts.reduce((sum, h) => sum + countLines(h.lines), 0);
  const names = files.map((f) => f.path);
  const words = closingWords(message.text);
  const check = message.checkpoint?.check;
  const kept = Boolean(message.checkpoint?.kept);
  const key = (path: string, id: number) => `${path}\u0000${id}`;
  const toggle = (id: string) =>
    setLeftOut((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const keep = () => {
    if (leftOut.size && leftOut.size === parts.length) return onUndo();
    onKeep(
      (review.hunks ?? [])
        .map((f) => ({ path: f.path, hunkIds: f.hunks.filter((h) => leftOut.has(key(f.path, h.id))).map((h) => h.id) }))
        .filter((f) => f.hunkIds.length),
    );
  };

  return (
    <section
      role="region"
      aria-label={tr('Review changes')}
      className="review-panel"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <nav aria-label={tr('Review')} className="flex shrink-0 items-center gap-1 px-4 pt-3">
        {(['changes', 'check'] as const).map((id) => (
          <button key={id} type="button" aria-pressed={tab === id} className="chip aria-pressed:text-ink" onClick={() => setTab(id)}>
            {id === 'changes' ? tr('Changes') : tr('Project check')}
          </button>
        ))}
        <button type="button" className="icon-btn ml-auto" aria-label={tr('Close review')} title={tr('Close (Esc)')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="px-6 pt-4 pb-5">
          <h2 ref={heading} tabIndex={-1} className="text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.02em] break-words outline-none">
            {names.length === 1
              ? tr('{lines} in {file}', { lines: lineLabel(total), file: names[0].split('/').pop() })
              : trn(names.length, '{lines} in {n} file', '{lines} in {n} files', { lines: lineLabel(total) })}
          </h2>
          {tab === 'changes' && pictures && (pictures === 'taking' || !pictures.same) && <BeforeAfter pictures={pictures} />}
          {tab === 'changes' && words && (
            <div className="mt-3.5 max-w-[62ch] text-mid">
              <Markdown text={words} />
            </div>
          )}
          {tab === 'changes' && pictures && pictures !== 'taking' && pictures.same && <p className="mt-2 text-sm text-muted">{tr('Your site looks the same when it opens. Use Preview to try the change.')}</p>}
          {tab === 'changes' && onExplain && unexplained && parts.length > 0 && (
            <button type="button" className="btn mt-3" disabled={explaining} title={explainHint} onClick={onExplain}>
              <Icon name="wand" size={15} />
              {explaining ? tr('Explaining…') : tr('Explain in plain words')}
            </button>
          )}
        </header>

        {tab === 'changes' ? (
          <>
            {files.map((file) => (
              <figure key={file.path} className="mb-4">
                <figcaption className="flex items-center gap-2 px-6 pb-2 text-sm text-muted">
                  <Icon name="file" size={15} />
                  <span className="min-w-0 truncate font-mono text-[13px] text-ink" title={file.path}>{file.path}</span>
                  <span className="shrink-0">{lineLabel(file.hunks.reduce((sum, h) => sum + countLines(h.lines), 0))}</span>
                </figcaption>
                {file.hunks.map((hunk, i) => {
                  const id = hunk.id === undefined ? null : key(file.path, hunk.id);
                  const out = id !== null && leftOut.has(id);
                  const words = explained[partKey({ path: file.path, lines: hunk.lines })];
                  return (
                    <div key={i}>
                    {words && <p className="max-w-[62ch] px-6 pt-1 pb-3">{words}</p>}
                    <div className="mx-6 mb-2 overflow-hidden rounded-[10px] bg-canvas">
                      <div className={out ? 'opacity-40' : ''}>
                        <CodeLines lines={hunk.lines} lang={langOf(file.path)} oldStart={hunk.oldStart} newStart={hunk.newStart} />
                      </div>
                      {id !== null && parts.length > 1 && !kept && (
                        <div className="flex justify-end px-4 pb-2">
                          <button type="button" className="chip text-sm" aria-pressed={out} onClick={() => toggle(id)}>
                            {out ? tr('Put this part back') : tr('Leave this part out')}
                          </button>
                        </div>
                      )}
                    </div>
                    </div>
                  );
                })}
              </figure>
            ))}
            {!files.length && <p className="px-6 text-muted">{tr('The files now match how they were before this reply.')}</p>}
          </>
        ) : (
          <div className="grid gap-3 px-6 pb-5">
            <p className={check?.state === 'passed' ? 'text-good' : check?.state === 'failed' ? 'text-bad' : 'text-mid'}>{tr(CHECK_TEXT[check?.state ?? 'idle'])}</p>
            {check?.command && <p className="font-mono text-[13px] break-words text-muted">{check.command}</p>}
            {check?.detail && <pre className="overflow-x-auto rounded-lg bg-canvas p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">{check.detail}</pre>}
            {onCheck && check && (
              <button type="button" className="btn justify-self-start" disabled={checking} onClick={onCheck}>
                {checking ? tr('Running…') : tr('Run the check')}
              </button>
            )}
          </div>
        )}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-6 py-3.5">
        {!kept && (
          <button type="button" className="btn border-transparent bg-turn font-semibold text-turn-ink hover:not-disabled:bg-turn hover:not-disabled:opacity-90" disabled={checking} onClick={keep}>
            {leftOut.size ? tr('Keep the rest') : tr('Keep the change')}
          </button>
        )}
        <button type="button" className="btn" disabled={checking} onClick={onUndo}>
          {tr('Undo it')}
        </button>
        <p className="min-w-40 flex-1 text-sm text-muted">
          {kept && `${tr('You kept this change.')} `}
          {names.length === 1
            ? tr('Undo puts {file} back to how it was before this reply.', { file: names[0].split('/').pop() })
            : tr('Undo puts these files back to how they were before this reply.')}
        </p>
      </footer>
    </section>
  );
}
