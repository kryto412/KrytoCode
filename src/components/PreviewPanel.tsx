import { useLayoutEffect, useRef, useState } from 'react';
import type { usePreview } from '../hooks/usePreview';
import Icon from './Icon';
import { tr } from '../lib/i18n';

type Props = {
  preview: ReturnType<typeof usePreview>;
  /** Kept loaded but out of sight while the review uses the same space. */
  hidden: boolean;
  /** Puts a message about a problem in the box, for the user to send. */
  onAskFix: (text: string) => void;
};

const PRIMARY = 'btn border-transparent bg-turn font-semibold text-turn-ink hover:not-disabled:bg-turn hover:not-disabled:opacity-90';
export const fixRequest = (what: string, details: string) => `${what}\n\n\`\`\`\n${details}\n\`\`\`\n\n${tr('Find the cause and fix it.')}`;

/** The user's own site beside the chat. It loads again after each change. */
export default function PreviewPanel({ preview, hidden, onAskFix }: Props) {
  const { plan, state, problem } = preview;
  const [phone, setPhone] = useState(false);
  const [reloads, setReloads] = useState(0);
  const running = state.state === 'running';
  const page = `${state.version}-${reloads}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const cursor = useRef<Element | null>(null);
  useLayoutEffect(() => {
    cursor.current = document.activeElement;
  }, [page, running]);
  /** A page that takes the cursor as it loads must not interrupt someone typing a message. */
  const giveCursorBack = () => {
    const before = cursor.current;
    if (document.activeElement === frame.current && before !== document.body && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  };
  const errors = state.errors?.join('\n') ?? '';

  return (
    <section
      role="region"
      aria-label={tr('Preview')}
      hidden={hidden}
      className="review-panel"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        preview.close();
      }}
    >
      <div className="flex shrink-0 items-center gap-1 px-4 py-3">
        <h2 className="px-1 font-semibold">{tr('Preview')}</h2>
        {running && (
          <>
            <span className="min-w-0 flex-1 truncate px-2 font-mono text-[13px] text-muted" title={state.url}>
              {state.url!.replace(/^https?:\/\//, '')}
            </span>
            <button type="button" className="icon-btn" aria-label={tr('Phone width')} aria-pressed={phone} title={phone ? tr('Use the full width') : tr('Show as on a phone')} onClick={() => setPhone(!phone)}>
              <Icon name="phone" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={tr('Reload the page')}
              title={tr('Reload the page')}
              onClick={() => {
                preview.dismissProblem();
                setReloads((n) => n + 1);
              }}
            >
              <Icon name="reload" />
            </button>
            <button type="button" className="icon-btn" aria-label={tr('Open in your browser')} title={tr('Open in your browser')} onClick={preview.openInBrowser}>
              <Icon name="external" />
            </button>
          </>
        )}
        <button type="button" className={`icon-btn ${running ? '' : 'ml-auto'}`} aria-label={tr('Close preview')} title={tr('Close and stop the preview (Esc)')} onClick={preview.close}>
          <Icon name="close" />
        </button>
      </div>

      {running ? (
        <>
          <div className={`flex min-h-0 flex-1 justify-center ${phone ? 'px-4 pb-4' : ''}`}>
            {/* The page has its own origin and cannot reach the app, move its window or see its files. */}
            <iframe
              key={page}
              ref={frame}
              onLoad={giveCursorBack}
              src={state.url}
              title={tr('Your site')}
              sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
              className={`h-full bg-white ${phone ? 'w-[390px] max-w-full rounded-xl' : 'w-full'}`}
            />
          </div>
          {problem && (
            <div role="status" className="flex shrink-0 items-start gap-3 border-t border-line px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-bad">{problem.kind === 'blocked' ? tr('This site cannot be shown here') : tr('The page has an error')}</p>
                <p className="mt-0.5 line-clamp-3 font-mono text-[13px] break-words text-mid">{problem.text}</p>
              </div>
              {problem.kind === 'blocked' ? (
                <button type="button" className="btn shrink-0" onClick={preview.openInBrowser}>{tr('Open in your browser')}</button>
              ) : (
                <button type="button" className="btn shrink-0" onClick={() => onAskFix(fixRequest(tr('The page in the preview has an error:'), problem.text))}>{tr('Ask for a fix')}</button>
              )}
              <button type="button" className="icon-btn shrink-0" aria-label={tr('Hide this message')} title={tr('Hide this message')} onClick={preview.dismissProblem}>
                <Icon name="close" size={14} />
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="grid min-h-0 flex-1 content-start justify-items-start gap-3 overflow-y-auto px-6 pt-4 pb-6">
          {state.state === 'starting' ? (
            <>
              <p role="status" className="flex items-center gap-2.5 text-lg font-semibold">
                <span aria-hidden="true" className="spinner" /> {tr('Starting your site…')}
              </p>
              <p className="max-w-full font-mono text-[13px] break-words text-muted">{state.line ?? state.command}</p>
              <button type="button" className="btn" onClick={preview.stop}>{tr('Stop')}</button>
            </>
          ) : state.state === 'failed' ? (
            <>
              <p role="status" className="text-lg font-semibold">{tr('Your site did not start')}</p>
              <pre className="w-full overflow-x-auto rounded-lg bg-canvas p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">{errors}</pre>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={PRIMARY} onClick={() => onAskFix(fixRequest(state.command ? tr('Starting my site with `{command}` failed:', { command: state.command }) : tr('My site did not start:'), errors))}>{tr('Ask for a fix')}</button>
                <button type="button" className="btn" onClick={preview.start}>{tr('Try again')}</button>
              </div>
            </>
          ) : plan === undefined ? (
            <p className="text-muted">{tr('Looking for your site…')}</p>
          ) : plan === null ? (
            <>
              <p className="text-lg font-semibold">{tr('There is no page to show yet')}</p>
              <p className="max-w-[52ch] text-mid">{tr('A preview needs an index.html file, or a dev command in package.json. Ask for a page in the chat and it will show up here.')}</p>
            </>
          ) : plan.kind === 'command' ? (
            <>
              <p className="text-lg font-semibold">{tr('See your site while you change it')}</p>
              <p className="max-w-[52ch] text-mid">
                {plan.installs
                  ? tr('The packages this project needs are not here yet, so this downloads them first. That can take a few minutes. Then it runs the project on this computer:')
                  : tr('This runs the project on this computer, with its own command:')}
              </p>
              <p className="max-w-full rounded-lg bg-canvas px-3 py-2 font-mono text-[13px] break-words">{plan.command}</p>
              <button type="button" className={PRIMARY} onClick={preview.start}>{plan.installs ? tr('Download and start') : tr('Start the preview')}</button>
            </>
          ) : (
            <button type="button" className={PRIMARY} onClick={preview.start}>{tr('Start the preview')}</button>
          )}
        </div>
      )}
    </section>
  );
}
