import { useEffect, useRef, useState } from 'react';
import type { QuestionRequest } from '../types/ipc';
import Icon from './Icon';
import { tr } from '../lib/i18n';

interface Props {
  request: QuestionRequest;
  queued: number;
  /** Null means the user skipped. */
  onAnswer: (answers: string[][] | null) => void;
}

/** Sits above the composer while the agent waits for the user to choose, like Claude Code's question prompt. */
export default function QuestionCard({ request, queued, onAnswer }: Props) {
  const { questions } = request;
  const [step, setStep] = useState(0); // questions.length is the review step
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []));
  const [other, setOther] = useState<string[]>(() => questions.map(() => ''));
  const [cursor, setCursor] = useState(0);
  const otherRef = useRef<HTMLInputElement>(null);

  const reviewing = step >= questions.length;
  const q = reviewing ? null : questions[step];
  const otherIndex = q ? q.options.length : 0;

  const finalAnswers = () => questions.map((_, i) => [...picked[i], ...(other[i].trim() ? [other[i].trim()] : [])]);
  const answered = (i: number) => picked[i].length > 0 || other[i].trim().length > 0;
  const allAnswered = questions.every((_, i) => answered(i));

  const toggle = (label: string) => {
    if (!q) return;
    setPicked((all) =>
      all.map((sel, i) => {
        if (i !== step) return sel;
        if (!q.multiSelect) return [label];
        return sel.includes(label) ? sel.filter((l) => l !== label) : [...sel, label];
      }),
    );
    // A single-select answer replaces any typed text.
    if (!q.multiSelect) setOther((all) => all.map((t, i) => (i === step ? '' : t)));
  };

  const next = () => {
    if (!reviewing && questions.length === 1 && answered(0)) return onAnswer(finalAnswers());
    setStep((s) => Math.min(s + 1, questions.length));
    setCursor(0);
  };

  const go = (to: number) => {
    setStep(Math.max(0, Math.min(to, questions.length)));
    setCursor(0);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement;
      if (e.key === 'Escape') {
        e.preventDefault();
        return onAnswer(null);
      }
      if (typing) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (q && !q.multiSelect && other[step].trim()) setPicked((all) => all.map((s, i) => (i === step ? [] : s)));
          otherRef.current?.blur();
          next();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          otherRef.current?.blur();
          setCursor(otherIndex - 1);
        }
        return;
      }
      if (e.key === 'ArrowLeft') return go(step - 1);
      if (e.key === 'ArrowRight' && !reviewing) return go(step + 1);
      if (reviewing) {
        if (e.key === 'Enter' && allAnswered) {
          e.preventDefault();
          onAnswer(finalAnswers());
        }
        return;
      }
      if (!q) return;
      const n = Number(e.key);
      if (n >= 1 && n <= q.options.length + 1 && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (n <= q.options.length) {
          setCursor(n - 1);
          toggle(q.options[n - 1].label);
          if (!q.multiSelect) setTimeout(next, 120);
        } else {
          setCursor(otherIndex);
          otherRef.current?.focus();
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setCursor((c) => Math.min(c + 1, otherIndex));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setCursor((c) => Math.max(c - 1, 0));
      } else if (e.key === ' ' && cursor < q.options.length) {
        e.preventDefault();
        toggle(q.options[cursor].label);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (cursor === otherIndex) return otherRef.current?.focus();
        if (!q.multiSelect) toggle(q.options[cursor].label);
        else if (!answered(step)) toggle(q.options[cursor].label);
        setTimeout(next, q.multiSelect ? 0 : 120);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <section role="alertdialog" aria-label={tr('Question from the agent')} className="animate-pop mb-2 overflow-hidden rounded-xl border border-line-strong bg-raised">
      <header className="flex items-center gap-1 overflow-x-auto px-3 pt-2 text-xs">
        {questions.length > 1 &&
          questions.map((item, i) => (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              className={`flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors duration-150 ${step === i ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}
            >
              {answered(i) && <Icon name="check" size={11} />}
              {item.header}
            </button>
          ))}
        {questions.length > 1 && (
          <button
            type="button"
            onClick={() => go(questions.length)}
            className={`rounded-md px-2 py-0.5 transition-colors duration-150 ${reviewing ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}
          >
            {tr('Review')}
          </button>
        )}
        <span className="ml-auto shrink-0 text-muted">{queued ? tr('{queued} more waiting', { queued }) : ''}</span>
      </header>

      {q ? (
        <div className="px-3 py-2">
          <p className="mb-2 text-sm font-medium text-ink">{q.question}</p>
          <ul className="flex flex-col gap-1" role={q.multiSelect ? 'group' : 'radiogroup'}>
            {q.options.map((o, i) => {
              const on = picked[step].includes(o.label);
              return (
                <li key={o.label}>
                  <button
                    type="button"
                    role={q.multiSelect ? 'checkbox' : 'radio'}
                    aria-checked={on}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => {
                      toggle(o.label);
                      if (!q.multiSelect) setTimeout(next, 120);
                    }}
                    className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors duration-150 ${
                      on ? 'border-accent bg-sidebar' : cursor === i ? 'border-line-strong bg-sidebar' : 'border-transparent hover:bg-sidebar'
                    }`}
                  >
                    <span className="mt-0.5 w-4 shrink-0 text-xs text-muted">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-ink">{o.label}</span>
                      {o.description && <span className="block text-xs text-muted">{o.description}</span>}
                    </span>
                    {on && <Icon name="check" size={14} />}
                  </button>
                </li>
              );
            })}
            <li>
              <label
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 transition-colors duration-150 ${cursor === otherIndex ? 'border-line-strong bg-sidebar' : 'border-transparent'}`}
                onMouseEnter={() => setCursor(otherIndex)}
              >
                <span className="w-4 shrink-0 text-xs text-muted">{otherIndex + 1}</span>
                <input
                  ref={otherRef}
                  type="text"
                  value={other[step]}
                  placeholder={tr('Other…')}
                  onFocus={() => setCursor(otherIndex)}
                  onChange={(e) => {
                    const text = e.target.value;
                    setOther((all) => all.map((t, i) => (i === step ? text : t)));
                    if (!q.multiSelect && text) setPicked((all) => all.map((s, i) => (i === step ? [] : s)));
                  }}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted"
                />
              </label>
            </li>
          </ul>
        </div>
      ) : (
        <div className="px-3 py-2">
          <p className="mb-2 text-sm font-medium text-ink">{tr('Review your answers')}</p>
          <ul className="flex flex-col gap-1.5 text-[13px]">
            {questions.map((item, i) => (
              <li key={i}>
                <span className="text-muted">{item.question}</span>
                <span className="block text-ink">{answered(i) ? finalAnswers()[i].join(', ') : <em className="text-muted">{tr('Not answered')}</em>}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <footer className="flex items-center justify-between gap-2 px-3 pb-2">
        <span className="text-[11px] text-muted">{tr('1-{last} pick · ↑↓ move · Enter confirm · Esc skip', { last: q ? q.options.length + 1 : questions.length })}</span>
        <span className="flex items-center gap-2">
          <button type="button" className="chip text-xs" onClick={() => onAnswer(null)}>
            {tr('Skip')}
          </button>
          {reviewing || questions.length === 1 ? (
            <button
              type="button"
              disabled={reviewing ? !allAnswered : !answered(0)}
              className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-accent-ink transition-opacity duration-150 hover:opacity-90 disabled:opacity-40"
              onClick={() => onAnswer(finalAnswers())}
            >
              {tr('Submit')}
            </button>
          ) : (
            <button type="button" className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-accent-ink transition-opacity duration-150 hover:opacity-90" onClick={next}>
              {tr('Next')}
            </button>
          )}
        </span>
      </footer>
    </section>
  );
}
