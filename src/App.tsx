import { useEffect, useRef, useState } from 'react';
import ApprovalCard from './components/ApprovalCard';
import CompareView from './components/CompareView';
import AppHeader from './components/app/AppHeader';
import AppModals from './components/app/AppModals';
import ClipboardErrorBanner from './components/app/ClipboardErrorBanner';
import ConversationStream from './components/app/ConversationStream';
import HomeSuggestions from './components/app/HomeSuggestions';
import WelcomeActions from './components/app/WelcomeActions';
import QuestionCard from './components/QuestionCard';
import QuickAsk from './components/QuickAsk';
import SideChatDrawer from './components/SideChatDrawer';
import Composer from './components/composer/Composer';
import QueuedMessagesCard from './components/composer/QueuedMessagesCard';
import MessageItem from './components/Message';
import ProjectBar from './components/ProjectBar';
import { skillPrompt } from './components/settings/catalog';
import Sidebar from './components/Sidebar';
import { DEFAULT_PREFS, MODES, STARTER_PLAYBOOKS } from './data';
import { errorMessage, platform } from './lib/platform';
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
import type { SymbolInfo } from './types/ipc';
import type { Attachment, EffortLevel, Message, Mode, Playbook, Thread } from './types';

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
  const { catalog, setCatalog, loading } = useCatalog();
  useAppearance(prefs);
  const { threads, setThreads, messagesByThread, setMessagesByThread, activeId, setActiveId, thread, messages, setStatus, patch } = useConversations();
  const [mode, setMode] = useState<Mode>('chat');
  const [editing, setEditing] = useState<{ threadId: string; messageId: number } | null>(null);
  const [draft, setDraft] = useState('');
  const [attached, setAttached] = useState<Attachment[]>([]);
  const [pending, setPending] = useState<PendingReply | null>(null);
  const [searching, setSearching] = useState(false);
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
  const { agents, setAgents, agentId, setAgentId, agent, models, model, compareModel, setCompareModelId, hideModel } = useModels({ catalog, prefs, setPrefs, setToast });
  const [workspaceDir, setWorkspaceDir] = useStored<string | null>('kryto.workspace', null);
  const [recentProjects, setRecentProjects] = useStored<string[]>('kryto.recentProjects', []);
  const [openingProject, setOpeningProject] = useState<'sample' | 'folder' | null>(null);
  const { diffModal, setDiffModal, openCheckpointDiff, revertCheckpoint, invalidateCheck, checkingId, runProjectCheck } = useCheckpoints({ activeId, setStatus, setToast, patch });
  const checkRunning = checkingId !== null;
  const [verifyOn, setVerifyOn] = useStored('kryto.verify', false);
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [visibleCount, setVisibleCount] = useState(60);
  const verifyRef = useRef(verifyOn);
  verifyRef.current = verifyOn;
  const verifyAttempts = useRef(0);
  const [voiceSignal, setVoiceSignal] = useState(0);
  const [sideChat, setSideChat] = useState(false);
  const [sideChatTab, setSideChatTab] = useState<'chat' | 'scratchpad'>('chat');
  const input = useRef<HTMLTextAreaElement>(null);
  const stream = useRef<HTMLDivElement>(null);
  // Checkpoints use message IDs on disk, so a new session must not reuse the old counter.
  const nextId = useRef(Date.now());

  const { queue, setQueue, queuePaused, setQueuePaused, threadQueue, editQueued, deleteQueued } = useQueue({ activeId, setDraft, setAttached, input });
  const contextTokens = messages.reduce((sum, m) => sum + Math.ceil(messageContent(m).length / 4), 0) + Math.ceil(withAttachments(draft, attached).length / 4);
  const wsDir = thread?.worktree?.path ?? workspaceDir;
  const projectKey = wsDir || 'default';
  const customPlaybooks = Array.isArray(playbooksByProject[projectKey]) ? playbooksByProject[projectKey] : [];
  const playbooks = [...STARTER_PLAYBOOKS, ...customPlaybooks];
  const { scratchItems, pinToScratchpad, removeScratchItem } = useScratchpad({ projectKey, nextId, setSideChatTab, setSideChat, setToast });
  const { newWorktree, mergeWorktree } = useWorktrees({ workspaceDir, thread, setThreads, setMessagesByThread, setActiveId, setEditing, setDraft, input, setToast });

  const xray = contextXray(messages, agent.about);
  const hiddenCount = Math.max(0, messages.length - visibleCount);
  const shownMessages = hiddenCount ? messages.slice(hiddenCount) : messages;
  const home = MODES[mode];
  // The composer stays centred until something has actually been sent.
  const docked = messages.length > 0;

  const selectWorkspace = (dir: string | null) => {
    setWorkspaceDir(dir);
    if (dir) setRecentProjects((recent) => [dir, ...recent.filter((path) => path !== dir)].slice(0, 6));
  };

  const workspaceApi = window.krytocode?.checkpoints;
  const openWelcomeProject = async (kind: 'sample' | 'folder') => {
    if (!workspaceApi || openingProject) return;
    setOpeningProject(kind);
    try {
      const dir = kind === 'sample' ? await workspaceApi.openSample() : await workspaceApi.pickWorkspace();
      if (!dir) return;
      selectWorkspace(dir);
      if (kind === 'sample') {
        setMode('project');
        setDraft((current) => current.trim() ? current : 'Fix the cart total so it updates when the quantity changes. Keep the existing tests.');
      }
      input.current?.focus();
    } catch (error) {
      setToast({ text: `Could not open the ${kind}. ${errorMessage(error)}` });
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
  const workingTitle = threads.find((t) => t.id === pending?.threadId)?.title ?? '';
  useNotifications({ flags: prefs.flags, working: Boolean(pending) || (queue.length > 0 && !queuePaused), title: workingTitle, approvals, questions });

  useReplyRunner({ pending, setPending, threads, workspaceDir, prefs, models, agent, setStatus, patch, setToast, setQueue, verifyRef, verifyAttempts, nextId });

  const { compareMode, setCompareMode, compareRun, setCompareRun, keepCompareReply } = useCompare({ prefs, effortByModel, setMessagesByThread, nextId });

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
    const identity = model ? ` The model answering is ${model.name}. If earlier replies in this chat name a different model, they came from another model; do not repeat that claim.` : '';
    const system = `You are the ${agent.name} agent. ${agent.about}.${identity}${prefs.permission === 'read' ? ' You are read-only: do not propose applying edits.' : prefs.permission === 'ask' ? ' Ask before proposing file edits.' : ''}${builtIn.text}${nextStepsHint}`;
    const turns = [...history.slice(-40), { role: 'user' as const, content: withAttachments(text, attachments) }];

    if (compareMode && model && compareModel) {
      setMessagesByThread((all) => ({
        ...all,
        [threadId]: [...(keep ?? all[threadId] ?? []), { id: userId, from: 'user', text, ...files }],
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
      { id: userId, from: 'user', text, ...files },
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
        if (!summary.trim()) throw new Error('The model returned an empty summary, so nothing was compacted.');
        summaries.push(summary.trim());
      }
      const compacted: Message = { id: nextId.current++, from: 'agent', agent: 'Compacted Context', text: summaries.join('\n\n') };
      setMessagesByThread((all) => ({ ...all, [activeId]: [compacted, ...(all[activeId] ?? []).filter((m) => !olderIds.has(m.id))] }));
      setToast({
        text: `Compacted ${older.length} older turns`,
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
    if (at >= 0) dispatch(thread.id, list[at].text, list[at].attachments, list.slice(0, at));
  };

  const newChat = () => {
    const id = `t-${Date.now()}`;
    const created: Thread = { id, folder: mode === 'chat' ? 'Chats' : home.label, title: 'New conversation' };
    setThreads((all) => [created, ...all]);
    setMessagesByThread((all) => ({ ...all, [id]: [] }));
    setActiveId(id);
    setEditing(null);
    setDraft('');
    setAttached([]);
    input.current?.focus();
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
    setAttached([]);
    input.current?.focus();
  };

  useGlobalShortcuts({ setVoiceSignal, setSideChat, setZen, setSidebar, setModal });

  const openSearch = (on: boolean) => {
    setSearching(on);
    if (on) setSidebar(true);
  };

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
        <AppHeader
          zen={zen}
          sidebar={sidebar}
          onOpenSidebar={() => setSidebar(true)}
          title={thread?.title ?? 'New conversation'}
          mergeBranch={thread?.worktree && workspaceDir && window.krytocode?.worktrees ? thread.worktree.branch : undefined}
          onMerge={() => void mergeWorktree()}
          toast={toast}
          onToastDone={() => setToast(null)}
          sideChat={sideChat}
          onToggleSideChat={() => setSideChat((open) => !open)}
          onOpenTasks={() => setModal('tasks')}
        />

        {/* The composer stays one element; the spacer below it collapses to dock it. */}
        <div className="flex min-h-0 flex-1 flex-col px-4">
          <ConversationStream
            streamRef={stream}
            docked={docked}
            forkedFrom={thread?.forkedFrom}
            onJumpToParent={setActiveId}
            showModePicker={!messages.length && !thread}
            mode={mode}
            onMode={setMode}
            heading={!messages.length ? (thread?.title ?? home.heading) : undefined}
            hiddenCount={hiddenCount}
            onShowEarlier={() => setVisibleCount((n) => n + 60)}
          >
            {!docked && (
              <WelcomeActions
                model={model}
                loading={loading}
                opening={openingProject}
                onSample={workspaceApi?.openSample ? () => void openWelcomeProject('sample') : undefined}
                onOpenFolder={workspaceApi ? () => void openWelcomeProject('folder') : undefined}
                onSetUpModel={openModelSetup}
              />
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
                        setAttached(m.attachments ?? []);
                        input.current?.focus();
                      }
                    : undefined
                }
                onFork={!pending ? () => forkThread(m.id) : undefined}
                onPin={pinToScratchpad}
                onRegenerate={m.from === 'agent' && !pending && !checkRunning && i === messages.length - 1 ? regenerate : undefined}
                onViewDiff={m.checkpoint && !m.checkpoint.reverted && !pending && !checkRunning ? () => void openCheckpointDiff(m.checkpoint!, m.id) : undefined}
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
            {pending && pending.threadId === activeId && <p className="text-muted">Working…</p>}
          </ConversationStream>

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
              <ClipboardErrorBanner
                onDebug={() => {
                  setDraft((prev) => (prev ? `${prev}\n\n\`\`\`\n${clipboardError}\n\`\`\`` : `Debug this error:\n\n\`\`\`\n${clipboardError}\n\`\`\``));
                  dismissClipboardError();
                  input.current?.focus();
                }}
                onDismiss={dismissClipboardError}
              />
            )}
            {questions[0] && (
              <QuestionCard key={questions[0].id} request={questions[0]} queued={questions.length - 1} onAnswer={(a) => answerQuestion(questions[0].id, a)} />
            )}
            {!questions[0] && approvals[0] && (
              <ApprovalCard
                key={approvals[0].id}
                request={approvals[0]}
                queued={approvals.length - 1}
                onAnswer={(ok, always) => answerApproval(approvals[0].id, ok, always)}
              />
            )}
            <Composer
              inputRef={input}
              text={draft}
              onText={setDraft}
              attached={attached}
              onAttached={setAttached}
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
            <div className="pt-2">
              <ProjectBar
                workspaceDir={workspaceDir}
                onWorkspace={selectWorkspace}
                recent={recentProjects}
                onPickWorkspace={workspaceApi ? () => void openWelcomeProject('folder') : undefined}
                up={docked}
                branchLocked={Boolean(thread?.worktree)}
              />
            </div>
          </div>

          <HomeSuggestions
            docked={docked}
            suggestions={home.suggestions}
            onPick={(prompt) => {
              setDraft(prompt);
              input.current?.focus();
            }}
          />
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
        diffModal={diffModal}
        setDiffModal={setDiffModal}
        revertCheckpoint={revertCheckpoint}
        invalidateCheck={invalidateCheck}
        setStatus={setStatus}
        setToast={setToast}
      />
    </div>
  );
}
