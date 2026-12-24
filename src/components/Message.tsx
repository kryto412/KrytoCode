import { useState, type ReactNode } from 'react';
import type { Message } from '../types';
import Icon, { type IconName } from './Icon';
import PlusMinus from './PlusMinus';
import { Code } from './CodeLines';
import Markdown from './Markdown';
import StepList from './StepList';
import StateMark from './StateMark';
import { langOf } from '../lib/highlight';
import { replyParts } from '../lib/reply';
import { describeSteps } from '../lib/steps';
import { costOf, formatUsd, priceOf } from '../lib/pricing';
import { msg, tr, trn } from '../lib/i18n';

/** Some embedded browsers refuse the Clipboard API, so fall back to a hidden selection. */
async function write(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.style.cssText = 'position:fixed;opacity:0';
    document.body.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    if (!ok) throw new Error('Copy blocked');
  }
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState('');
  const copy = () =>
    write(text)
      .then(
        () => setState(tr('Copied ✓')),
        () => setState(tr('Copy failed')),
      )
      .finally(() => setTimeout(() => setState(''), 1500));

  return (
    <>
      <Tool icon={state === tr('Copied ✓') ? 'check' : 'copy'} label={tr('Copy')} onClick={copy} />
      <span aria-live="polite" className={state === tr('Copy failed') ? 'text-xs text-bad' : 'sr-only'}>{state}</span>
    </>
  );
}

/** A small button that is only a picture; its name shows on hover. */
function Tool({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={onClick}>
      <Icon name={icon} size={14} />
    </button>
  );
}

const NEXT_STEPS_RE = /<next_steps>([\s\S]*?)(?:<\/next_steps>|$)/g;

export interface NextStep {
  label: string;
  prompt: string;
}

function extractNextSteps(raw: string): { cleanText: string; steps: NextStep[] } {
  let steps: NextStep[] = [];
  const cleanText = raw
    .replace(NEXT_STEPS_RE, (full, inner: string) => {
      if (full.endsWith('</next_steps>')) {
        try {
          const parsed = JSON.parse(inner.trim());
          if (Array.isArray(parsed)) {
            steps = parsed
              .filter((x): x is NextStep => typeof x?.label === 'string' && typeof x?.prompt === 'string' && x.label.trim() !== '' && x.prompt.trim() !== '')
              .slice(0, 3);
          }
        } catch {
          // ignore malformed JSON
        }
      }
      return '';
    })
    .trimEnd();
  return { cleanText, steps };
}

const PREVIEW_LANGS = new Set(['html', 'svg', 'mermaid']);

function previewDoc(lang: string, code: string): string {
  const l = lang.toLowerCase();
  if (l === 'html') return code;
  if (l === 'svg') {
    return `<!doctype html><html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0c0e;color:#f3f4f6;">${code}</body></html>`;
  }
  const escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html><html><body style="margin:0;padding:12px;display:grid;place-items:center;min-height:100vh;background:#0b0c0e;color:#f3f4f6;font-family:system-ui,sans-serif;"><pre class="mermaid">${escaped}</pre><script type="module">import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';mermaid.initialize({startOnLoad:true,theme:'dark'});</script></body></html>`;
}

function CodeBlock({ language, code, onPin }: { language: string; code: string; onPin?: (snippet: string) => void }) {
  const lang = language.trim();
  const canPreview = PREVIEW_LANGS.has(lang.toLowerCase());
  const [view, setView] = useState<'code' | 'preview'>('code');
  const [expanded, setExpanded] = useState(false);

  return (
    <figure className="overflow-hidden rounded-xl border border-line bg-sidebar">
      <figcaption className="flex items-center justify-between gap-2 border-b border-line pr-1 pl-3 text-xs text-muted">
        <div className="flex items-center gap-2">
          <span>{lang || tr('code')}</span>
          {canPreview && (
            <div role="group" aria-label={tr('View mode')} className="flex items-center gap-0.5 rounded-md bg-canvas/60 p-0.5">
              <button
                type="button"
                aria-pressed={view === 'code'}
                onClick={() => setView('code')}
                className="rounded px-1.5 py-0.5 text-[11px] text-muted aria-pressed:bg-raised aria-pressed:text-ink"
              >
                {tr('Code')}
              </button>
              <button
                type="button"
                aria-pressed={view === 'preview'}
                onClick={() => setView('preview')}
                className="rounded px-1.5 py-0.5 text-[11px] text-muted aria-pressed:bg-raised aria-pressed:text-ink"
              >
                {tr('Preview')}
              </button>
            </div>
          )}
        </div>
        <span className="flex items-center gap-0.5">
          {canPreview && view === 'preview' && (
            <button type="button" className="chip text-xs" onClick={() => setExpanded((e) => !e)}>
              {expanded ? tr('Collapse') : tr('Expand')}
            </button>
          )}
          {onPin && (
            <Tool icon="pin" label={tr('Pin to Scratchpad')} onClick={() => onPin(code)} />
          )}
          <CopyButton text={code} />
        </span>
      </figcaption>
      {canPreview && view === 'preview' ? (
        <iframe
          title={tr('{lang} preview', { lang })}
          sandbox="allow-scripts"
          srcDoc={previewDoc(lang, code)}
          className={`w-full border-0 bg-[#0B0C0E] transition-[height] duration-200 ${expanded ? 'h-96' : 'h-56'}`}
        />
      ) : (
        <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
          <code><Code text={code} lang={langOf(lang)} /></code>
        </pre>
      )}
    </figure>
  );
}

