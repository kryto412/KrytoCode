import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { AGENTS } from '../data';
import type { Catalog } from '../lib/platform';
import { modelForRole, onThisComputer, roleOf } from '../lib/roles';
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
    ...AGENTS.map((b) => ({ ...b, modelId: validStored.find((s) => s.id === b.id)?.modelId ?? b.modelId })),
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
  const models = allModels.filter((m) => !prefs.disabledProviders.includes(m.provider) && !(prefs.hiddenModelIds ?? []).includes(m.id));
  const agent = agents.find((a) => a.id === agentId) ?? agents[0];
  // Remembers that a model on this computer was in use, so closing it does not move the user online.
  const [stayLocal, setStayLocal] = useStored('kryto.stayLocal', false);
  // An agent the user pinned to a model keeps it; otherwise its role (hard or easy) decides.
  const model: Model | undefined =
    models.find((m) => m.id === agent.modelId) ??
    modelForRole(roleOf(agent.id), models, roleOf(agent.id) === 'hard' ? prefs.hardModelId : prefs.easyModelId, stayLocal);
  useEffect(() => {
    if (model) setStayLocal(onThisComputer(model));
  }, [model?.id]);
  // Beside a local model, Compare starts with another local one; the user picks an online one themselves.
  const compareModel: Model | undefined =
    models.find((m) => m.id === compareModelId) ?? models.find((m) => m.id !== model?.id && (!model || !onThisComputer(model) || onThisComputer(m))) ?? model;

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

  return { agents, setAgents, agentId, setAgentId, agent, models, model, localMissing: !model && stayLocal, compareModel, setCompareModelId, hideModel };
}
