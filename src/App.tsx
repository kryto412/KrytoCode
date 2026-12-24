import { useEffect, useRef, useState, type CSSProperties } from 'react';
import ApprovalCard from './components/ApprovalCard';
import CompareView from './components/CompareView';
import AppHeader from './components/app/AppHeader';
import AppModals from './components/app/AppModals';
import ClipboardErrorBanner from './components/app/ClipboardErrorBanner';
import ConversationStream from './components/app/ConversationStream';
import HomePanel from './components/app/HomePanel';
import ModelPlace from './components/app/ModelPlace';
import SidePanel, { type PanelTab } from './components/app/SidePanel';
import QuestionCard from './components/QuestionCard';
import QuickAsk from './components/QuickAsk';
import SideChatDrawer from './components/SideChatDrawer';
import Composer from './components/composer/Composer';
import QueuedMessagesCard from './components/composer/QueuedMessagesCard';
import MessageItem from './components/Message';
import PreviewPanel, { fixRequest } from './components/PreviewPanel';
import ProjectBar from './components/ProjectBar';
import ReviewPanel from './components/ReviewPanel';
import { skillPrompt } from './components/settings/catalog';
import Sidebar from './components/Sidebar';
import { DEFAULT_PREFS, STARTER_PLAYBOOKS } from './data';
import { needsReview, outcome } from './lib/reply';
import { errorMessage, platform } from './lib/platform';
import { identityLine } from './lib/failover';
import { effectivePermission, rolePlan } from './lib/orchestratorRoles';
import { helperModel, onThisComputer } from './lib/roles';
import { shortTitle } from './lib/title';
import { isSample, workspaceOf } from './lib/workspace';
import { useStored } from './storage';
import { useAppearance } from './hooks/useAppearance';
import { useApprovals } from './hooks/useApprovals';
import { useCatalog } from './hooks/useCatalog';
import { useCheckpoints } from './hooks/useCheckpoints';
import { useClipboardErrorHint } from './hooks/useClipboardErrorHint';
import { useCompare } from './hooks/useCompare';
import { useConversations } from './hooks/useConversations';
import { useFollowScroll } from './hooks/useFollowScroll';
import { useGlobalShortcuts, type AppModal } from './hooks/useGlobalShortcuts';
import { useModels } from './hooks/useModels';
import { useNotifications } from './hooks/useNotifications';
import { isFailing, useAutomations } from './hooks/useAutomations';
import { usePreview } from './hooks/usePreview';
import { useQuestions } from './hooks/useQuestions';
import { useQueue, useQueueDrain } from './hooks/useQueue';
import { useReplyRunner, type PendingReply } from './hooks/useReplyRunner';
import { useScratchpad } from './hooks/useScratchpad';
import { useToast } from './hooks/useToast';
import { useUpdateNotice } from './hooks/useUpdateNotice';
import { useWorktrees } from './hooks/useWorktrees';
import { messageContent, withAttachments } from './lib/attachments';
import { transcriptParts } from './lib/compact';
import { contextXray } from './lib/contextXray';
import type { AutomationView, SymbolInfo } from './types/ipc';
import type { Attachment, EffortLevel, Message, Model, Playbook, Thread } from './types';
import { answerIn, language, msg, setLanguage, tr, trn } from './lib/i18n';
import { taskState } from './lib/status';

export default function App() {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('quickAsk') === '1') {
    return <QuickAsk />;
  }
  return <MainApp />;
}