function Body({ text, onPin }: { text: string; onPin?: (snippet: string) => void }) {
  const blocks: ReactNode[] = [];
  // Steps that follow each other share one timeline.
  let tools: { at: number; lines: string[] } | null = null;
  const flush = () => {
    if (tools) blocks.push(<StepList key={tools.at} steps={describeSteps(tools.lines)} />);
    tools = null;
  };
  for (const part of replyParts(text)) {
    if (part.kind === 'tool') {
      (tools ??= { at: part.at, lines: [] }).lines.push(part.text);
      continue;
    }
    flush();
    if (part.kind === 'text') blocks.push(<Markdown key={part.at} text={part.text} />);
    else if (part.kind === 'code') blocks.push(<CodeBlock key={part.at} language={part.language} code={part.text} onPin={onPin} />);
    else {
      blocks.push(
        <details key={part.at} className="text-sm text-muted">
          <summary>{tr('Thinking')}</summary>
          <p className="border-l border-line-strong py-1 pl-3 break-words whitespace-pre-wrap">{part.text}</p>
        </details>,
      );
    }
  }
  flush();
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5 text-base">{blocks}</div>;
}

/** A model reply on its own, formatted as in the main chat. Used by Compare and Side Chat. */
export function Reply({ text }: { text: string }) {
  return <Body text={extractNextSteps(text).cleanText} />;
}

interface Props {
  message: Message;
  /** True while this reply is still streaming. */
  busy: boolean;
  showNextSteps?: boolean;
  onEdit?: () => void;
  onFork?: () => void;
  onPin?: (snippet: string) => void;
  onRegenerate?: () => void;
  /** This change waits for the user, so its button stands out. */
  awaitingReview?: boolean;
  onOpenModels?: () => void;
  onViewDiff?: () => void;
  onRevert?: () => void;
  onRunProjectCheck?: () => void;
  projectCheckRunning?: boolean;
  onSelectStep?: (prompt: string) => void;
}

const tokens = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : n.toLocaleString('en-US'));

const CHECK_LABEL = {
  idle: msg('Project check not run'),
  running: msg('Running project check…'),
  passed: msg('Project check passed'),
  failed: msg('Project check failed'),
  unconfigured: msg('No project check configured'),
  unavailable: msg('Project check unavailable'),
};

/** Footer text for a reply: the tokens the provider reported and what they cost at the model's list price. */
function usageLabel(message: Message, text: string): { label: string; detail: string } {
  const model = message.modelName ? `${message.modelName} · ` : '';
  const free = message.tier === 'free' || message.tier === 'local';
  const usage = message.usage;
  if (!usage) {
    // The provider sent no token counts, so this is only a guess from the reply's length.
    const guess = Math.max(1, Math.ceil(text.length / 4));
    return { label: `${model}~${tokens(guess)} tok${free ? ` · ${tr('Free')}` : ''}`, detail: tr('Estimated from the reply length: this provider did not report token counts.') };
  }
  const used = `${tokens(usage.input)} in · ${tokens(usage.output)} out`;
  const counts = tr('{input} input and {output} output tokens, as the provider reported them (tool rounds included).', { input: usage.input.toLocaleString('en-US'), output: usage.output.toLocaleString('en-US') });
  if (free) return { label: `${model}${used} · ${tr('Free')}`, detail: counts };
  const cost = message.modelId ? costOf(message.modelId, usage) : null;
  if (cost === null) return { label: `${model}${used}`, detail: `${counts} ${tr('No list price is known for this model.')}` };
  const price = typeof usage.cost === 'number' ? null : priceOf(message.modelId!);
  const basis = price ? ` ${tr('Priced at ${input} in and ${output} out per 1M tokens.', { input: price.input, output: price.output })}` : ` ${tr('Cost as the provider reported it.')}`;
  return { label: `${model}${used} · ${formatUsd(cost)}`, detail: `${counts}${basis}` };
}

