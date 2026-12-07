import { useState, type Dispatch, type SetStateAction } from 'react';
import { AGENTS } from '../data';
import type { Catalog } from '../lib/platform';
import { useStored } from '../storage';
import type { Agent, Model, Prefs } from '../types';
import type { ToastState } from './useToast';

type Deps = {
  catalog: Catalog;
  prefs: Prefs;
  setPrefs: Dispatch<SetStateAction<Prefs>>;
  setToast: Dispatch<SetStateAction<ToastState | null>>;
};

/** Agents, the models the user can pick, and which model each agent and Compare will use. */
export function useModels({ catalog, prefs, setPrefs, setToast }: Deps) {
  // Built-ins always exist (with any model the user pinned to them); custom agents survive restarts.
  const [storedAgents, setAgents] = useStored<Agent[]>('kryto.agents', AGENTS);
  const validStored = storedAgents.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string');
  const agents: Agent[] = [
    ...AGENTS.map((b) => {
      // A built-in keeps its id and name; the user may change its instructions, model and permission.
      const saved = validStored.find((s) => s.id === b.id);
      return { ...b, modelId: saved?.modelId ?? b.modelId, about: saved?.about?.trim() ? saved.about : b.about, permission: saved?.permission };
    }),
    ...validStored.filter((s) => !AGENTS.some((b) => b.id === s.id)),
  ];
  const [agentId, setAgentId] = useState(AGENTS[0].id);
  const [compareModelId, setCompareModelId] = useState('');

  const allModels: Model[] = catalog.models.map((m) => ({
    id: `${m.provider}:${m.id}`,
    modelId: m.id,
    name: m.name,
    provider: m.provider,
    tier: m.local ? 'local' : m.free ? 'free' : 'paid',
    health: catalog.health?.[`${m.provider}:${m.id}`],
  }));
  // Every model the user has not switched off, including ones resting after failures (Settings checks these too).
  const enabled = allModels.filter((m) => !prefs.disabledProviders.includes(m.provider) && !(prefs.hiddenModelIds ?? []).includes(m.id));
  const agent = agents.find((a) => a.id === agentId) ?? agents[0];
  // The picker keeps only models that work; resting ones come back when their rest ends or a check passes.
  // The model the user picked stays, so a reply never silently switches to another one.
  const models = prefs.showRestingModels ? enabled : enabled.filter((m) => m.health?.status !== 'down' || m.id === agent.modelId);
  // With no pick of the user's, a model resting after failures is not the default.
  const up = models.filter((m) => m.health?.status !== 'down');
  const model: Model | undefined =
    models.find((m) => m.id === agent.modelId) ?? up.find((m) => m.id === 'kilo:kilo-auto/free') ?? up.find((m) => m.tier === 'local') ?? up.find((m) => m.tier === 'free') ?? up[0] ?? models[0];
  const compareModel: Model | undefined = models.find((m) => m.id === compareModelId) ?? models.find((m) => m.id !== model?.id) ?? model;

  const hideModel = (id: string) => {
    const target = allModels.find((m) => m.id === id);
    const prevHidden = prefs.hiddenModelIds ?? [];
    if (prevHidden.includes(id)) return;
    setPrefs({ ...prefs, hiddenModelIds: [...prevHidden, id] });
    if (agent.modelId === id) {
      setAgents(agents.map((a) => (a.id === agent.id ? { ...a, modelId: '' } : a)));
    }
    if (compareModelId === id) setCompareModelId('');
    setToast({
      text: `Hid ${target?.name ?? id}`,
      undo: () => setPrefs({ ...prefs, hiddenModelIds: prevHidden }),
    });
  };

  return { agents, setAgents, agentId, setAgentId, agent, enabled, models, model, compareModel, setCompareModelId, hideModel };
}
