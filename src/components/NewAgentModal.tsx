import { useMemo, useState, type FormEvent } from 'react';
import { PROVIDER_NAMES } from '../lib/platform';
import type { Agent, Model } from '../types';
import Icon from './Icon';
import Modal from './Modal';

interface Props {
  agents: Agent[];
  models: Model[];
  onCreate: (agent: Agent) => void;
  onClose: () => void;
}

/** Starting points; the instructions become the agent's system prompt. */
const TEMPLATES: { name: string; about: string }[] = [
  {
    name: 'Reviewer',
    about: 'Review the changes the user points you to. Look for bugs, unsafe edge cases and unclear names. List findings by severity with file:line, and suggest the smallest fix for each.',
  },
  {
    name: 'Tester',
    about: 'Write focused tests for the code the user names. Match the test framework and style already used in the project, cover edge cases, and run the tests to confirm they pass.',
  },
  {
    name: 'Docs writer',
    about: 'Write or update documentation for the code the user names: README sections, doc comments and usage examples. Keep it short and accurate to the current code.',
  },
  {
    name: 'Refactorer',
    about: 'Simplify the code the user names without changing behaviour. Remove duplication, improve names and split long functions. Run the project checks after each change.',
  },
];

export default function NewAgentModal({ agents, models, onCreate, onClose }: Props) {
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [template, setTemplate] = useState<string | null>(null);
  const [modelId, setModelId] = useState('');
  const [query, setQuery] = useState('');

  const trimmed = name.trim();
  const taken = agents.some((a) => a.name.toLowerCase() === trimmed.toLowerCase());
  const hint = !trimmed ? 'Give the agent a name' : taken ? 'That name is already used' : !about.trim() ? 'Add instructions so the agent knows its job' : '';

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const shown = models.filter((m) => !needle || `${m.name} ${PROVIDER_NAMES[m.provider]}`.toLowerCase().includes(needle));
    return [...new Set(shown.map((m) => m.provider))].map((provider) => ({ provider, models: shown.filter((m) => m.provider === provider) }));
  }, [models, query]);
  const picked = models.find((m) => m.id === modelId);

  const applyTemplate = (t: (typeof TEMPLATES)[number] | null) => {
    // Only overwrite fields the user has not changed since the last template.
    const prev = TEMPLATES.find((x) => x.name === template);
    if (!trimmed || trimmed === prev?.name) setName(t?.name ?? '');
    if (!about.trim() || about === prev?.about) setAbout(t?.about ?? '');
    setTemplate(t?.name ?? null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (hint) return;
    onCreate({ id: `custom-${Date.now()}`, name: trimmed, about: about.trim(), modelId });
  };

  return (
    <Modal title="New agent" onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="flex min-h-0 flex-col">
        <div className="grid min-h-0 gap-4 overflow-y-auto p-5">
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-xs text-muted">Start from</legend>
            <div className="flex flex-wrap gap-1.5">
              {[null, ...TEMPLATES].map((t) => (
                <button
                  key={t?.name ?? 'blank'}
                  type="button"
                  aria-pressed={(t?.name ?? null) === template}
                  onClick={() => applyTemplate(t)}
                  className="rounded-lg border border-line px-2.5 py-1 text-xs text-muted transition-colors duration-150 hover:bg-raised hover:text-ink aria-pressed:border-line-strong aria-pressed:bg-raised aria-pressed:text-ink"
                >
                  {t?.name ?? 'Blank'}
                </button>
              ))}
            </div>
          </fieldset>

          <label className="grid gap-1.5 text-sm font-medium">
            Name
            <input
              className="field font-normal"
              name="agent-name"
              autoComplete="off"
              placeholder="e.g. Reviewer"
              maxLength={32}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              data-autofocus
            />
          </label>

          <label className="grid gap-1.5 text-sm font-medium">
            Instructions
            <textarea
              className="field min-h-24 resize-y font-normal leading-relaxed"
              name="agent-about"
              rows={4}
              maxLength={4000}
              placeholder="What this agent does, what it should focus on and how it should answer"
              value={about}
              onChange={(e) => setAbout(e.target.value)}
            />
            <span className="text-xs font-normal text-muted">Sent to the model at the start of every message this agent answers.</span>
          </label>

          <div className="grid gap-1.5">
            <span className="flex items-baseline justify-between text-sm font-medium">
              Model
              <span className="truncate pl-4 text-xs font-normal text-muted">{picked ? picked.name : 'Same as the composer'}</span>
            </span>
            <div className="overflow-hidden rounded-xl border border-line">
              <div className="flex items-center gap-2 border-b border-line px-3">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  aria-label="Search models"
                  placeholder="Search models"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
                />
              </div>
              <ul role="listbox" aria-label="Model" className="max-h-52 overflow-x-hidden overflow-y-auto p-1">
                {!query && (
                  <ModelOption selected={modelId === ''} onPick={() => setModelId('')} label="Same as the composer" note="Follows whatever model you pick there" />
                )}
                {groups.map((g) => (
                  <li key={g.provider} role="presentation">
                    <p className="px-2 pt-2 pb-1 text-[11px] text-muted">{PROVIDER_NAMES[g.provider]}</p>
                    <ul role="presentation">
                      {g.models.map((m) => (
                        <ModelOption
                          key={m.id}
                          selected={m.id === modelId}
                          onPick={() => setModelId(m.id)}
                          label={m.name}
                          note={m.tier === 'local' ? 'Local' : m.tier === 'free' ? 'Free' : undefined}
                        />
                      ))}
                    </ul>
                  </li>
                ))}
                {!groups.length && (
                  <li className="px-2 py-3 text-xs text-muted">{models.length ? 'No models match' : 'No models yet. Add a key or start Ollama in Settings, then Models.'}</li>
                )}
              </ul>
            </div>
          </div>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line px-5 py-3">
          <span role="status" className={`text-xs ${taken ? 'text-bad' : 'text-muted'}`}>
            {hint}
          </span>
          <span className="flex gap-2">
            <button type="button" className="chip text-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn" disabled={Boolean(hint)}>
              Create agent
            </button>
          </span>
        </footer>
      </form>
    </Modal>
  );
}

function ModelOption({ selected, onPick, label, note }: { selected: boolean; onPick: () => void; label: string; note?: string }) {
  return (
    <li role="option" aria-selected={selected}>
      <button
        type="button"
        onClick={onPick}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 hover:bg-raised ${selected ? 'bg-raised text-ink' : 'text-ink'}`}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {note && <span className="shrink-0 text-xs text-muted">{note}</span>}
        <span className="grid size-4 shrink-0 place-items-center">{selected && <Icon name="check" size={14} />}</span>
      </button>
    </li>
  );
}
