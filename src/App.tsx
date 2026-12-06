import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { SegmentedControl } from 'glisse';
import { fallbackOrder, shouldFailover } from './lib/failover';
import CommandPaletteModal from './components/CommandPaletteModal';
import CompareView, { type CompareSlot } from './components/CompareView';
import ApprovalCard from './components/ApprovalCard';
import QuestionCard from './components/QuestionCard';
import DiffModal from './components/DiffModal';
import NewPlaybookModal from './components/NewPlaybookModal';
import QuickAsk from './components/QuickAsk';
import SideChatDrawer, { type ScratchItem } from './components/SideChatDrawer';
import Composer from './components/composer/Composer';
import type { ContextXRay } from './components/composer/QuotaRing';
import QueuedMessagesCard, { type QueuedItem } from './components/composer/QueuedMessagesCard';
import Icon from './components/Icon';
import MessageItem from './components/Message';
import ProjectBar from './components/ProjectBar';
import { folderSkills, skillPrompt } from './components/settings/catalog';
import NewAgentModal from './components/NewAgentModal';
import SettingsModal from './components/settings/SettingsModal';
import Sidebar from './components/Sidebar';
import { AGENTS, DEFAULT_PREFS, MODES, STARTER_PLAYBOOKS, THREADS } from './data';
import { platform, PROVIDER_NAMES, type Catalog, type Request } from './lib/platform';
import { useStored } from './storage';
import type { ApprovalRequest, CheckpointDiff, FileHunks, QuestionRequest, SymbolInfo } from './types/ipc';
import type { Agent, EffortLevel, Message, Mode, Model, Playbook, Thread } from './types';

const LOGO = new URL('../build/icon.ico', import.meta.url).href;

export default function App() {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('quickAsk') === '1') {
    return <QuickAsk />;
  }
  return <MainApp />;
}

