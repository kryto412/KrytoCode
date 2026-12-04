import { useState, type FormEvent } from 'react';
import type { Agent, Playbook } from '../types';
import Modal from './Modal';

interface Props {
  agents: Agent[];
  onCreate: (playbook: Playbook) => void;
  onClose: () => void;
}

export default function NewPlaybookModal({ agents, onCreate, onClose }: Props) {
  const [name, setName] = useState('');
  const [agentId, setAgentId] = useState('');
  const [steps, setSteps] = useState(['']);

  const cleanSteps = steps.map((s) => s.trim()).filter(Boolean);
  const valid = name.trim().length > 0 && cleanSteps.length > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    onCreate({
      id: `pb-${Date.now()}`,
      name: name.trim(),
      ...(agentId ? { agentId } : {}),
      steps: cleanSteps,
    });
  };

  return (
    <Modal title="New Playbook" onClose={onClose} width="max-w-lg">
      <form onSubmit={submit} className="grid gap-3 p-5">
        <label className="grid gap-1 text-xs font-medium">
          Playbook Name
          <input
            className="field font-normal"
            autoFocus
            data-autofocus
            placeholder="e.g. Security Audit"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>
        <label className="grid gap-1 text-xs font-medium">
          Optional Agent
          <select className="field font-normal" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">Use current agent</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-2">
          <div className="flex items-center justify-between text-xs font-medium">
            <span>Steps (1–4)</span>
            {steps.length < 4 && (
              <button type="button" className="chip min-h-6 px-2 text-xs" onClick={() => setSteps([...steps, ''])}>
                + Add step
              </button>
            )}
          </div>
          {steps.map((s, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <span className="w-5 text-center text-xs text-muted">{i + 1}.</span>
              <input
                className="field flex-1 text-xs"
                placeholder={`Step ${i + 1} prompt…`}
                value={s}
                onChange={(e) => setSteps(steps.map((prev, idx) => (idx === i ? e.target.value : prev)))}
                required={i === 0}
              />
              {steps.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove step ${i + 1}`}
                  onClick={() => setSteps(steps.filter((_, idx) => idx !== i))}
                  className="icon-btn size-7 text-xs"
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn text-xs" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn bg-raised text-xs" disabled={!valid}>
            Save Playbook
          </button>
        </div>
      </form>
    </Modal>
  );
}