function MainApp() {
  const [prefs, setPrefs] = useStored('kryto.prefs', DEFAULT_PREFS);
  // Before anything below is drawn, so all of it is in the chosen language.
  setLanguage(prefs.language);
  useEffect(() => {
    document.documentElement.lang = language();
  }, [prefs.language]);
  const [sidebar, setSidebar] = useStored('kryto.sidebar', true);
  const [effortByModel, setEffortByModel] = useStored<Record<string, EffortLevel>>('kryto.modelEffort', {});
  const { catalog, setCatalog, loading } = useCatalog();
  useAppearance(prefs);
  const { threads, setThreads, messagesByThread, setMessagesByThread, activeId, setActiveId, thread, messages, setStatus, patch } = useConversations();
  const [editing, setEditing] = useState<{ threadId: string; messageId: number } | null>(null);
  const [draft, setDraft] = useState('');
  const automations = useAutomations();
  const [attached, setAttached] = useState<Attachment[]>([]);
  const [pending, setPending] = useState<PendingReply | null>(null);
  const [modal, setModal] = useState<AppModal>(null);
  const [zen, setZen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const { clipboardError, dismissClipboardError } = useClipboardErrorHint(prefs.clipboardErrorHint);
  const [playbooksByProject, setPlaybooksByProject] = useStored<Record<string, Playbook[]>>('kryto.playbooks', {});
  const [settingsTab, setSettingsTab] = useState<string | undefined>(undefined);
  const { approvals, answerApproval } = useApprovals();
  const { questions, answerQuestion } = useQuestions();
  const [toast, setToast] = useToast();
  useUpdateNotice(setToast);
  const { agents, setAgents, agentId, setAgentId, agent, enabled, models, model, localMissing, compareModel, setCompareModelId, hideModel } = useModels({ catalog, prefs, setPrefs, setToast });
  const [workspaceDir, setWorkspaceDir] = useStored<string | null>('kryto.workspace', null);
  const [recentProjects, setRecentProjects] = useStored<string[]>('kryto.recentProjects', []);
  const [openingProject, setOpeningProject] = useState<'sample' | 'folder' | null>(null);
  const { explaining, explainReview, review, setReview, openReview, keepReview, revertCheckpoint, checkingId, runProjectCheck } = useCheckpoints({ activeId, setStatus, setToast, patch });
  const checkRunning = checkingId !== null;
  const [verifyOn, setVerifyOn] = useStored('kryto.verify', false);
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [visibleCount, setVisibleCount] = useState(60);
  const verifyRef = useRef(verifyOn);
  verifyRef.current = verifyOn;
  const verifyAttempts = useRef(0);
  const [voiceSignal, setVoiceSignal] = useState(0);
  const [modelSignal, setModelSignal] = useState(0);
  /** The reply whose later edits the user allowed in one go. */
  const [editsAllowedFor, setEditsAllowedFor] = useState<number | null>(null);
  /** The Changes tab is open with nothing to show yet. */
  const [noChanges, setNoChanges] = useState(false);
  const [sideChat, setSideChat] = useState(false);
  const [sideChatTab, setSideChatTab] = useState<'chat' | 'scratchpad'>('chat');
  const input = useRef<HTMLTextAreaElement>(null);
  const stream = useRef<HTMLDivElement>(null);
  // Checkpoints use message IDs on disk, so a new session must not reuse the old counter.
  const nextId = useRef(Date.now());

  const { queue, setQueue, queuePaused, setQueuePaused, threadQueue, editQueued, deleteQueued } = useQueue({ activeId, setDraft, setAttached, input });
  const contextTokens = messages.reduce((sum, m) => sum + Math.ceil(messageContent(m).length / 4), 0) + Math.ceil(withAttachments(draft, attached).length / 4);
  const wsDir = workspaceOf(thread, workspaceDir);
  const projectKey = wsDir || 'default';
  const preview = usePreview(wsDir, Boolean(pending));
  const customPlaybooks = Array.isArray(playbooksByProject[projectKey]) ? playbooksByProject[projectKey] : [];
  const playbooks = [...STARTER_PLAYBOOKS, ...customPlaybooks];
  const { scratchItems, pinToScratchpad, removeScratchItem } = useScratchpad({ projectKey, nextId, setSideChatTab, setSideChat, setToast });
  const { newWorktree, mergeWorktree } = useWorktrees({ workspaceDir, thread, setThreads, setMessagesByThread, setActiveId, setEditing, setDraft, input, setToast });

  const xray = contextXray(messages, agent.about);
  const hiddenCount = Math.max(0, messages.length - visibleCount);
  const shownMessages = hiddenCount ? messages.slice(hiddenCount) : messages;
  // The composer stays centred until something has actually been sent.
  const docked = messages.length > 0;

  const openProject = (dir: string | null) => {
    setWorkspaceDir(dir);
    if (dir) setRecentProjects((recent) => [dir, ...recent.filter((path) => path !== dir)].slice(0, 6));
  };

  /** Opens a project and moves the open task into it. */
  const selectWorkspace = (dir: string | null) => {
    openProject(dir);
    if (activeId) setThreads((all) => all.map((t) => (t.id === activeId && !t.worktree ? { ...t, workspace: dir } : t)));
  };

  /** Opens a task together with the project it works in. */
  const openThread = (id: string) => {
    const next = threads.find((t) => t.id === id);
    setActiveId(id);
    if (next?.workspace !== undefined) setWorkspaceDir(next.workspace);
  };

  /** Ties a task from an older version to the open project, so its waiting messages cannot run in another one. */
  const bindProject = (id: string) =>
    setThreads((all) => all.map((t) => (t.id === id && t.workspace === undefined ? { ...t, workspace: workspaceDir } : t)));

  const workspaceApi = window.krytocode?.checkpoints;
  const openWelcomeProject = async (kind: 'sample' | 'folder') => {
    if (!workspaceApi || openingProject) return;
    setOpeningProject(kind);
    try {
      const dir = kind === 'sample' ? await workspaceApi.openSample() : await workspaceApi.pickWorkspace();
      if (!dir) return;
      selectWorkspace(dir);
      if (kind === 'sample') {
        // See the fault before fixing it, where there is room for the page beside the message box.
        if (window.innerWidth > 1080) preview.show();
        setDraft((current) => current.trim() ? current : tr('Fix the cart total so it updates when the quantity changes. Keep the existing tests.'));
      }
      input.current?.focus();
    } catch (error) {
      setToast({ text: `${kind === 'sample' ? tr('Could not open the sample.') : tr('Could not open the folder.')} ${errorMessage(error)}` });
    } finally {
      setOpeningProject(null);
    }
  };

  const openModelSetup = () => {
    setSettingsTab('Providers');
    setModal('settings');
  };

  useEffect(() => {
    const offQuick = window.krytocode?.quickAsk?.onContinue(({ prompt, reply, modelName }) => {
      if (!prompt && !reply) return;
      const id = `t-${Date.now()}`;
      const title = prompt ? shortTitle(prompt) : 'Quick-Ask';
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

  useEffect(() => setVisibleCount(60), [activeId]);

  useEffect(() => {
    let cancelled = false;
    setSymbols([]);
    if (!wsDir || !window.krytocode?.symbols) return;
    window.krytocode.symbols.index(wsDir).then(
      (list) => !cancelled && setSymbols(list),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [wsDir, pending === null]);

  useFollowScroll(stream, messages, activeId, messages.length);
  // Edits the user allowed for the rest of this reply are answered here; everything else waits on screen.
  const allowed = (a: (typeof approvals)[number]) => a.tool === 'edit' && editsAllowedFor !== null && editsAllowedFor === pending?.replyId;
  const waiting = approvals.filter((a) => !allowed(a));
  useEffect(() => {
    for (const a of approvals) if (allowed(a)) answerApproval(a.id, true);
  }, [approvals, editsAllowedFor]);

  // A review shows files as they were when it opened, so it closes once they can change or its reply is gone.
  const reviewed = review && review.threadId === activeId ? messages.find((m) => m.id === review.diff.messageId) : undefined;
  useEffect(() => {
    if (review && (pending || sideChat || !reviewed?.checkpoint || reviewed.checkpoint.reverted)) setReview(null);
  }, [review, pending, sideChat, reviewed]);

  const workingTitle = threads.find((t) => t.id === pending?.threadId)?.title ?? '';
  useNotifications({ flags: prefs.flags, working: Boolean(pending) || (queue.length > 0 && !queuePaused), title: workingTitle, approvals: waiting, questions, automations, openAutomations: () => setModal('automations'),
    onAutomationFailed: (text) => setToast({ text, action: { label: tr('See why'), run: () => setModal('automations') } }) });

  useReplyRunner({ pending, setPending, threads, workspaceDir, prefs, models, localMissing, agent, setStatus, patch, setToast, setQueue, verifyRef, verifyAttempts, nextId });

  const { compareMode, setCompareMode, compareRun, setCompareRun, keepCompareReply } = useCompare({ prefs, threads, workspaceDir, effortByModel, setMessagesByThread, nextId });

  /** `keep` replaces the thread's messages first: used by edit and regenerate. */
  const dispatch = (threadId: string, text: string, attachments?: Attachment[], keep?: Message[]) => {
    const files = attachments?.length ? { attachments } : {};
    const base = keep ?? messagesByThread[threadId] ?? [];
    const history = base
      .filter((m) => !m.error && m.text)
      .map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: messageContent(m) }));
    const userId = nextId.current++;
    const nextStepsHint = prefs.showNextSteps
      ? '\n\nAt the end of substantive replies, append 1 to 3 concise follow-up suggestions inside <next_steps>[{"label":"Short 5-8 word card label","prompt":"Full self-contained follow-up prompt"}]</next_steps>. Do not mention these tags in your prose.'
      : '';
    const builtIn = skillPrompt(prefs, text);
    const permission = effectivePermission(prefs.permission, agent.permission);
    const system = `You are the ${agent.name} agent. ${agent.about.replace(/\.\s*$/, '')}.${permission === 'read' ? ' You are read-only: do not propose applying edits.' : ''}${builtIn.text}${nextStepsHint}${answerIn() && `${answerIn()} If the user writes in another language, use theirs.`}`;
    const turns = [...history.slice(-40), { role: 'user' as const, content: withAttachments(text, attachments) }];

    if (compareMode && model && compareModel) {
      setMessagesByThread((all) => ({
        ...all,
        [threadId]: [...(keep ?? all[threadId] ?? []), { id: userId, from: 'user', text, at: Date.now(), ...files }],
      }));
      setThreads((all) =>
        all.map((t) => (t.id === threadId && t.title === 'New conversation' ? { ...t, title: shortTitle(text) } : t)),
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

    // The Conductor runs on the desktop backend: planner, advisor, worker and reader, each Auto or the user's pick.
    const conducting = agent.id === 'orchestrator' && Boolean(window.krytocode);
    const roles = prefs.roles ?? {};
    const worker = (conducting && roles.worker && enabled.find((m) => m.id === roles.worker)) || model;
    const team = conducting && worker ? rolePlan(enabled, worker, { roles, allowPaid: prefs.allowPaidAuto, onThisComputer }) : undefined;
    const refs = (list: Model[]) => list.map((m) => ({ provider: m.provider, modelId: m.modelId }));
    const orchestrate = team && { planner: refs(team.planner), advisor: refs(team.advisor), reader: refs(team.reader), workers: refs(team.workers) };

    const replyId = nextId.current++;
    const added: Message[] = [
      { id: userId, from: 'user', text, at: Date.now(), ...files },
      { id: replyId, from: 'agent', agent: agent.name, tier: worker?.tier, provider: worker?.provider, modelId: worker?.modelId, modelName: worker?.name, text: '', skills: builtIn.names },
    ];
    setMessagesByThread((all) => ({
      ...all,
      [threadId]: [...(keep ?? all[threadId] ?? []), ...added],
    }));
    setThreads((all) =>
      all.map((t) => (t.id === threadId && t.title === 'New conversation' ? { ...t, title: shortTitle(text) } : t)),
    );
    const request = worker
      ? {
          provider: worker.provider,
          modelId: worker.modelId,
          system: `${system}${identityLine(worker.name)}`,
          messages: turns,
          effort: effortByModel[worker.id],
          strict: !prefs.freeFailover,
          orchestrate,
        }
      : null;
    setPending({ threadId, replyId, text, request });
  };

  const sendSideToMain = (text: string) => {
    setDraft((prev) => (prev ? `${prev}\n\n${text}` : text));
    input.current?.focus();
  };

  useQueueDrain({ pending: pending || checkRunning, queuePaused, queue, setQueue, dispatch });

  const send = (text: string, attachments: Attachment[] = []): void | false => {
    if (checkRunning) return false;
    verifyAttempts.current = 0;
    let threadId = thread?.id;
    if (!threadId) {
      threadId = `t-${Date.now()}`;
      const created: Thread = { id: threadId, folder: 'Chats', title: shortTitle(text), workspace: workspaceDir };
      setThreads((all) => [created, ...all]);
      setMessagesByThread((all) => ({ ...all, [threadId!]: [] }));
      setActiveId(threadId);
    }
    bindProject(threadId);
    if (editing && editing.threadId === threadId) {
      const all = messagesByThread[threadId] ?? [];
      const at = all.findIndex((m) => m.id === editing.messageId);
      setEditing(null);
      setQueue((q) => q.filter((item) => item.threadId !== threadId));
      if (at >= 0) return dispatch(threadId, text, attachments, all.slice(0, at));
    }
    setQueuePaused(false);
    if (pending && prefs.whileBusy === 'queue') {
      setQueue((q) => [...q, { id: nextId.current++, threadId, text, attachments }]);
    } else {
      dispatch(threadId, text, attachments); // idle, or interrupting the reply in flight
    }
  };

  const sendQueuedNow = (id: number) => {
    if (checkRunning) return;
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    setQueue((q) => q.filter((x) => x.id !== id));
    setQueuePaused(false);
    setCompareRun(null);
    dispatch(item.threadId, item.text, item.attachments);
  };


  const runPlaybook = (pb: Playbook) => {
    if (!pb.steps.length || checkRunning) return;
    if (pb.agentId && agents.some((a) => a.id === pb.agentId)) setAgentId(pb.agentId);
    let threadId = thread?.id;
    if (!threadId) {
      threadId = `t-${Date.now()}`;
      const created: Thread = { id: threadId, folder: 'Chats', title: pb.name, workspace: workspaceDir };
      setThreads((all) => [created, ...all]);
      setMessagesByThread((all) => ({ ...all, [threadId!]: [] }));
      setActiveId(threadId);
    }
    bindProject(threadId);
    setQueuePaused(false);
    dispatch(threadId, pb.steps[0]);
    if (pb.steps.length > 1) {
      setQueue((q) => [...q, ...pb.steps.slice(1).map((text) => ({ id: nextId.current++, threadId: threadId!, text }))]);
    }
  };

  const pruneAttachment = (messageId: number, label: string) => {
    if (!activeId) return;
    patch(activeId, messageId, (m) => {
      if (m.attachments?.some((a) => a.name === label)) return { ...m, attachments: m.attachments.filter((a) => a.name !== label) };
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
    setToast({ text: tr('Pruned {label} from future context', { label }) });
  };

  const compactHistory = async () => {
    if (!activeId || messages.length < 4 || compacting) return;
    const fastModel = helperModel(models, model);
    if (!fastModel) return;
    setCompacting(true);
    const older = messages.slice(0, -2);
    const olderIds = new Set(older.map((m) => m.id));
    try {
      // Long chats are summarised part by part. If any part fails, the chat stays as it was.
      const summaries: string[] = [];
      for (const part of transcriptParts(older.map((m) => ({ from: m.from, text: messageContent(m) })), 16_000)) {
        let summary = '';
        await platform.chat(
          {
            provider: fastModel.provider,
            modelId: fastModel.modelId,
            system: 'Summarize this conversation history concisely in bullet points, preserving key technical decisions, file paths, and open questions.',
            messages: [{ role: 'user', content: part }],
          },
          (d) => {
            summary += d;
          },
          AbortSignal.timeout(60_000),
        );
        if (!summary.trim()) throw new Error(tr('The model returned an empty summary, so nothing was compacted.'));
        summaries.push(summary.trim());
      }
      const compacted: Message = { id: nextId.current++, from: 'agent', agent: msg('Compacted Context'), text: summaries.join('\n\n') };
      setMessagesByThread((all) => ({ ...all, [activeId]: [compacted, ...(all[activeId] ?? []).filter((m) => !olderIds.has(m.id))] }));
      setToast({
        text: trn(older.length, 'Compacted {n} older turn', 'Compacted {n} older turns'),
        undo: () => setMessagesByThread((all) => ({ ...all, [activeId]: [...older, ...(all[activeId] ?? []).filter((m) => m.id !== compacted.id)] })),
      });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err) });
    } finally {
      setCompacting(false);
    }
  };

  const cancelEdit = () => {
    setEditing(null);
    setDraft('');
    setAttached([]);
  };

  const regenerate = () => {
    if (!thread || checkRunning) return;
    const list = messagesByThread[thread.id] ?? [];
    let at = list.length - 1;
    while (at >= 0 && list[at].from !== 'user') at--;
    if (at >= 0) bindProject(thread.id);
    if (at >= 0) dispatch(thread.id, list[at].text, list[at].attachments, list.slice(0, at));
  };

  const newChat = () => {
    // The task is created with its first message, so unused ones never fill the list.
    setActiveId(null);
    setNoChanges(false);
    setEditing(null);
    setDraft('');
    setAttached([]);
    input.current?.focus();
  };


  /** Writes the request in a new task of the check's project, where the AI sees uncommitted work too. The user sends it. */
  const fixCheck = (a: AutomationView) => {
    const text = fixRequest(tr('The project check `{command}` failed:', { command: a.command }), a.last?.errors.join('\n') ?? '');
    if (editing) cancelEdit();
    setActiveId(null);
    openProject(a.workspaceDir);
    setDraft((current) => (current.trim() ? `${current}\n\n${text}` : text));
    setModal(null);
    requestAnimationFrame(() => input.current?.focus());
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
      workspace: thread.workspace,
    };
    setThreads((all) => [forked, ...all]);
    setMessagesByThread((all) => ({ ...all, [forkedId]: cloned }));
    setActiveId(forkedId);
    setEditing(null);
    setDraft('');
    setAttached([]);
    input.current?.focus();
  };

  useGlobalShortcuts({ newChat, setVoiceSignal, setSideChat, setZen, setSidebar, setModal });

  // Only the reply in flight can ask, so the task it belongs to is the one that needs the user.
  const needsYouId = waiting.length || questions.length ? pending?.threadId : undefined;
  const now = { workingId: pending?.threadId, needsYouId };
  const stateOf = (t: Thread) => taskState(t, messagesByThread[t.id], now);
  /** When the user last wrote in a task. Messages from older versions have no time, but their ids count up from when the app started. */
  const atOf = (t: Thread) => {
    const last = messagesByThread[t.id]?.filter((m) => m.from === 'user').at(-1);
    return last?.at ?? (last && last.id > 1.6e12 ? last.id : undefined);
  };
  const firstStart = !docked && !threads.some((t) => messagesByThread[t.id]?.length);

  /** The newest reply here that changed files, for the Changes tab. */
  const changed = messages.filter((m) => m.checkpoint && !m.checkpoint.reverted).at(-1);
  const canReview = Boolean(changed) && !pending && !checkRunning;
  const reviewOpen = Boolean(review && reviewed);
  const panelTab: PanelTab | null = reviewOpen || noChanges ? 'changes' : preview.open && !zen ? 'preview' : null;
  const showChanges = async () => {
    setSideChat(false);
    if (!canReview) return setNoChanges(true);
    await openReview(changed!.checkpoint!, changed!.id);
    setNoChanges(false);
  };
  const showPreview = () => {
    setReview(null);
    setNoChanges(false);
    setSideChat(false);
    preview.show();
  };
  const closePanel = () => {
    setReview(null);
    setNoChanges(false);
    preview.close();
  };
  // Someone waiting on the empty Changes tab sees the change as soon as there is one.
  useEffect(() => {
    if (noChanges && canReview) void showChanges();
  }, [noChanges, canReview, changed?.id]);
  const askHere = Boolean(waiting[0]) && !questions[0] && pending?.threadId === activeId;
  const approvalCard = waiting[0] && !questions[0] && (
    <ApprovalCard
      key={waiting[0].id}
      request={waiting[0]}
      queued={waiting.length - 1}
      onAnswer={(ok, always) => answerApproval(waiting[0].id, ok, always)}
      onAllowEdits={() => {
        setEditsAllowedFor(pending?.replyId ?? null);
        answerApproval(waiting[0].id, true);
      }}
    />
  );
  const projectBar = (part: 'project' | 'details', look?: 'heading' | 'crumb') => (
    <ProjectBar
      part={part}
      look={look}
      workspaceDir={workspaceDir}
      onWorkspace={selectWorkspace}
      recent={recentProjects}
      onPickWorkspace={workspaceApi ? () => void openWelcomeProject('folder') : undefined}
      up={docked && part === 'details'}
      branchLocked={Boolean(thread?.worktree)}
    />
  );

  /** Uzbek puts the project first, so the name goes wherever the sentence has room for it. */
  const [askBefore, askAfter] = tr('What should we build in {project}?').split('{project}');

  return (
    <div className="studio-stage flex h-full overflow-hidden" data-glisse-backdrop="">
      {zen && (
        <div className="fixed inset-x-0 top-0 z-50 flex justify-center pt-2 opacity-0 transition-opacity duration-200 hover:opacity-100">
          <button
            type="button"
            onClick={() => setZen(false)}
            className="rounded-full border border-line-strong bg-raised px-3 py-1 text-xs text-ink"
          >
            {tr('Exit Zen · Ctrl+Shift+Z')}
          </button>
        </div>
      )}
      <Sidebar
        open={sidebar && !zen}
        threads={threads}
        activeId={activeId}
        stateOf={stateOf}
        atOf={atOf}
        noteOf={(t) => outcome(messagesByThread[t.id] ?? [], t.status).text}
        workspaceDir={workspaceDir}
        onOpenFolder={workspaceApi ? () => void openWelcomeProject('folder') : undefined}
        onNewIn={(dir) => {
          newChat();
          openProject(dir);
        }}
        onSearch={() => setModal('palette')}
        onOpenTasks={() => setModal('tasks')}
        onClose={() => setSidebar(false)}
        onNew={newChat}
        onSelect={(id) => {
          openThread(id);
          if (editing) cancelEdit();
        }}
        onSettings={(tab) => {
          setSettingsTab(tab);
          setModal('settings');
        }}
        onAutomations={window.krytocode?.automations ? () => setModal('automations') : undefined}
        checkFailing={automations.some(isFailing)}
      />

      <main
        className={`sheet relative flex min-w-0 flex-1 overflow-hidden ${panelTab ? 'with-panel' : ''}`}
        style={{ '--controls': window.krytocode?.window && document.documentElement.dataset.os !== 'mac' ? '144px' : '12px' } as CSSProperties}
      >
        <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          zen={zen}
          sidebar={sidebar}
          onOpenSidebar={() => setSidebar(true)}
          title={docked ? thread?.title : undefined}
          mergeBranch={thread?.worktree && workspaceDir && window.krytocode?.worktrees ? thread.worktree.branch : undefined}
          onMerge={() => void mergeWorktree()}
          toast={toast}
          onToastDone={() => setToast(null)}
          panelOpen={panelTab !== null}
          onTogglePanel={
            panelTab ? closePanel : canReview ? () => void showChanges() : preview.available ? showPreview : docked ? () => void showChanges() : undefined
          }
        >
          {docked && projectBar('project', 'crumb')}
          {docked && <span aria-hidden="true" className="text-muted">/</span>}
        </AppHeader>

        <div className={`flex min-h-0 min-w-0 flex-1 flex-col px-5 ${docked ? '' : 'overflow-y-auto'}`}>
          <div className={docked ? 'contents' : 'my-auto w-full pt-4 pb-[8vh]'}>
          <ConversationStream
            streamRef={stream}
            docked={docked}
            forkedFrom={thread?.forkedFrom}
            onJumpToParent={openThread}
            heading={docked ? undefined : workspaceDir ? <>{askBefore}{projectBar('project', 'heading')}{askAfter}</> : tr('What should we build?')}
            hiddenCount={hiddenCount}
            onShowEarlier={() => setVisibleCount((n) => n + 60)}
          >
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
                        setAttached(m.attachments ?? []);
                        input.current?.focus();
                      }
                    : undefined
                }
                onFork={!pending ? () => forkThread(m.id) : undefined}
                onPin={pinToScratchpad}
                onRegenerate={m.from === 'agent' && !pending && !checkRunning && i === messages.length - 1 ? regenerate : undefined}
                awaitingReview={needsReview(m.checkpoint) && thread?.status === 'review' && i === messages.length - 1}
                onViewDiff={m.checkpoint && !m.checkpoint.reverted && !pending && !checkRunning ? () => (setSideChat(false), void openReview(m.checkpoint!, m.id)) : undefined}
                onRevert={m.checkpoint && !m.checkpoint.reverted && !pending && !checkRunning ? () => void revertCheckpoint(m.checkpoint!.workspaceDir, m.id) : undefined}
                onRunProjectCheck={activeId && m.checkpoint?.check && window.krytocode?.verify
                  ? () => void runProjectCheck(activeId, m.id, m.checkpoint!.workspaceDir)
                  : undefined}
                projectCheckRunning={checkingId === m.id}
                onOpenModels={openModelSetup}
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
            {askHere && approvalCard}
            {pending && pending.threadId === activeId && !askHere && !questions[0] && (
              <p className="flex items-center gap-2 text-sm text-muted"><span aria-hidden="true" className="spinner" /> {tr('Working…')}</p>
            )}
          </ConversationStream>

          <div className={`mx-auto w-full max-w-[45rem] shrink-0 ${docked ? 'pb-2.5' : ''}`}>
            {editing && (
              <p className="mb-1 flex items-center justify-between px-2 text-xs text-muted">
                {tr('Sending replaces that message and everything after it.')}
                <button type="button" className="chip" onClick={cancelEdit}>
                  {tr('Cancel edit')}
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
              <ClipboardErrorBanner
                onDebug={() => {
                  setDraft((prev) => (prev ? `${prev}\n\n\`\`\`\n${clipboardError}\n\`\`\`` : `${tr('Debug this error:')}\n\n\`\`\`\n${clipboardError}\n\`\`\``));
                  dismissClipboardError();
                  input.current?.focus();
                }}
                onDismiss={dismissClipboardError}
              />
            )}
            {questions[0] && (
              <QuestionCard key={questions[0].id} request={questions[0]} queued={questions.length - 1} onAnswer={(a) => answerQuestion(questions[0].id, a)} />
            )}
            {!askHere && approvalCard}
            <Composer
              inputRef={input}
              text={draft}
              onText={setDraft}
              attached={attached}
              onAttached={setAttached}
              docked={docked}
              placeholder={docked ? tr('Ask for a follow-up change') : tr('Describe it in your own words')}
              modelSignal={modelSignal}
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
              onAgentModel={(agentId, id) => setAgents(agents.map((a) => (a.id === agentId ? { ...a, modelId: id } : a)))}
              onSend={send}
              sendBlocked={checkRunning}
              workspaceDir={wsDir}
              symbols={symbols}
              verify={verifyOn}
              onVerify={wsDir && window.krytocode?.verify ? setVerifyOn : undefined}
              onStop={() => {
                verifyAttempts.current = 0;
                if (pending) setStatus(pending.threadId, 'done');
                setQueuePaused(true);
                setPending(null);
                setCompareRun(null);
              }}
            />
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-2 px-1 pt-1.5">
              <ModelPlace model={model} loading={loading} localMissing={localMissing} short={docked} onSetUpModel={openModelSetup} onChangeModel={() => setModelSignal((n) => n + 1)} />
              {workspaceDir || docked ? projectBar('details') : projectBar('project')}
            </div>
          </div>

          {!docked && (
            <HomePanel
              hasProject={Boolean(workspaceDir)}
              firstStart={firstStart}
              opening={openingProject}
              sampleOpen={isSample(wsDir)}
              onSample={workspaceApi?.openSample ? () => void openWelcomeProject('sample') : undefined}
              onOpenFolder={workspaceApi ? () => void openWelcomeProject('folder') : undefined}
              onSuggest={(text) => {
                setDraft(text);
                input.current?.focus();
              }}
            />
          )}
          </div>
        </div>
        </div>

        {panelTab && (
          <SidePanel tab={panelTab} files={changed?.checkpoint?.files} onChanges={() => void showChanges()} onPreview={preview.available ? showPreview : undefined} onClose={closePanel}>
            {review && reviewed ? (
              <ReviewPanel
                key={reviewed.id}
                review={review}
                message={reviewed}
                checking={checkRunning}
                onCheck={activeId && window.krytocode?.verify ? () => void runProjectCheck(activeId, reviewed.id, review.workspaceDir) : undefined}
                onExplain={model && review.threadId ? () => void explainReview(model) : undefined}
                explaining={explaining}
                explainHint={model && `${tr('{name} explains it.', { name: model.name })} ${onThisComputer(model) ? tr('The code stays on this computer.') : tr('These lines are sent to its online service.')}`}
                onKeep={(leftOut) => void keepReview(leftOut)}
                onUndo={() => void revertCheckpoint(review.workspaceDir, reviewed.id, review.threadId)}
              />
            ) : (
              panelTab === 'changes' && <p className="px-5 pt-3 text-mid">{pending ? tr('Changes show up here when the reply is finished.') : tr('This task has not changed any files.')}</p>
            )}
            {preview.open && !zen && (
              <PreviewPanel
                preview={preview}
                hidden={panelTab !== 'preview'}
                onAskFix={(text) => {
                  setDraft((current) => (current.trim() ? `${current}\n\n${text}` : text));
                  input.current?.focus();
                }}
              />
            )}
          </SidePanel>
        )}
      </main>

      <SideChatDrawer
        open={sideChat && !zen}
        tab={sideChatTab}
        onTabChange={setSideChatTab}
        fastModel={helperModel(models, model)}
        scratchItems={scratchItems}
        onAddScratch={pinToScratchpad}
        onRemoveScratch={removeScratchItem}
        onSendToMain={sendSideToMain}
        onClose={() => setSideChat(false)}
      />

      <AppModals
        modal={modal}
        setModal={setModal}
        prefs={prefs}
        setPrefs={setPrefs}
        catalog={catalog}
        setCatalog={setCatalog}
        settingsTab={settingsTab}
        setSettingsTab={setSettingsTab}
        agents={agents}
        enabled={enabled}
        setAgents={setAgents}
        agentId={agentId}
        setAgentId={setAgentId}
        agentAbout={agent.about}
        models={models}
        model={model}
        playbooks={playbooks}
        projectKey={projectKey}
        setPlaybooksByProject={setPlaybooksByProject}
        sidebar={sidebar}
        setSidebar={setSidebar}
        zen={zen}
        setZen={setZen}
        workspaceDir={workspaceDir}
        newChat={newChat}
        newWorktree={newWorktree}
        runPlaybook={runPlaybook}
        setToast={setToast}
        automations={automations}
        onFixCheck={fixCheck}
        threads={threads}
        onOpenThread={openThread}
        onSideChat={() => setSideChat(true)}
      />
    </div>
  );
}