function MainApp() {
  const [prefs, setPrefs] = useStored('kryto.prefs', DEFAULT_PREFS);
  const [sidebar, setSidebar] = useStored('kryto.sidebar', true);
  const [effortByModel, setEffortByModel] = useStored<Record<string, EffortLevel>>('kryto.modelEffort', {});
  const [catalog, setCatalog] = useState<Catalog>({ models: [], errors: {}, keys: [] });
  const [loading, setLoading] = useState(true);
  const [threads, setThreads] = useStored<Thread[]>('kryto.threads', THREADS);
  const [messagesByThread, setMessagesByThread] = useStored<Record<string, Message[]>>('kryto.messagesByThread', {});
  const [activeId, setActiveId] = useStored<string | null>('kryto.activeThread', null);
  const [mode, setMode] = useState<Mode>('chat');
  const [editing, setEditing] = useState<{ threadId: string; messageId: number } | null>(null);
  const [draft, setDraft] = useState('');
  const [queue, setQueue] = useState<QueuedItem[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [pending, setPending] = useState<{ threadId: string; replyId: number; text: string; request: Request | null } | null>(null);
  // Built-ins always exist (with any model the user pinned to them); custom agents survive restarts.
  const [storedAgents, setAgents] = useStored<Agent[]>('kryto.agents', AGENTS);
  const validStored = storedAgents.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string');
  const agents: Agent[] = [
    ...AGENTS.map((b) => ({ ...b, modelId: validStored.find((s) => s.id === b.id)?.modelId ?? b.modelId })),
    ...validStored.filter((s) => !AGENTS.some((b) => b.id === s.id)),
  ];
  const [agentId, setAgentId] = useState(AGENTS[0].id);
  const [searching, setSearching] = useState(false);
  const [modal, setModal] = useState<'settings' | 'agent' | 'palette' | 'playbook' | null>(null);
  const [zen, setZen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const dismissedClipboard = useRef('');
  const [playbooksByProject, setPlaybooksByProject] = useStored<Record<string, Playbook[]>>('kryto.playbooks', {});
  const [settingsTab, setSettingsTab] = useState<string | undefined>(undefined);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  useEffect(() => {
    const api = window.aether?.agent;
    if (!api) return;
    const offAsk = api.onApproval((request) => setApprovals((all) => [...all, request]));
    const offClosed = api.onApprovalClosed((id) => setApprovals((all) => all.filter((a) => a.id !== id)));
    return () => {
      offAsk();
      offClosed();
    };
  }, []);
  const answerApproval = (id: string, approved: boolean) => {
    setApprovals((all) => all.filter((a) => a.id !== id));
    void window.aether?.agent.respond(id, approved);
  };
  const [questions, setQuestions] = useState<QuestionRequest[]>([]);
  useEffect(() => {
    const api = window.aether?.agent;
    if (!api) return;
    const offAsk = api.onQuestion((request) => setQuestions((all) => [...all, request]));
    const offClosed = api.onQuestionClosed((id) => setQuestions((all) => all.filter((x) => x.id !== id)));
    return () => {
      offAsk();
      offClosed();
    };
  }, []);
  const answerQuestion = (id: string, answers: string[][] | null) => {
    setQuestions((all) => all.filter((x) => x.id !== id));
    void window.aether?.agent.answer(id, answers);
  };
  const [toast, setToast] = useState<{ text: string; undo?: () => void; action?: { label: string; run: () => void } } | null>(null);
  const [workspaceDir, setWorkspaceDir] = useStored<string | null>('kryto.workspace', null);
  const [diffModal, setDiffModal] = useState<{ workspaceDir: string; diff: CheckpointDiff; hunks?: FileHunks[]; threadId: string | null } | null>(null);
  const [verifyOn, setVerifyOn] = useStored('kryto.verify', false);
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [visibleCount, setVisibleCount] = useState(60);
  const verifyRef = useRef(verifyOn);
  verifyRef.current = verifyOn;
  const verifyAttempts = useRef(0);
  const [voiceSignal, setVoiceSignal] = useState(0);
  const [sideChat, setSideChat] = useState(false);
  const [sideChatTab, setSideChatTab] = useState<'chat' | 'scratchpad'>('chat');
  const [scratchByProject, setScratchByProject] = useStored<Record<string, ScratchItem[]>>('kryto.scratchpad', {});
  const [compareMode, setCompareMode] = useState(false);
  const [compareModelId, setCompareModelId] = useState('');
  const [compareRun, setCompareRun] = useState<{
    id: number;
    threadId: string;
    skills: string[];
    system: string;
    messages: { role: 'user' | 'assistant'; content: string }[];
    left: CompareSlot;
    right: CompareSlot;
  } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stream = useRef<HTMLDivElement>(null);
  const nextId = useRef(100);

  const allModels: Model[] = catalog.models.map((m) => ({
    id: `${m.provider}:${m.id}`,
    modelId: m.id,
    name: m.name,
    provider: m.provider,
    tier: m.local ? 'local' : m.free ? 'free' : 'paid',
  }));
  const models = allModels.filter((m) => !prefs.disabledProviders.includes(m.provider) && !(prefs.hiddenModelIds ?? []).includes(m.id));
  const agent = agents.find((a) => a.id === agentId) ?? agents[0];
  const model: Model | undefined = models.find((m) => m.id === agent.modelId) ?? models.find((m) => m.id === 'kilo:kilo-auto/free') ?? models.find((m) => m.tier === 'local') ?? models.find((m) => m.tier === 'free') ?? models[0];
  const compareModel: Model | undefined = models.find((m) => m.id === compareModelId) ?? models.find((m) => m.id !== model?.id) ?? model;
  const thread = threads.find((t) => t.id === activeId);
  const rawMessages = activeId && messagesByThread ? messagesByThread[activeId] : undefined;
  const messages = Array.isArray(rawMessages) ? rawMessages : [];
  const threadQueue = activeId ? queue.filter((q) => q.threadId === activeId) : [];
  const contextTokens = messages.reduce((sum, m) => sum + Math.ceil(m.text.length / 4), 0) + Math.ceil(draft.length / 4);
  const wsDir = thread?.worktree?.path ?? workspaceDir;
  const projectKey = wsDir || 'default';
  const customPlaybooks = Array.isArray(playbooksByProject[projectKey]) ? playbooksByProject[projectKey] : [];
  const playbooks = [...STARTER_PLAYBOOKS, ...customPlaybooks];

  const xray: ContextXRay = (() => {
    const systemTokens = Math.ceil((agent.about.length + 120) / 4);
    let attachedTokens = 0;
    let historyTokens = 0;
    const attachedItems: { messageId: number; label: string; tokens: number }[] = [];
    for (const m of messages) {
      const idx = m.text.indexOf('\n\nAttached: ');
      if (m.from === 'user' && idx >= 0) {
        const body = m.text.slice(0, idx);
        const att = m.text.slice(idx + 12);
        const attTok = Math.ceil(att.length / 4);
        historyTokens += Math.ceil(body.length / 4);
        attachedTokens += attTok;
        for (const label of att.split(',').map((s) => s.trim()).filter(Boolean)) {
          attachedItems.push({ messageId: m.id, label, tokens: Math.max(1, Math.ceil(attTok / att.split(',').length)) });
        }
      } else {
        historyTokens += Math.ceil(m.text.length / 4);
      }
    }
    return { systemTokens, attachedTokens, historyTokens, attachedItems, canCompact: messages.length >= 4 };
  })();
  const hiddenCount = Math.max(0, messages.length - visibleCount);
  const shownMessages = hiddenCount ? messages.slice(hiddenCount) : messages;
  const home = MODES[mode];
  // The composer stays centred until something has actually been sent.
  const docked = messages.length > 0;

  useEffect(() => {
    void window.aether?.quickAsk?.setShortcut(prefs.quickAskShortcut);
  }, [prefs.quickAskShortcut]);

  useEffect(() => {
    const offQuick = window.aether?.quickAsk?.onContinue(({ prompt, reply, modelName }) => {
      if (!prompt && !reply) return;
      const id = `t-${Date.now()}`;
      const title = prompt ? prompt.slice(0, 48) : 'Quick-Ask';
      const msgs: Message[] = [];
      if (prompt) msgs.push({ id: nextId.current++, from: 'user', text: prompt });
      if (reply) msgs.push({ id: nextId.current++, from: 'agent', agent: modelName || 'Quick-Ask', text: reply });
      setThreads((all) => [{ id, folder: 'Chats', title }, ...all]);
      setMessagesByThread((all) => ({ ...all, [id]: msgs }));
      setActiveId(id);
      input.current?.focus();
    });
    return () => offQuick?.();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const light = prefs.theme === 'light' || prefs.theme === 'sand';
    Object.assign(root.dataset, { palette: prefs.theme, theme: light ? 'light' : 'dark', density: prefs.density, font: prefs.fontSize });
    if (prefs.accent) {
      root.style.setProperty('--accent', prefs.accent);
      root.style.setProperty('--accent-ink', '#ffffff');
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-ink');
    }
    const canvas = { obsidian: '#050506', midnight: '#12141f', sand: '#f4efe6', nord: '#2e3440', rose: '#1c1b1d', light: '#ffffff' }[prefs.theme] ?? '#050506';
    void window.aether?.window?.setTheme(canvas, light ? '#1b1b1f' : '#F3F4F6');
  }, [prefs.theme, prefs.density, prefs.fontSize, prefs.accent]);

  useEffect(() => setVisibleCount(60), [activeId]);

  useEffect(() => {
    let cancelled = false;
    setSymbols([]);
    if (!wsDir || !window.aether?.symbols) return;
    window.aether.symbols.index(wsDir).then(
      (list) => !cancelled && setSymbols(list),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [wsDir, pending === null]);

  useEffect(() => {
    const el = stream.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, activeId]);

  useEffect(() => {
    const off = platform.subscribe(setCatalog);
    const load = () => platform.load().then(setCatalog, (error) => console.error(error));
    void load().finally(() => setLoading(false));
    // Desktop syncs in the background; catch anything that landed before we subscribed.
    const timer = setTimeout(load, 4000);
    const sixHours = setInterval(() => void platform.refresh().then(setCatalog, () => {}), 6 * 60 * 60 * 1000);
    return () => {
      off();
      clearTimeout(timer);
      clearInterval(sixHours);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const setStatus = (threadId: string, status: Thread['status']) =>
    setThreads((all) => all.map((t) => (t.id === threadId && t.status !== status ? { ...t, status } : t)));

  const patch = (threadId: string, messageId: number, change: (m: Message) => Message) =>
    setMessagesByThread((all) => ({
      ...all,
      [threadId]: (all[threadId] ?? []).map((m) => (m.id === messageId ? change(m) : m)),
    }));

  useEffect(() => {
    if (!pending) return;
    const { threadId, replyId, text, request } = pending;
    const controller = new AbortController();
    const ws = threads.find((t) => t.id === threadId)?.worktree?.path ?? workspaceDir;
    setStatus(threadId, 'working');

    const runWithFallback = async () => {
      if (!request) {
        throw new Error('No model is available yet. Open Settings → Models to add a free key or connect Ollama.');
      }
      if (ws && window.aether?.checkpoints) {
        await window.aether.checkpoints.capture(ws, replyId).catch(() => {});
      }
      const extra = await folderSkills(prefs, text);
      if (controller.signal.aborted) return;
      if (extra.names.length) patch(threadId, replyId, (m) => ({ ...m, skills: [...(m.skills ?? []), ...extra.names] }));
      const ready: Request = extra.text ? { ...request, system: `${request.system}${extra.text}` } : request;
      const freeFallbacks = fallbackOrder(models, request);
      const failures: string[] = [];

      // With a workspace attached on desktop, the model can read, search, edit and run commands there.
      let currentReq: Request =
        ws && window.aether?.agent ? { ...ready, agent: { workspaceDir: ws, messageId: replyId, permission: prefs.permission } } : ready;
      for (let attempt = 0; ; attempt++) {
        // Once text or a tool line has arrived, another model must not start over on top of it.
        let streamed = false;
        try {
          await platform.chat(
            currentReq,
            (delta) => {
              streamed = true;
              patch(threadId, replyId, (m) => ({ ...m, text: m.text + delta }));
            },
            controller.signal,
          );
          return;
        } catch (error) {
          if (controller.signal.aborted) throw error;
          const msg = error instanceof Error ? error.message : String(error);
          const currentIsFree =
            currentReq.modelId === 'openrouter/free' ||
            currentReq.modelId.endsWith(':free') ||
            models.some((m) => m.provider === currentReq.provider && m.modelId === currentReq.modelId && (m.tier === 'free' || m.tier === 'local'));
          failures.push(`${PROVIDER_NAMES[currentReq.provider]} (${currentReq.modelId}): ${msg}`);
          const next = !streamed && prefs.freeFailover && currentIsFree && shouldFailover(msg) ? freeFallbacks[attempt] : undefined;
          if (!next) throw failures.length > 1 ? new Error(`Every model failed.\n\n${failures.map((f) => `- ${f}`).join('\n')}`) : error;
          patch(threadId, replyId, (m) => ({ ...m, text: '', agent: agent.name, tier: next.tier, provider: next.provider, modelId: next.modelId, modelName: next.name }));
          setToast({ text: `${PROVIDER_NAMES[currentReq.provider]} failed. Switched to ${PROVIDER_NAMES[next.provider]} (${next.modelId})` });
          currentReq = { ...currentReq, provider: next.provider, modelId: next.modelId, system: `${currentReq.system}
The model answering is now ${next.name}.` };
        }
      }
    };

    runWithFallback()
      .then(async () => {
        let review = false;
        if (ws && window.aether?.checkpoints && !controller.signal.aborted) {
          const res = await window.aether.checkpoints.finalize(ws, replyId).catch(() => ({ filesCount: 0 }));
          if (res.filesCount > 0) {
            review = true;
            patch(threadId, replyId, (m) => ({ ...m, checkpoint: { workspaceDir: ws, filesCount: res.filesCount } }));
          }
        }
        if (controller.signal.aborted) return;
        setStatus(threadId, review ? 'review' : 'done');
        if (verifyRef.current && ws && window.aether?.verify && (agent.id === 'build' || agent.id === 'debugger')) {
          const result = await window.aether.verify.run(ws).catch(() => null);
          if (controller.signal.aborted || !result) return;
          const tries = ++verifyAttempts.current;
          if (result.ok) {
            verifyAttempts.current = 0;
            setToast({ text: `Green after ${tries} ${tries === 1 ? 'try' : 'tries'}` });
          } else if (tries < 3) {
            setQueue((q) => [...q, { id: nextId.current++, threadId, text: `Fix these errors:\n${result.errors.join('\n')}` }]);
          } else {
            verifyAttempts.current = 0;
            setToast({ text: 'Still failing after 3 tries' });
          }
        }
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setStatus(threadId, 'done');
        const reason = error instanceof Error ? error.message : String(error);
        const needsSetup = /No model|No API key|Cannot reach|HTTP 401|HTTP 403/i.test(reason);
        patch(threadId, replyId, (m) => ({
          ...m,
          error: true,
          setup: needsSetup,
          text: m.text ? `${m.text}\n\n${reason}` : reason,
        }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(null);
      });
    return () => {
      controller.abort();
      patch(threadId, replyId, (m) => (m.text ? m : { ...m, error: true, text: 'Stopped.' }));
    };
  }, [pending]);

  useEffect(() => {
    if (!compareRun) return;
    const { id, system, messages, left, right } = compareRun;
    const controller = new AbortController();

    const streamSide = (side: 'left' | 'right', m: Model, system: string) =>
      platform
        .chat(
          { provider: m.provider, modelId: m.modelId, system, messages, effort: effortByModel[m.id], strict: true },
          (delta) =>
            setCompareRun((cur) =>
              cur && cur.id === id ? { ...cur, [side]: { ...cur[side], text: cur[side].text + delta } } : cur,
            ),
          controller.signal,
        )
        .then(
          () =>
            setCompareRun((cur) => (cur && cur.id === id ? { ...cur, [side]: { ...cur[side], done: true } } : cur)),
          (err) => {
            if (controller.signal.aborted) return;
            const msg = err instanceof Error ? err.message : String(err);
            setCompareRun((cur) =>
              cur && cur.id === id ? { ...cur, [side]: { ...cur[side], done: true, error: msg } } : cur,
            );
          },
        );

    void folderSkills(prefs, messages[messages.length - 1].content).then((extra) => {
      if (controller.signal.aborted) return;
      if (extra.names.length) setCompareRun((cur) => (cur && cur.id === id ? { ...cur, skills: [...cur.skills, ...extra.names] } : cur));
      const full = `${system}${extra.text}`;
      return Promise.allSettled([streamSide('left', left.model, full), streamSide('right', right.model, full)]);
    });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareRun?.id]);

  /** `keep` replaces the thread's messages first: used by edit and regenerate. */
  const dispatch = (threadId: string, text: string, keep?: Message[]) => {
    const base = keep ?? messagesByThread[threadId] ?? [];
    const history = base
      .filter((m) => !m.error && m.text)
      .map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: m.text }));
    const userId = nextId.current++;
    const nextStepsHint = prefs.showNextSteps
      ? '\n\nAt the end of substantive replies, append 1 to 3 concise follow-up suggestions inside <next_steps>[{"label":"Short 5-8 word card label","prompt":"Full self-contained follow-up prompt"}]</next_steps>. Do not mention these tags in your prose.'
      : '';
    const builtIn = skillPrompt(prefs, text);
    const identity = model ? ` The model answering is ${model.name}. If earlier replies in this chat name a different model, they came from another model; do not repeat that claim.` : '';
    const system = `You are the ${agent.name} agent. ${agent.about}.${identity}${prefs.permission === 'read' ? ' You are read-only: do not propose applying edits.' : prefs.permission === 'ask' ? ' Ask before proposing file edits.' : ''}${builtIn.text}${nextStepsHint}`;
    const turns = [...history.slice(-40), { role: 'user' as const, content: text }];

    if (compareMode && model && compareModel) {
      setMessagesByThread((all) => ({
        ...all,
        [threadId]: [...(keep ?? all[threadId] ?? []), { id: userId, from: 'user', text }],
      }));
      setThreads((all) =>
        all.map((t) => (t.id === threadId && t.title === 'New conversation' ? { ...t, title: text.slice(0, 48) } : t)),
      );
      setCompareRun({
        id: nextId.current++,
        threadId,
        system,
        skills: builtIn.names,
        messages: turns,
        left: { model, text: '', done: false },
        right: { model: compareModel, text: '', done: false },
      });
      return;
    }

    const replyId = nextId.current++;
    const added: Message[] = [
      { id: userId, from: 'user', text },
      { id: replyId, from: 'agent', agent: agent.name, tier: model?.tier, provider: model?.provider, modelId: model?.modelId, modelName: model?.name, text: '', skills: builtIn.names },
    ];
    setMessagesByThread((all) => ({
      ...all,
      [threadId]: [...(keep ?? all[threadId] ?? []), ...added],
    }));
    setThreads((all) =>
      all.map((t) => (t.id === threadId && t.title === 'New conversation' ? { ...t, title: text.slice(0, 48) } : t)),
    );
    const request = model
      ? {
          provider: model.provider,
          modelId: model.modelId,
          system,
          messages: turns,
          effort: effortByModel[model.id],
          strict: !prefs.freeFailover,
        }
      : null;
    setPending({ threadId, replyId, text, request });
  };

  const openCheckpointDiff = async (cp: { workspaceDir: string; filesCount: number }, messageId: number) => {
    if (!window.aether?.checkpoints) return;
    try {
      const cps = window.aether.checkpoints;
      const hunks = await cps.hunks?.(cp.workspaceDir, messageId).catch(() => undefined);
      const diff: CheckpointDiff = hunks?.length
        ? { messageId, createdAt: '', files: [] }
        : await cps.diff(cp.workspaceDir, messageId);
      setDiffModal({ workspaceDir: cp.workspaceDir, diff, hunks: hunks?.length ? hunks : undefined, threadId: activeId });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  const revertCheckpoint = async (cpWorkspace: string, messageId: number) => {
    if (!window.aether?.checkpoints) return;
    try {
      const res = await window.aether.checkpoints.revert(cpWorkspace, messageId);
      setDiffModal(null);
      if (activeId) setStatus(activeId, 'done');
      setToast({ text: `Reverted ${res.restoredCount} file${res.restoredCount === 1 ? '' : 's'} to pre-edit checkpoint` });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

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

  const scratchItems = Array.isArray(scratchByProject[projectKey]) ? scratchByProject[projectKey] : [];

  const pinToScratchpad = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const item: ScratchItem = { id: nextId.current++, text: clean, createdAt: new Date().toISOString() };
    setScratchByProject((all) => ({ ...all, [projectKey]: [item, ...(Array.isArray(all[projectKey]) ? all[projectKey] : [])] }));
    setSideChatTab('scratchpad');
    setSideChat(true);
    setToast({ text: 'Pinned to Scratchpad' });
  };

  const removeScratchItem = (id: number) => {
    setScratchByProject((all) => ({
      ...all,
      [projectKey]: (Array.isArray(all[projectKey]) ? all[projectKey] : []).filter((x) => x.id !== id),
    }));
  };

  const sendSideToMain = (text: string) => {
    setDraft((prev) => (prev ? `${prev}\n\n${text}` : text));
    input.current?.focus();
  };

  const keepCompareReply = (side: 'left' | 'right') => {
    if (!compareRun) return;
    const chosen = compareRun[side];
    const msg: Message = {
      id: nextId.current++,
      from: 'agent',
      agent: `${chosen.model.name}`,
      skills: compareRun.skills,
      tier: chosen.model.tier,
      provider: chosen.model.provider,
      modelId: chosen.model.modelId,
      modelName: chosen.model.name,
      text: chosen.text || chosen.error || '',
      error: Boolean(chosen.error && !chosen.text),
    };
    setMessagesByThread((all) => ({
      ...all,
      [compareRun.threadId]: [...(all[compareRun.threadId] ?? []), msg],
    }));
    setCompareRun(null);
  };

  useEffect(() => {
    if (pending || queuePaused || !queue.length) return;
    const next = queue[0];
    setQueue((q) => q.slice(1));
    dispatch(next.threadId, next.text);
  }, [pending, queuePaused, queue]);

  const send = (text: string) => {
    verifyAttempts.current = 0;
    let threadId = thread?.id;
    if (!threadId) {
      threadId = `t-${Date.now()}`;
      const created: Thread = { id: threadId, folder: mode === 'chat' ? 'Chats' : home.label, title: text.slice(0, 48) };
      setThreads((all) => [created, ...all]);
      setMessagesByThread((all) => ({ ...all, [threadId!]: [] }));
      setActiveId(threadId);
    }
    if (editing && editing.threadId === threadId) {
      const all = messagesByThread[threadId] ?? [];
      const at = all.findIndex((m) => m.id === editing.messageId);
      setEditing(null);
      setQueue((q) => q.filter((item) => item.threadId !== threadId));
      if (at >= 0) return dispatch(threadId, text, all.slice(0, at));
    }
    setQueuePaused(false);
    if (pending && prefs.whileBusy === 'queue') {
      setQueue((q) => [...q, { id: nextId.current++, threadId, text }]);
    } else {
      dispatch(threadId, text); // idle, or interrupting the reply in flight
    }
  };

  const sendQueuedNow = (id: number) => {
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    setQueue((q) => q.filter((x) => x.id !== id));
    setQueuePaused(false);
    setCompareRun(null);
    dispatch(item.threadId, item.text);
  };

  const editQueued = (id: number) => {
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    setQueue((q) => q.filter((x) => x.id !== id));
    setDraft(item.text);
    input.current?.focus();
  };

  const deleteQueued = (id: number) => {
    setQueue((q) => q.filter((x) => x.id !== id));
  };

  const runPlaybook = (pb: Playbook) => {
    if (!pb.steps.length) return;
    if (pb.agentId && agents.some((a) => a.id === pb.agentId)) setAgentId(pb.agentId);
    let threadId = thread?.id;
    if (!threadId) {
      threadId = `t-${Date.now()}`;
      const created: Thread = { id: threadId, folder: mode === 'chat' ? 'Chats' : home.label, title: pb.name };
      setThreads((all) => [created, ...all]);
      setMessagesByThread((all) => ({ ...all, [threadId!]: [] }));
      setActiveId(threadId);
    }
    setQueuePaused(false);
    dispatch(threadId, pb.steps[0]);
    if (pb.steps.length > 1) {
      setQueue((q) => [...q, ...pb.steps.slice(1).map((text) => ({ id: nextId.current++, threadId: threadId!, text }))]);
    }
  };

  const pruneAttachment = (messageId: number, label: string) => {
    if (!activeId) return;
    patch(activeId, messageId, (m) => {
      const idx = m.text.indexOf('\n\nAttached: ');
      if (idx < 0) return m;
      const body = m.text.slice(0, idx);
      const remaining = m.text
        .slice(idx + 12)
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s && s !== label);
      return { ...m, text: remaining.length ? `${body}\n\nAttached: ${remaining.join(', ')}` : body };
    });
    setToast({ text: `Pruned ${label} from future context` });
  };

  const compactHistory = async () => {
    if (!activeId || messages.length < 4 || compacting) return;
    const fastModel =
      models.find((m) => m.tier === 'local') ??
      models.find((m) => m.provider === 'groq') ??
      models.find((m) => m.tier === 'free') ??
      model;
    if (!fastModel) return;
    setCompacting(true);
    const older = messages.slice(0, -2);
    const kept = messages.slice(-2);
    const transcript = older.map((m) => `${m.from}: ${m.text}`).join('\n\n').slice(0, 16_000);
    let summary = '';
    try {
      await platform.chat(
        {
          provider: fastModel.provider,
          modelId: fastModel.modelId,
          system: 'Summarize this conversation history concisely in bullet points, preserving key technical decisions, file paths, and open questions.',
          messages: [{ role: 'user', content: transcript }],
        },
        (d) => {
          summary += d;
        },
        AbortSignal.timeout(30_000),
      );
      if (summary.trim()) {
        const compacted: Message = { id: nextId.current++, from: 'agent', agent: 'Compacted Context', text: summary.trim() };
        setMessagesByThread((all) => ({ ...all, [activeId]: [compacted, ...kept] }));
        setToast({ text: `Compacted ${older.length} older turns` });
      }
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err) });
    } finally {
      setCompacting(false);
    }
  };

  const cancelEdit = () => {
    setEditing(null);
    setDraft('');
  };

  const regenerate = () => {
    if (!thread) return;
    const list = messagesByThread[thread.id] ?? [];
    let at = list.length - 1;
    while (at >= 0 && list[at].from !== 'user') at--;
    if (at >= 0) dispatch(thread.id, list[at].text, list.slice(0, at));
  };

  const newChat = () => {
    const id = `t-${Date.now()}`;
    const created: Thread = { id, folder: mode === 'chat' ? 'Chats' : home.label, title: 'New conversation' };
    setThreads((all) => [created, ...all]);
    setMessagesByThread((all) => ({ ...all, [id]: [] }));
    setActiveId(id);
    setEditing(null);
    setDraft('');
    input.current?.focus();
  };

  const newWorktree = async () => {
    if (!workspaceDir || !window.aether?.worktrees) return;
    try {
      const name = `kryto-${Date.now().toString(36)}`;
      const info = await window.aether.worktrees.create(workspaceDir, name);
      const id = `t-${Date.now()}`;
      const created: Thread = {
        id,
        folder: 'Worktrees',
        title: 'New worktree thread',
        worktree: { path: info.path, branch: info.branch ?? name },
      };
      setThreads((all) => [created, ...all]);
      setMessagesByThread((all) => ({ ...all, [id]: [] }));
      setActiveId(id);
      setEditing(null);
      setDraft('');
      input.current?.focus();
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  const mergeWorktree = async () => {
    const wt = thread?.worktree;
    const tid = thread?.id;
    if (!wt || !tid || !workspaceDir || !window.aether?.worktrees) return;
    try {
      const res = await window.aether.worktrees.merge(workspaceDir, wt.path);
      setToast({
        text: res.message || (res.merged ? 'Merged to main' : 'Merge failed'),
        action: res.merged
          ? {
              label: 'Remove worktree',
              run: () =>
                void window.aether?.worktrees
                  ?.remove(workspaceDir, wt.path)
                  .then(() => {
                    setThreads((all) => all.map((t) => (t.id === tid ? { ...t, worktree: undefined } : t)));
                    setToast({ text: 'Worktree removed' });
                  })
                  .catch((error) => setToast({ text: error instanceof Error ? error.message : String(error) })),
            }
          : undefined,
      });
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : String(error) });
    }
  };

  const forkThread = (messageId: number) => {
    if (!thread) return;
    const list = messagesByThread[thread.id] ?? [];
    const at = list.findIndex((m) => m.id === messageId);
    if (at < 0) return;
    const forkedId = `t-${Date.now()}`;
    const cloned = list.slice(0, at + 1).map((m) => ({ ...m, id: nextId.current++ }));
    const forked: Thread = {
      id: forkedId,
      folder: thread.folder,
      title: `${thread.title} (Fork)`,
      forkedFrom: { id: thread.id, title: thread.title },
    };
    setThreads((all) => [forked, ...all]);
    setMessagesByThread((all) => ({ ...all, [forkedId]: cloned }));
    setActiveId(forkedId);
    setEditing(null);
    setDraft('');
    input.current?.focus();
  };

  const openSearch = (on: boolean) => {
    setSearching(on);
    if (on) setSidebar(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open]')) return;
      const key = e.key.toLowerCase();
      if (e.shiftKey && key === 'm') {
        setVoiceSignal((n) => n + 1);
        e.preventDefault();
        return;
      }
      if (e.shiftKey && key === 's') {
        setSideChat((open) => !open);
        e.preventDefault();
        return;
      }
      if (e.shiftKey && key === 'z') {
        setZen((z) => !z);
        e.preventDefault();
        return;
      }
      if (e.shiftKey) return;
      if (key === 'b') setSidebar((open) => !open);
      else if (key === 'k') setModal('palette');
      else if (key === ',') setModal('settings');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const checkClipboard = async () => {
      if (!prefs.clipboardErrorHint || !window.aether?.clipboard) return;
      try {
        const clip = (await window.aether.clipboard.readText()).trim();
        if (!clip || clip.length > 8000 || clip === dismissedClipboard.current) return;
        if (/\b(Error:|TypeError:|SyntaxError:|ReferenceError:|Traceback|TS\d{4}:|npm ERR!)/.test(clip)) {
          setClipboardError(clip);
        }
      } catch {
        // ignore clipboard read failure
      }
    };
    window.addEventListener('focus', checkClipboard);
    return () => window.removeEventListener('focus', checkClipboard);
  }, [prefs.clipboardErrorHint]);

  return (
    <div className="studio-stage flex h-full overflow-hidden" data-glisse-backdrop="">
      {zen && (
        <div className="fixed inset-x-0 top-0 z-50 flex justify-center pt-2 opacity-0 transition-opacity duration-200 hover:opacity-100">
          <button
            type="button"
            onClick={() => setZen(false)}
            className="rounded-full border border-line-strong bg-raised px-3 py-1 text-xs text-ink"
          >
            Exit Zen · Ctrl+Shift+Z
          </button>
        </div>
      )}
      <Sidebar
        open={sidebar && !zen}
        threads={threads}
        activeId={activeId}
        searching={searching}
        onSearching={openSearch}
        onClose={() => setSidebar(false)}
        onNew={newChat}
        onSelect={(id) => {
          setActiveId(id);
          if (editing) cancelEdit();
        }}
        onSettings={(tab) => {
          setSettingsTab(tab);
          setModal('settings');
        }}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <header
          className={`app-drag flex shrink-0 items-center gap-2 overflow-hidden pl-3 transition-[height,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            zen ? 'pointer-events-none h-0 opacity-0' : 'h-12 opacity-100'
          }`}
          style={{ paddingRight: window.aether?.window ? 144 : 12 }}
        >
          {!sidebar && (
            <button
              type="button"
              aria-label="Open sidebar"
              title="Open sidebar (Ctrl+B)"
              onClick={() => {
                setSidebar(true);
                // This button goes away, so hand focus to its counterpart in the sidebar.
                requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-label="Close sidebar"]')?.focus({ preventScroll: true }));
              }}
              className="group relative grid size-8 place-items-center rounded-full transition-colors duration-150 hover:bg-raised active:scale-[0.97]"
            >
              <img src={LOGO} alt="" className="size-6 transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0" />
              <span className="absolute inset-0 grid place-items-center text-ink opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                <Icon name="panelOpen" size={16} />
              </span>
            </button>
          )}
          <h1 className="truncate font-medium text-muted">{thread?.title ?? 'New conversation'}</h1>
          {thread?.worktree && workspaceDir && window.aether?.worktrees && (
            <button type="button" onClick={() => void mergeWorktree()} title={`Merge ${thread.worktree.branch} into main`} className="chip shrink-0 text-xs">
              <Icon name="branch" size={14} />
              <span className="hidden sm:inline">Merge to main</span>
            </button>
          )}
          {toast && (
            <div role="status" aria-live="polite" className="animate-pop ml-auto flex items-center gap-2 rounded-full border border-line-strong bg-surface px-3 py-1 text-xs text-ink shadow-lg">
              <span>{toast.text}</span>
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    toast.action?.run();
                    setToast(null);
                  }}
                  className="font-medium text-accent underline underline-offset-2 hover:opacity-80"
                >
                  {toast.action.label}
                </button>
              )}
              {toast.undo && (
                <button
                  type="button"
                  onClick={() => {
                    toast.undo?.();
                    setToast(null);
                  }}
                  className="font-medium text-accent underline underline-offset-2 hover:opacity-80"
                >
                  Undo
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            aria-label="Toggle Side Chat"
            aria-pressed={sideChat}
            title="Side Chat (Ctrl+Shift+S)"
            onClick={() => setSideChat((open) => !open)}
            className={`chip ml-auto text-xs ${toast ? 'ml-0' : ''} ${sideChat ? 'bg-raised text-ink' : ''}`}
          >
            <Icon name="panelRight" size={14} />
            <span className="hidden sm:inline">Side Chat</span>
          </button>
        </header>

        {/* The composer stays one element; the spacer below it collapses to dock it. */}
        <div className="flex min-h-0 flex-1 flex-col px-4">
          <div ref={stream} role="log" aria-label="Conversation" className="flex min-h-0 flex-[1_1_0] flex-col overflow-y-auto">
            <div className={`mx-auto flex w-full max-w-2xl flex-col gap-4 py-4 ${docked ? '' : 'mt-auto items-center'}`}>
              {thread?.forkedFrom && (
                <div className="flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => setActiveId(thread.forkedFrom!.id)}
                    title="Jump to parent thread"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-sidebar px-3 py-1 text-xs text-muted hover:bg-raised hover:text-ink"
                  >
                    <Icon name="branch" size={12} />
                    <span>Forked from {thread.forkedFrom.title}</span>
                  </button>
                </div>
              )}
              {!messages.length && !thread && (
                <SegmentedControl aria-label="Mode" className="self-center" style={{ '--lg-tab-width': '108px' } as CSSProperties} items={(Object.keys(MODES) as Mode[]).map((id) => ({ value: id, label: MODES[id].label }))} value={mode} onValueChange={(id) => setMode(id as Mode)} />
              )}
              {!messages.length && <h2 className="display silver-text mb-3 text-center text-[1.7rem] leading-snug text-balance">{thread?.title ?? home.heading}</h2>}
              {hiddenCount > 0 && (
                <button type="button" className="chip mx-auto text-xs" onClick={() => setVisibleCount((n) => n + 60)}>
                  Show earlier messages ({hiddenCount})
                </button>
              )}
              {shownMessages.map((m, ix) => {
                const i = ix + hiddenCount;
                return (
                <MessageItem
                  key={m.id}
                  message={m}
                  busy={pending?.replyId === m.id}
                  showNextSteps={prefs.showNextSteps && i === messages.length - 1}
                  onSelectStep={(prompt) => send(prompt)}
                  onEdit={
                    m.from === 'user' && !pending
                      ? () => {
                          setEditing({ threadId: thread!.id, messageId: m.id });
                          setDraft(m.text);
                          input.current?.focus();
                        }
                      : undefined
                  }
                  onFork={!pending ? () => forkThread(m.id) : undefined}
                  onPin={pinToScratchpad}
                  onRegenerate={m.from === 'agent' && !pending && i === messages.length - 1 ? regenerate : undefined}
                  onViewDiff={m.checkpoint ? () => void openCheckpointDiff(m.checkpoint!, m.id) : undefined}
                  onRevert={m.checkpoint ? () => void revertCheckpoint(m.checkpoint!.workspaceDir, m.id) : undefined}
                  onOpenModels={() => {
                    setSettingsTab('Providers');
                    setModal('settings');
                  }}
                />
                );
              })}
              {compareRun && compareRun.threadId === activeId && (
                <CompareView
                  left={compareRun.left}
                  right={compareRun.right}
                  onKeep={keepCompareReply}
                  onDiscard={() => setCompareRun(null)}
                />
              )}
              {pending && pending.threadId === activeId && <p className="text-muted">Working…</p>}
            </div>
          </div>

          <div className="mx-auto w-full max-w-2xl shrink-0 pb-3">
            {editing && (
              <p className="mb-1 flex items-center justify-between px-2 text-xs text-muted">
                Sending replaces that message and everything after it.
                <button type="button" className="chip" onClick={cancelEdit}>
                  Cancel edit
                </button>
              </p>
            )}
            <QueuedMessagesCard
              items={threadQueue}
              paused={queuePaused}
              onSendNow={sendQueuedNow}
              onEdit={editQueued}
              onDelete={deleteQueued}
            />
            {clipboardError && (
              <div className="animate-pop mb-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-surface/90 px-3 py-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setDraft((prev) => (prev ? `${prev}\n\n\`\`\`\n${clipboardError}\n\`\`\`` : `Debug this error:\n\n\`\`\`\n${clipboardError}\n\`\`\``));
                    dismissedClipboard.current = clipboardError;
                    setClipboardError(null);
                    input.current?.focus();
                  }}
                  className="text-left font-medium text-ink hover:underline"
                >
                  Debug copied error?
                </button>
                <button
                  type="button"
                  aria-label="Dismiss clipboard error"
                  onClick={() => {
                    dismissedClipboard.current = clipboardError;
                    setClipboardError(null);
                  }}
                  className="icon-btn size-6"
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            )}
            {questions[0] && (
              <QuestionCard key={questions[0].id} request={questions[0]} queued={questions.length - 1} onAnswer={(a) => answerQuestion(questions[0].id, a)} />
            )}
            {!questions[0] && approvals[0] && (
              <ApprovalCard
                key={approvals[0].id}
                request={approvals[0]}
                queued={approvals.length - 1}
                onAnswer={(ok) => answerApproval(approvals[0].id, ok)}
              />
            )}
            <Composer
              inputRef={input}
              text={draft}
              onText={setDraft}
              docked={docked}
              queued={threadQueue.length}
              streaming={Boolean((pending && pending.threadId === activeId) || (compareRun && compareRun.threadId === activeId && (!compareRun.left.done || !compareRun.right.done)))}
              agents={agents}
              agent={agent}
              models={models}
              model={model}
              compare={compareMode}
              onToggleCompare={() => setCompareMode((c) => !c)}
              compareModel={compareModel}
              onCompareModel={setCompareModelId}
              effortByModel={effortByModel}
              onEffort={(id, effort) => setEffortByModel({ ...effortByModel, [id]: effort })}
              onHideModel={hideModel}
              contextTokens={contextTokens}
              xray={xray}
              onPruneAttachment={pruneAttachment}
              onCompactHistory={() => void compactHistory()}
              compacting={compacting}
              playbooks={playbooks}
              onRunPlaybook={runPlaybook}
              onNewPlaybook={() => setModal('playbook')}
              showQuotaIndicator={prefs.showQuotaIndicator}
              quotaIndicatorMode={prefs.quotaIndicatorMode}
              voiceSignal={voiceSignal}
              loading={loading}
              sendKey={prefs.sendKey}
              permission={prefs.permission}
              onPermission={(permission) => setPrefs({ ...prefs, permission })}
              onAgent={setAgentId}
              onNewAgent={() => setModal('agent')}
              onModel={(id) => setAgents(agents.map((a) => (a.id === agent.id ? { ...a, modelId: id } : a)))}
              onSend={send}
              workspaceDir={wsDir}
              symbols={symbols}
              verify={verifyOn}
              onVerify={wsDir && window.aether?.verify ? setVerifyOn : undefined}
              onStop={() => {
                verifyAttempts.current = 0;
                if (pending) setStatus(pending.threadId, 'done');
                setQueuePaused(true);
                setPending(null);
                setCompareRun(null);
              }}
            />
            <div className="pt-2">
              <ProjectBar workspaceDir={workspaceDir} onWorkspace={setWorkspaceDir} up={docked} branchLocked={Boolean(thread?.worktree)} />
            </div>
          </div>

          <div inert={docked} className={`min-h-0 basis-0 overflow-hidden transition-[flex-grow,opacity] duration-[180ms] ease-out ${docked ? 'grow-0 opacity-0' : 'grow opacity-100'}`}>
            <ul className="mx-auto grid max-w-2xl gap-2 sm:grid-cols-3">
              {home.suggestions.map((s) => (
                <li key={s.title}>
                  <button
                    type="button"
                    className="h-full w-full rounded-xl border border-line p-3 text-left hover:bg-surface active:scale-[0.97]"
                    onClick={() => {
                      setDraft(s.prompt);
                      input.current?.focus();
                    }}
                  >
                    <span className="block font-medium">{s.title}</span>
                    <span className="block text-muted">{s.prompt.replace(/[: ]+$/, '')}…</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </main>

      <SideChatDrawer
        open={sideChat && !zen}
        tab={sideChatTab}
        onTabChange={setSideChatTab}
        models={models}
        scratchItems={scratchItems}
        onAddScratch={pinToScratchpad}
        onRemoveScratch={removeScratchItem}
        onSendToMain={sendSideToMain}
        onClose={() => setSideChat(false)}
      />

      {modal === 'settings' && (
        <SettingsModal
          prefs={prefs}
          onPrefs={setPrefs}
          catalog={catalog}
          onCatalog={setCatalog}
          initialTab={settingsTab}
          onClose={() => {
            setModal(null);
            setSettingsTab(undefined);
          }}
        />
      )}
      {modal === 'agent' && (
        <NewAgentModal
          agents={agents}
          models={models}
          onClose={() => setModal(null)}
          onCreate={(created) => {
            setAgents([...agents, created]);
            setAgentId(created.id);
            setModal(null);
          }}
        />
      )}
      {modal === 'palette' && (
        <CommandPaletteModal
          agents={agents}
          playbooks={playbooks}
          activeAgentId={agentId}
          activeTheme={prefs.theme}
          sidebarOpen={sidebar}
          zenMode={zen}
          onNewChat={newChat}
          onNewWorktree={workspaceDir && window.aether?.worktrees ? () => void newWorktree() : undefined}
          onToggleSidebar={() => setSidebar((open) => !open)}
          onToggleZen={() => setZen((z) => !z)}
          onRunPlaybook={runPlaybook}
          onOpenSettings={() => setModal('settings')}
          onSelectTheme={(theme) => setPrefs({ ...prefs, theme })}
          onSelectAgent={setAgentId}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'playbook' && (
        <NewPlaybookModal
          agents={agents}
          onClose={() => setModal(null)}
          onCreate={(created) => {
            setPlaybooksByProject((all) => ({
              ...all,
              [projectKey]: [...(Array.isArray(all[projectKey]) ? all[projectKey] : []), created],
            }));
            setModal(null);
            setToast({ text: `Saved playbook "${created.name}"` });
          }}
        />
      )}
      {diffModal && (
        <DiffModal
          diff={diffModal.diff}
          hunks={diffModal.hunks}
          workspaceDir={diffModal.workspaceDir}
          onApplied={(n) => {
            setDiffModal(null);
            if (diffModal.threadId) setStatus(diffModal.threadId, 'done');
            setToast({ text: n ? `Reverted ${n} rejected hunk${n === 1 ? '' : 's'}` : 'All changes accepted' });
          }}
          onRevert={() => void revertCheckpoint(diffModal.workspaceDir, diffModal.diff.messageId)}
          onClose={() => setDiffModal(null)}
        />
      )}
    </div>
  );
}