export default function MessageItem({ message, busy, showNextSteps, onEdit, onFork, onPin, onRegenerate, onOpenModels, awaitingReview, onViewDiff, onRevert, onRunProjectCheck, projectCheckRunning, onSelectStep }: Props) {
  const mine = message.from === 'user';
  const { cleanText, steps } = mine ? { cleanText: message.text, steps: [] } : extractNextSteps(message.text);
  const { label: costLabel, detail: costDetail } = mine || !cleanText ? { label: '', detail: '' } : usageLabel(message, cleanText);

  const changed = message.checkpoint?.files;

  return (
    <article className={`group flex min-w-0 flex-col ${mine ? 'items-end' : ''}`}>
      {!mine && <h2 className={message.agent === 'Compacted Context' ? 'font-semibold' : 'sr-only'}>{tr(message.agent ?? '')}</h2>}
      {mine ? (
        <>
          <h2 className="request w-fit max-w-[82%] rounded-2xl px-4 py-2 text-base break-words whitespace-pre-wrap">{cleanText}</h2>
          {Boolean(message.attachments?.length) && (
            <ul aria-label={tr('Attached files')} className="mt-2 flex flex-wrap justify-end gap-1.5">
              {message.attachments!.map((a) => (
                <li key={a.name} title={tr('{name} · {x} characters', { name: a.name, x: a.text.length.toLocaleString('en') })} className="flex items-center gap-1 rounded-lg bg-raised px-2 py-0.5 text-xs text-muted">
                  <Icon name="file" size={12} />
                  <span className="max-w-48 truncate">{a.name}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : message.error && message.setup ? (
        <div className="grid gap-2.5 rounded-xl border border-line-strong bg-surface p-3.5">
          <p className="leading-relaxed break-words whitespace-pre-wrap text-bad">{cleanText}</p>
          <p className="text-xs text-muted">
            {tr('Connect a free API key (Google AI Studio, GroqCloud, OpenRouter, Mistral, NVIDIA NIM) or start local Ollama in Settings → Models to stream live replies.')}
          </p>
          <div className="flex flex-wrap gap-2">
            {onOpenModels && (
              <button type="button" className="btn bg-raised text-xs" onClick={onOpenModels}>
                {tr('Open Models Settings')}
              </button>
            )}
            {onRegenerate && (
              <button type="button" className="btn text-xs" onClick={onRegenerate}>
                {tr('Retry')}
              </button>
            )}
          </div>
        </div>
      ) : message.error ? (
        <p className="leading-relaxed break-words whitespace-pre-wrap text-bad">{cleanText}</p>
      ) : (
        <Body text={cleanText} onPin={onPin} />
      )}
      {!mine && message.fallbackFrom && !message.error && (
        <p className="mt-1 text-xs text-muted" data-fallback>
          {tr('You picked {name}, but it {reason}, so {x} answered instead.', { name: message.fallbackFrom.name, reason: message.fallbackFrom.reason, x: message.modelName ?? tr('another model') })}
        </p>
      )}
      {!mine && Boolean(message.skills?.length) && <p className="mt-1 text-xs text-muted">{tr('Skills used:')} {message.skills!.join(', ')}</p>}
      {!mine && Boolean(message.rules?.length) && <p className="mt-1 text-xs text-muted">{tr('Project rules:')} {message.rules!.join(', ')}</p>}
      {message.checkpoint && (
        <div aria-label={tr('Edit summary')} role="group" className="mt-3 overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 py-2 pr-2 pl-3.5">
            {!message.checkpoint.reverted && <StateMark state={message.checkpoint.kept ? 'kept' : awaitingReview ? 'turn' : 'quiet'} />}
            <p role="status" className="flex min-h-[1.875rem] min-w-0 flex-1 flex-wrap items-center gap-x-2.5">
              <span className="font-semibold">{message.checkpoint.reverted ? tr('Reverted') : trn(message.checkpoint.filesCount, '{n} file changed', '{n} files changed')}</span>
              {!message.checkpoint.reverted && changed && <PlusMinus files={changed} />}
              {message.checkpoint.kept && !message.checkpoint.reverted && <span className="text-muted">{tr('Kept')}</span>}
            </p>
            {!message.checkpoint.reverted && (
              <div className="flex gap-1.5">
                <button type="button" className="chip" title={tr('Undo this edit')} disabled={!onRevert} onClick={onRevert}>{tr('Undo')}</button>
                <button type="button" className={`btn ${awaitingReview ? 'btn-primary' : ''}`} disabled={!onViewDiff} onClick={onViewDiff}>{tr('Review')}</button>
              </div>
            )}
          </div>
          {!message.checkpoint.reverted && (
            <>
              {changed?.slice(0, 6).map((f) => (
                <button key={f.path} type="button" className="flex w-full items-center gap-2.5 border-t border-line px-3.5 py-2 text-left hover:not-disabled:bg-raised" disabled={!onViewDiff} onClick={onViewDiff}>
                  <Icon name="file" size={14} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={f.path}>{f.path}</span>
                  <PlusMinus files={[f]} />
                </button>
              ))}
              {changed && changed.length > 6 && <p className="border-t border-line px-3.5 py-2 text-sm text-muted">{trn(changed.length - 6, 'and {n} more file', 'and {n} more files')}</p>}
              <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-2 border-t border-line py-1 pr-2 pl-3.5 text-sm">
                <span
                  title={[message.checkpoint.check?.command, message.checkpoint.check?.detail].filter(Boolean).join('\n') || undefined}
                  className={message.checkpoint.check?.state === 'passed' ? 'text-good' : message.checkpoint.check?.state === 'failed' ? 'text-bad' : 'text-muted'}
                >
                  {message.checkpoint.check?.state === 'running' && !busy && !projectCheckRunning
                    ? tr('Project check interrupted')
                    : message.checkpoint.check ? tr(CHECK_LABEL[message.checkpoint.check.state]) : tr('Project check status unknown')}
                </span>
                {onRunProjectCheck && (
                  <button type="button" className="chip" disabled={!onRevert} onClick={onRunProjectCheck}>{tr('Run project check')}</button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      <div
        className={`${mine ? '-mb-5 ' : ''}-ml-1.5 flex min-h-8 flex-wrap items-center gap-0.5 transition-opacity duration-[180ms] ${
          busy ? 'invisible' : onRegenerate ? '' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
        }`}
      >
        <CopyButton text={cleanText} />
        {onEdit && <Tool icon="pencil" label={tr('Edit')} onClick={onEdit} />}
        {onRegenerate && <Tool icon="reload" label={tr('Try again')} onClick={onRegenerate} />}
        {onFork && <Tool icon="branch" label={tr('Fork conversation from here')} onClick={onFork} />}
        {onPin && <Tool icon="pin" label={tr('Pin to Scratchpad')} onClick={() => onPin(cleanText)} />}
        {costLabel && (
          <span data-usage className="ml-1.5 min-w-0 truncate text-xs text-muted" title={`${costLabel}. ${costDetail}`}>
            {costLabel}
          </span>
        )}
      </div>
      {!mine && !busy && showNextSteps && onSelectStep && steps.length === 1 && (
        <div className="animate-pop mt-1">
          <button
            type="button"
            onClick={() => onSelectStep(steps[0].prompt)}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            <span>{steps[0].label}</span>
            <Icon name="chevronRight" size={13} />
          </button>
        </div>
      )}
      {!mine && !busy && showNextSteps && onSelectStep && steps.length >= 2 && (
        <div className="animate-pop mt-1.5 grid gap-2 sm:grid-cols-3">
          {steps.map((step) => (
            <button
              key={step.label}
              type="button"
              onClick={() => onSelectStep(step.prompt)}
              className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border)] bg-surface p-3 text-left transition-[background-color,border-color] duration-150 hover:border-line-strong hover:bg-raised/60"
            >
              <span className="line-clamp-2 text-xs font-medium leading-snug text-ink">{step.label}</span>
              <span className="text-muted">
                <Icon name="cornerDownRight" size={13} />
              </span>
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
