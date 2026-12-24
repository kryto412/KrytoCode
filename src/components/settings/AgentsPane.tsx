import { useState } from 'react';
import { PROVIDER_NAMES } from '../../lib/platform';
import { ROLES, roleCandidates, type Role } from '../../lib/orchestratorRoles';
import { AGENTS } from '../../data';
import type { Agent, Model } from '../../types';
import Select from '../Select';
import Switch from '../Switch';
import type { PaneProps } from './SettingsModal';

interface Props extends PaneProps {
  agents: Agent[];
  onAgents: (agents: Agent[]) => void;
  /** Models the user has switched on, including ones resting after failures. */
  models: Model[];
  /** The model in the composer's picker: the worker's Auto choice. */
  pickerModel?: Model;
}

const PERMISSIONS = [
  { value: '', label: 'Same as the composer' },
  { value: 'edit', label: 'Edit files' },
  { value: 'ask', label: 'Ask before edits' },
  { value: 'read', label: 'Read only' },
] as const;

const modelLabel = (m: Model) => `${m.name} · ${PROVIDER_NAMES[m.provider]}${m.tier === 'paid' ? ' · paid' : ''}${m.health?.status === 'down' ? ' · resting' : ''}`;

/** Agents, like OpenCode's: each has its own instructions, model and permission. Plus the Orchestrator's roles. */
export default function AgentsPane({ prefs, onPrefs, agents, onAgents, models, pickerModel }: Props) {
  const [selectedId, setSelectedId] = useState(agents[0]?.id ?? '');
  const selected = agents.find((a) => a.id === selectedId) ?? agents[0];
  const builtin = AGENTS.some((b) => b.id === selected?.id);
  const modelOptions = [{ value: '', label: 'Same as the composer' }, ...models.map((m) => ({ value: m.id, label: modelLabel(m) }))];

  const update = (patch: Partial<Agent>) => onAgents(agents.map((a) => (a.id === selected.id ? { ...a, ...patch } : a)));
  const add = () => {
    const created: Agent = { id: `custom-${Date.now()}`, name: 'New agent', about: 'Describe what this agent does and how it should answer', modelId: '' };
    onAgents([...agents, created]);
    setSelectedId(created.id);
  };
  const remove = () => {
    onAgents(agents.filter((a) => a.id !== selected.id));
    setSelectedId(agents[0].id);
  };

  const roles = prefs.roles ?? {};
  const setRole = (role: Role, value: string) => onPrefs({ ...prefs, roles: { ...roles, [role]: value } });
  const workerId = roles.worker || pickerModel?.id;
  const auto = (role: Role) => {
    if (role === 'worker') return pickerModel;
    return roleCandidates(role, models, { allowPaid: prefs.allowPaidAuto, avoid: role === 'advisor' ? workerId : undefined })[0];
  };

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-ink">Agents</h3>
            <p className="text-xs text-muted">Each agent's instructions are sent with every message it answers</p>
          </div>
          <button type="button" className="btn min-h-7 px-2.5 text-xs" onClick={add}>
            Add agent
          </button>
        </header>

        <div className="grid grid-cols-[10rem_1fr] gap-3">
          <ul aria-label="Agents" className="grid content-start gap-0.5">
            {agents.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  aria-current={a.id === selected?.id}
                  onClick={() => setSelectedId(a.id)}
                  className="menu-item w-full truncate text-muted aria-[current=true]:bg-raised aria-[current=true]:text-ink"
                >
                  {a.name.trim() || 'Untitled'}
                </button>
              </li>
            ))}
          </ul>

          {selected && (
            <div className="grid content-start gap-3 rounded-xl border border-[var(--border)] bg-surface p-4">
              <label className="grid gap-1.5 text-xs font-medium">
                Name
                <input
                  className="field font-normal"
                  value={selected.name}
                  maxLength={32}
                  disabled={builtin}
                  onChange={(e) => update({ name: e.target.value })}
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium">
                Instructions
                <textarea
                  className="field min-h-24 resize-y font-normal leading-relaxed"
                  rows={4}
                  maxLength={4000}
                  value={selected.about}
                  onChange={(e) => update({ about: e.target.value })}
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium">
                Model
                <Select value={selected.modelId} options={modelOptions} onChange={(modelId) => update({ modelId })} />
              </label>
              <label className="grid gap-1.5 text-xs font-medium">
                Permission
                <Select
                  value={selected.permission ?? ''}
                  options={PERMISSIONS.map((p) => ({ ...p }))}
                  onChange={(v) => update({ permission: v === '' ? undefined : (v as Agent['permission']) })}
                />
                <span className="font-normal text-muted">Can only make the composer's permission stricter</span>
              </label>
              {!builtin && (
                <button type="button" className="justify-self-start text-xs text-bad hover:underline" onClick={remove}>
                  Delete agent
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="grid gap-3">
        <div>
          <h3 className="text-sm font-medium text-ink">Orchestrator roles</h3>
          <p className="text-xs text-muted">
            With the Orchestrator agent, a planner plans, the advisor checks the plan and the result, and the worker (or the reader, for read-only questions) does the job. Auto picks the best model that is working now.
          </p>
          {!window.krytocode && <p className="mt-1 text-xs text-warn">The Orchestrator runs in the desktop app. Here it answers like a normal agent.</p>}
        </div>
        <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-surface">
          {ROLES.map((role) => {
            const picked = auto(role.id);
            const options = [
              { value: '', label: `Auto${picked ? ` (${picked.name})` : role.id === 'worker' ? '' : ' (no model available)'}` },
              ...models.map((m) => ({ value: m.id, label: modelLabel(m) })),
            ];
            return (
              <li key={role.id} className="grid grid-cols-[1fr_16rem] items-center gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink">{role.name}</p>
                  <p className="text-xs text-muted">{role.about}</p>
                </div>
                <Select label={`${role.name} model`} value={roles[role.id] ?? ''} options={options} onChange={(v) => setRole(role.id, v)} />
              </li>
            );
          })}
        </ul>
        <Switch
          label="Allow paid models for Auto"
          about="Off: Auto uses free and local models only. Models you pick yourself are always used."
          checked={prefs.allowPaidAuto}
          onChange={(v) => onPrefs({ ...prefs, allowPaidAuto: v })}
        />
      </section>
    </div>
  );
}
