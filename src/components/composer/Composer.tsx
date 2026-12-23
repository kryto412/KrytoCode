import { useEffect, useRef, useState, type ChangeEvent, type Dispatch, type ReactNode, type Ref, type SetStateAction } from 'react';
import { MAX_ATTACHED_CHARS, readAttachments } from '../../lib/attachments';
import { effortLabel } from '../../lib/effort';
import { platform } from '../../lib/platform';
import { helperModel } from '../../lib/roles';
import type { Agent, Attachment, EffortLevel, Model, Playbook, Prefs } from '../../types';
import type { SymbolInfo } from '../../types/ipc';
import Switch from '../Switch';
import Icon, { type IconName } from '../Icon';
import Menu from './Menu';
import { BrandMark } from '../Brand';
import { brandOf, cleanName } from '../../lib/brand';
import ModelList, { HealthDot } from './ModelList';
import AgentContextMenu from './AgentContextMenu';
import CheckCommandField from './CheckCommandField';
import UsagePanel, { type ContextXRay } from './UsagePanel';
import { language, msg, tr } from '../../lib/i18n';

interface Props {
  inputRef: Ref<HTMLTextAreaElement>;
  text: string;
  onText: (next: string) => void;
  docked: boolean;
  queued: number;
  streaming?: boolean;
  agents: Agent[];
  agent: Agent;
  models: Model[];
  model: Model | undefined;
  compare?: boolean;
  onToggleCompare?: () => void;
  compareModel?: Model | undefined;
  onCompareModel?: (id: string) => void;
  effortByModel: Record<string, EffortLevel>;
  onEffort: (modelId: string, effort: EffortLevel) => void;
  onHideModel?: (modelId: string) => void;
  contextTokens: number;
  xray?: ContextXRay;
  onPruneAttachment?: (messageId: number, label: string) => void;
  onCompactHistory?: () => void;
  compacting?: boolean;
  playbooks?: Playbook[];
  onRunPlaybook?: (playbook: Playbook) => void;
  onNewPlaybook?: () => void;
  showQuotaIndicator: boolean;
  quotaIndicatorMode: Prefs['quotaIndicatorMode'];
  voiceSignal?: number;
  loading: boolean;
  permission: Prefs['permission'];
  onPermission: (next: Prefs['permission']) => void;
  sendKey: Prefs['sendKey'];
  onAgent: (id: string) => void;
  onNewAgent: () => void;
  onModel: (id: string) => void;
  /** Right-click an agent to change the model it uses (empty id = auto). */
  onAgentModel?: (agentId: string, modelId: string) => void;
  onSend: (text: string, attachments: Attachment[]) => void | false;
  sendBlocked?: boolean;
  /** Files added to the message being written. */
  attached: Attachment[];
  onAttached: Dispatch<SetStateAction<Attachment[]>>;
  onStop?: () => void;
  /** Shown first in the bottom row, such as the project on the home screen. */
  lead?: ReactNode;
  placeholder: string;
  /** Opens the model list each time this number goes up. */
  modelSignal?: number;
  workspaceDir?: string | null;
  symbols?: SymbolInfo[];
  verify?: boolean;
  onVerify?: (next: boolean) => void;
}

const KIND_LETTER: Record<SymbolInfo['kind'], string> = { function: 'f', class: 'C', component: 'c', type: 'T' };

/** Subsequence match; lower score ranks higher. Returns null when the query is not a subsequence. */
function fuzzyScore(name: string, query: string): number | null {
  const n = name.toLowerCase();
  const q = query.toLowerCase();
  if (!q) return 0;
  let at = 0;
  let gaps = 0;
  let last = -1;
  for (const ch of q) {
    const found = n.indexOf(ch, at);
    if (found < 0) return null;
    gaps += last >= 0 ? found - last - 1 : found * 0.5;
    last = found;
    at = found + 1;
  }
  return gaps + (n.startsWith(q) ? -5 : 0) + n.length * 0.01;
}

const PERMISSIONS: { id: Prefs['permission']; name: string; short: string; about: string }[] = [
  { id: 'edit', name: msg('Auto'), short: msg('Edits by itself'), about: msg('Edits apply without asking; commands still ask') },
  { id: 'ask', name: msg('Ask'), short: msg('Asks first'), about: msg('Approve each edit and command') },
  { id: 'read', name: msg('Read-Only'), short: msg('Only reads'), about: msg('Read and search only; no edits or commands') },
];

const VOICE_LANGS = ['en-US', 'ru-RU', 'uz-UZ'] as const;

function defaultVoiceLang(): (typeof VOICE_LANGS)[number] {
  const nav = language();
  if (nav.startsWith('uz')) return 'uz-UZ';
  if (nav.startsWith('ru')) return 'ru-RU';
  return 'en-US';
}

/** The Add files menu holds two more lists. It always opens on its first page. */
function Pages({ children }: { children: (page: 'main' | 'agent' | 'usage', setPage: (page: 'agent' | 'usage') => void) => ReactNode }) {
  const [page, setPage] = useState<'main' | 'agent' | 'usage'>('main');
  return (
    <>
      {page !== 'main' && (
        <button type="button" autoFocus className="menu-item mb-1 text-muted" onClick={() => setPage('main')}>
          <span className="rotate-180"><Icon name="chevronRight" size={14} /></span> {tr('Back')}
        </button>
      )}
      {children(page, setPage)}
    </>
  );
}

export default function Composer(props: Props) {
  const { text, onText, docked, agent, agents, model, models, effortByModel } = props;
  const modelName = model?.name ?? (props.loading ? tr('Loading models…') : tr('No model'));
  const activeEffort = model ? effortLabel(model.provider, model.modelId, effortByModel[model.id]) : null;
  const permission = PERMISSIONS.find((p) => p.id === props.permission) ?? PERMISSIONS[1];
  const { attached, onAttached: setAttached } = props;
  const [attachNote, setAttachNote] = useState('');
  const [mentions, setMentions] = useState<SymbolInfo[]>([]);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [popClosed, setPopClosed] = useState(false);
  const [agentMenu, setAgentMenu] = useState<{ agent: Agent; x: number; y: number } | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [recording, setRecording] = useState(false);
  const [voiceLang, setVoiceLang] = useState<(typeof VOICE_LANGS)[number]>(defaultVoiceLang);
  const [voiceError, setVoiceError] = useState('');
  const [enhancing, setEnhancing] = useState(false);
  const [preEnhanceText, setPreEnhanceText] = useState<string | null>(null);
  const enhanceAbortRef = useRef<AbortController | null>(null);
  const dragDepth = useRef(0);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const voiceBaseRef = useRef('');
  const textRef = useRef(text);
  textRef.current = text;
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const stopVoice = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // already stopped
    }
    recognitionRef.current = null;
    setRecording(false);
  };

  const toggleVoice = () => {
    if (recording) {
      stopVoice();
      return;
    }
    setVoiceError('');
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError(tr('Speech recognition is not supported in this environment.'));
      return;
    }
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = voiceLang;
    voiceBaseRef.current = textRef.current;

    rec.onresult = (event: any) => {
      let finalChunk = '';
      let interimChunk = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript ?? '';
        if (res.isFinal) finalChunk += transcript;
        else interimChunk += transcript;
      }
      const base = voiceBaseRef.current;
      const spoken = `${finalChunk}${interimChunk}`.trimStart();
      const spacer = base && !base.endsWith(' ') && spoken ? ' ' : '';
      onTextRef.current(`${base}${spacer}${spoken}`);
    };

    rec.onerror = (event: any) => {
      const code = event?.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceError(tr('Microphone permission denied. Allow mic access in system settings.'));
      } else if (code !== 'aborted' && code !== 'no-speech') {
        setVoiceError(tr('Voice input error: {code}', { code: code ?? '?' }));
      }
      stopVoice();
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setRecording(false);
    };

    try {
      recognitionRef.current = rec;
      rec.start();
      setRecording(true);
    } catch (error) {
      setVoiceError(error instanceof Error ? error.message : tr('Unable to start voice input.'));
      stopVoice();
    }
  };

  useEffect(() => {
    if (props.voiceSignal) toggleVoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.voiceSignal]);

  useEffect(() => () => {
    stopVoice();
    enhanceAbortRef.current?.abort();
  }, []);

  const enhancePrompt = async () => {
    const raw = text.trim();
    if (!raw || enhancing) return;
    const fastModel = helperModel(models, model);
    if (!fastModel) {
      setVoiceError(tr('No model connected to enhance prompt.'));
      return;
    }
    setPreEnhanceText(text);
    setEnhancing(true);
    let rewritten = '';
    const ctrl = new AbortController();
    enhanceAbortRef.current = ctrl;
    try {
      await platform.chat(
        {
          provider: fastModel.provider,
          modelId: fastModel.modelId,
          system:
            'Rewrite the user prompt into a crisp, clear, token-efficient prompt that preserves all technical intent. Return ONLY the improved prompt with no preamble or quotes.',
          messages: [{ role: 'user', content: raw }],
        },
        (delta) => {
          rewritten += delta;
          onText(rewritten);
        },
        ctrl.signal,
      );
    } catch (err) {
      if (!ctrl.signal.aborted) {
        onText(text);
        setPreEnhanceText(null);
        setVoiceError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setEnhancing(false);
      enhanceAbortRef.current = null;
    }
  };

  const addFiles = async (picked: File[]) => {
    if (!picked.length) return;
    const room = MAX_ATTACHED_CHARS - attached.reduce((sum, a) => sum + a.text.length, 0);
    const { attachments, problems } = await readAttachments(picked, room);
    const names = new Set(attachments.map((a) => a.name));
    setAttached((prev) => [...prev.filter((a) => !names.has(a.name)), ...attachments]);
    setAttachNote(problems.length > 3 ? `${problems.slice(0, 3).join(' ')} And ${problems.length - 3} more.` : problems.join(' '));
  };

  const attach = (e: ChangeEvent<HTMLInputElement>) => {
    void addFiles([...(e.target.files ?? [])]);
    e.target.value = '';
  };

  const insert = (token: string) => onText(`${text}${text && !text.endsWith(' ') ? ' ' : ''}${token}`);

  const mentionMatch = /(^|\s)@(\w*)$/.exec(text.slice(0, caret));
  const mentionQuery = mentionMatch ? mentionMatch[2] : null;
  const suggestions =
    mentionQuery !== null && !popClosed && props.symbols?.length
      ? props.symbols
          .map((s) => ({ s, score: fuzzyScore(s.name, mentionQuery) }))
          .filter((x): x is { s: SymbolInfo; score: number } => x.score !== null)
          .sort((a, b) => a.score - b.score)
          .slice(0, 8)
          .map((x) => x.s)
      : [];
  const popOpen = suggestions.length > 0;
  const activePick = Math.min(pick, Math.max(0, suggestions.length - 1));

  const choose = (sym: SymbolInfo) => {
    if (mentionQuery === null) return;
    const start = caret - mentionQuery.length - 1;
    onText(`${text.slice(0, start)}@${sym.name} ${text.slice(caret)}`);
    setMentions((prev) => (prev.some((m) => m.name === sym.name && m.file === sym.file) ? prev : [...prev, sym]));
    const pos = start + sym.name.length + 2;
    setCaret(pos);
    setPick(0);
    requestAnimationFrame(() => {
      const el = areaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const send = async () => {
    if (!text.trim() || props.sendBlocked) return;
    let body = text.trim();
    const used = mentions.filter((m) => body.includes(`@${m.name}`));
    if (used.length && props.workspaceDir && window.krytocode?.symbols) {
      const fence = '`'.repeat(3);
      const blocks: string[] = [];
      for (const m of used) {
        try {
          const b = await window.krytocode.symbols.read(props.workspaceDir, m.file, m.startLine, m.endLine);
          blocks.push(`${fence}\n// ${m.file}:${b.startLine}-${b.endLine}\n${b.text}\n${fence}`);
        } catch {
          // skip unreadable symbol
        }
      }
      if (blocks.length) body = `${body}\n\n${blocks.join('\n\n')}`;
    }
    if (props.onSend(body, attached) === false) return;
    onText('');
    setAttached([]);
    setAttachNote('');
    setMentions([]);
  };

  const actions: { label: string; icon: IconName; run: () => void }[] = [
    { label: tr('Files'), icon: 'file', run: () => files.current?.click() },
    { label: tr('Folder'), icon: 'folder', run: () => folder.current?.click() },
    { label: tr('Mentions'), icon: 'at', run: () => insert('@') },
    { label: tr('Actions'), icon: 'bolt', run: () => insert('/') },
    { label: tr('Browser'), icon: 'globe', run: () => insert('@browser ') },
  ];

  const agentList = (close: () => void) => (
    <>
      {agents.map((a) => (
        <button
          key={a.id}
          type="button"
          className="menu-item py-1"
          aria-pressed={a.id === agent.id}
          onClick={() => {
            props.onAgent(a.id);
            close();
          }}
          onContextMenu={(e) => {
            if (!props.onAgentModel) return;
            e.preventDefault();
            e.stopPropagation();
            setAgentMenu({ agent: a, x: e.clientX, y: e.clientY });
          }}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{tr(a.name)}</span>
            <span className="block truncate text-xs text-muted">{tr(a.about)}</span>
          </span>
          {a.id === agent.id && <Icon name="check" />}
        </button>
      ))}
      <button
        type="button"
        className="menu-item mt-1 border-t border-line"
        onClick={() => {
          close();
          props.onNewAgent();
        }}
      >
        <Icon name="plus" /> {tr('New custom agent')}
      </button>
    </>
  );

  return (
    <>
      {props.compare && props.onCompareModel && (
        <div className="animate-pop mb-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-raised px-3 py-1 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-muted">vs</span>
            <Menu
              label={tr('Compare model: {x}', { x: props.compareModel?.name ?? 'Pick 2nd model' })}
              up={docked}
              width="w-80"
              trigger={
                <>
                  <span className="max-w-48 truncate">{props.compareModel?.name ?? tr('Pick 2nd model')}</span>
                  <Icon name="chevron" size={14} />
                </>
              }
            >
              {(close) => (
                <ModelList
                  models={models}
                  selected={props.compareModel?.id ?? ''}
                  effortByModel={effortByModel}
                  onEffort={props.onEffort}
                  onHideModel={props.onHideModel}
                  onPick={(id) => {
                    props.onCompareModel!(id);
                    close();
                  }}
                />
              )}
            </Menu>
          </div>
          {props.onToggleCompare && (
            <button
              type="button"
              aria-label={tr('Exit Compare mode')}
              title={tr('Exit Compare mode')}
              onClick={props.onToggleCompare}
              className="icon-btn size-6"
            >
              <Icon name="close" size={12} />
            </button>
          )}
        </div>
      )}

      <div
        className={`bezel @container relative z-10 ${dragging ? 'border-line-strong bg-raised' : ''}`}
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepth.current += 1;
          if (e.dataTransfer?.types.includes('Files')) setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          void addFiles([...(e.dataTransfer?.files ?? [])]);
        }}
      >
        <div className="p-3">
      <input ref={files} type="file" multiple hidden onChange={attach} />
      <input ref={folder} type="file" hidden onChange={attach} {...{ webkitdirectory: '' }} />

      {attached.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 px-1 pb-1">
          {attached.map(({ name }) => (
            <li key={name} className="flex items-center gap-1 rounded-lg bg-raised py-0.5 pr-1 pl-2 text-xs">
              <span className="max-w-48 truncate">{name}</span>
              <button type="button" aria-label={tr('Remove {name}', { name })} className="grid size-6 place-items-center" onClick={() => setAttached((prev) => prev.filter((a) => a.name !== name))}>
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {attachNote && (
        <p role="status" className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-raised/60 px-2.5 py-1 text-xs text-warn">
          <span>{attachNote}</span>
          <button type="button" aria-label={tr('Dismiss file note')} onClick={() => setAttachNote('')} className="hover:text-ink">
            <Icon name="close" size={12} />
          </button>
        </p>
      )}

      {preEnhanceText !== null && !enhancing && (
        <div className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-raised/60 px-2.5 py-1 text-xs text-muted">
          <span>{tr('Prompt enhanced')}</span>
          <span className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onText(preEnhanceText);
                setPreEnhanceText(null);
              }}
              className="font-medium text-ink underline underline-offset-2 hover:opacity-80"
            >
              {tr('Undo')}
            </button>
            <button type="button" aria-label={tr('Dismiss')} onClick={() => setPreEnhanceText(null)} className="hover:text-ink">
              <Icon name="close" size={12} />
            </button>
          </span>
        </div>
      )}

      {voiceError && (
        <p role="status" className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-bad/10 px-2.5 py-1 text-xs text-bad">
          <span>{voiceError}</span>
          <button type="button" aria-label={tr('Dismiss voice error')} onClick={() => setVoiceError('')} className="text-bad hover:opacity-80">
            <Icon name="close" size={12} />
          </button>
        </p>
      )}

      <div className="relative">
      {popOpen && (
        <ul role="listbox" aria-label={tr('Symbols')} className="animate-pop absolute bottom-full left-0 z-20 mb-1 max-h-56 w-72 max-w-full overflow-y-auto rounded-xl border border-line-strong bg-surface p-1 text-xs shadow-lg">
          {suggestions.map((sym, i) => (
            <li key={`${sym.file}:${sym.startLine}:${sym.name}`} role="option" aria-selected={i === activePick}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(sym);
                }}
                onMouseEnter={() => setPick(i)}
                className={`menu-item gap-2 py-1 ${i === activePick ? 'bg-raised text-ink' : 'text-muted'}`}
              >
                <span className="grid size-4 shrink-0 place-items-center rounded bg-sidebar font-mono text-[11px] font-medium">{KIND_LETTER[sym.kind]}</span>
                <span className="shrink-0 font-medium text-ink">{sym.name}</span>
                <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px]">{`${sym.file}:${sym.startLine}-${sym.endLine}`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={(el) => {
          areaRef.current = el;
          const r = props.inputRef;
          if (typeof r === 'function') r(el);
          else if (r) (r as { current: HTMLTextAreaElement | null }).current = el;
        }}
        rows={2}
        value={text}
        aria-label={tr('Message {name}', { name: agent.name })}
        placeholder={props.placeholder}
        className={`field-sizing-content max-h-48 w-full resize-none bg-transparent px-1.5 pt-1 pb-2 text-base outline-none ${docked ? '' : 'min-h-24'}`}
        onChange={(e) => {
          onText(e.target.value);
          setCaret(e.target.selectionStart);
          setPopClosed(false);
          setPick(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (popOpen) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setPick((activePick + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length);
              return;
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
              e.preventDefault();
              choose(suggestions[activePick]);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setPopClosed(true);
              return;
            }
          }
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.shiftKey) return;
          if (props.sendKey === 'mod-enter' && !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          void send();
        }}
      />
      </div>

      <div className="flex items-end justify-between gap-1.5">
        {/* Wraps when a panel beside the chat leaves little room. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {props.lead}
          <Menu label={tr('Add files and tools')} triggerClass="chip shrink-0 px-2" up={docked} width="w-80" trigger={<><Icon name="clip" /><span className="hidden @xl:inline">{tr('Add files')}</span></>}>
            {(close) => (
              <Pages>
                {(page, setPage) =>
                  page === 'agent' ? (
                    agentList(close)
                  ) : page === 'usage' && props.quotaIndicatorMode !== 'off' ? (
                    <UsagePanel
                      models={models}
                      model={model}
                      contextTokens={props.contextTokens}
                      xray={props.xray}
                      onPruneAttachment={props.onPruneAttachment}
                      onCompactHistory={props.onCompactHistory}
                      compacting={props.compacting}
                      mode={props.quotaIndicatorMode}
                    />
                  ) : (
                    <>
                      {actions.map((a) => (
                        <button
                          key={a.label}
                          type="button"
                          className="menu-item"
                          onClick={() => {
                            close();
                            a.run();
                          }}
                        >
                          <Icon name={a.icon} /> {a.label}
                        </button>
                      ))}
                      <div className="my-1 border-t border-[var(--border)]" />
                      <button
                        type="button"
                        className="menu-item justify-between"
                        disabled={!text.trim() || enhancing}
                        onClick={() => {
                          close();
                          void enhancePrompt();
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <Icon name="wand" /> {enhancing ? tr('Enhancing…') : tr('Enhance prompt')}
                        </span>
                      </button>
                      {props.onVerify && (
                        <div className="px-2">
                          <Switch label={tr('Verify until green')} checked={Boolean(props.verify)} onChange={props.onVerify} />
                          {props.verify && props.workspaceDir && <CheckCommandField workspaceDir={props.workspaceDir} />}
                        </div>
                      )}
                      {props.onToggleCompare && (
                        <button
                          type="button"
                          className="menu-item justify-between"
                          aria-pressed={Boolean(props.compare)}
                          onClick={() => {
                            close();
                            props.onToggleCompare!();
                          }}
                        >
                          <span className="flex items-center gap-2">
                            <Icon name="columns2" /> {tr('Compare (2-Model)')}
                          </span>
                          {props.compare && <Icon name="check" size={14} />}
                        </button>
                      )}
                      <div className="my-1 border-t border-[var(--border)]" />
                      <button type="button" className="menu-item justify-between" onClick={() => setPage('agent')}>
                        <span className="flex items-center gap-2"><Icon name="bolt" /> {tr('Agent: {name}', { name: tr(agent.name) })}</span>
                        <Icon name="chevronRight" size={14} />
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          className="menu-item"
                          title={tr('Voice input ({voiceLang}, Ctrl+Shift+M)', { voiceLang })}
                          onClick={() => {
                            close();
                            toggleVoice();
                          }}
                        >
                          <Icon name="mic" /> {recording ? tr('Stop voice input ({voiceLang})', { voiceLang }) : tr('Speak instead of typing')}
                        </button>
                        <span role="group" aria-label={tr('Language you speak')} className="flex shrink-0">
                          {VOICE_LANGS.map((l) => (
                            <button key={l} type="button" aria-pressed={l === voiceLang} className="chip px-1.5 text-xs uppercase aria-pressed:text-ink aria-pressed:underline aria-pressed:underline-offset-4" onClick={() => setVoiceLang(l)}>
                              {l.slice(0, 2)}
                            </button>
                          ))}
                        </span>
                      </div>
                      {props.showQuotaIndicator && props.quotaIndicatorMode !== 'off' && (
                        <button type="button" className="menu-item justify-between" onClick={() => setPage('usage')}>
                          <span className="flex items-center gap-2"><Icon name="clock" /> {tr('Usage and limits')}</span>
                          <Icon name="chevronRight" size={14} />
                        </button>
                      )}
                      {props.playbooks && props.playbooks.length > 0 && props.onRunPlaybook && (
                        <>
                          <div className="my-1 border-t border-[var(--border)]" />
                          <p className="px-2 py-0.5 text-[11px] font-medium text-muted">{tr('Playbooks')}</p>
                          {props.playbooks.map((pb) => (
                            <button
                              key={pb.id}
                              type="button"
                              className="menu-item justify-between"
                              onClick={() => {
                                close();
                                props.onRunPlaybook!(pb);
                              }}
                            >
                              <span className="truncate">{pb.name}</span>
                              <span className="text-[11px] text-muted">{pb.steps.length}</span>
                            </button>
                          ))}
                          {props.onNewPlaybook && (
                            <button
                              type="button"
                              className="menu-item text-muted"
                              onClick={() => {
                                close();
                                props.onNewPlaybook!();
                              }}
                            >
                              <Icon name="plus" size={14} /> {tr('New Playbook')}
                            </button>
                          )}
                        </>
                      )}
                    </>
                  )
                }
              </Pages>
            )}
          </Menu>

          {agent.id !== 'default' && (
            <Menu
              label={tr('Agent: {name}', { name: agent.name })}
              up={docked}
              triggerClass="chip px-2"
              width="w-64"
              trigger={
                <>
                  <span className="max-w-20 truncate @xl:max-w-28">{tr(agent.name)}</span>
                  <Icon name="chevron" size={14} />
                </>
              }
            >
              {agentList}
            </Menu>
          )}

          <Menu
            label={tr('Model: {modelName}', { modelName })}
            up={docked}
            width="w-96"
            openSignal={props.modelSignal}
            triggerClass={model ? `chip px-2 brand-${brandOf(model.provider, model.modelId).id}` : 'chip px-2'}
            trigger={
              <>
                {model && (
                  <span className="grid shrink-0 place-items-center">
                    <BrandMark brand={brandOf(model.provider, model.modelId).mark} size={15} />
                  </span>
                )}
                <span className="max-w-[110px] truncate @max-sm:max-w-14 @xl:max-w-[170px]">{model ? cleanName(modelName) : modelName}</span>
                {model?.health && model.health.status !== 'ok' && <HealthDot health={model.health} />}
                {activeEffort && (
                  <span className="hidden shrink-0 rounded bg-raised px-1.5 py-0.5 text-[11px] text-muted sm:inline">{activeEffort}</span>
                )}
                <Icon name="chevron" size={14} />
              </>
            }
          >
            {(close) => (
              <ModelList
                models={models}
                selected={model?.id ?? ''}
                effortByModel={effortByModel}
                onEffort={props.onEffort}
                onHideModel={props.onHideModel}
                onPick={(id) => {
                  props.onModel(id);
                  close();
                }}
              />
            )}
          </Menu>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Menu
            label={tr('Permission: {name}', { name: tr(permission.name) })}
            up={docked}
            align="right"
            width="w-64"
            triggerClass="chip px-2"
            trigger={
              <>
                <Icon name="shield" size={14} />
                <span className="hidden @xl:inline">{tr(permission.short)}</span>
                <Icon name="chevron" size={14} />
              </>
            }
          >
            {(close) =>
              PERMISSIONS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="menu-item py-1"
                  aria-pressed={p.id === permission.id}
                  onClick={() => {
                    props.onPermission(p.id);
                    close();
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{tr(p.name)}</span>
                    <span className="block text-xs text-muted">{tr(p.about)}</span>
                  </span>
                  {p.id === permission.id && <Icon name="check" />}
                </button>
              ))
            }
          </Menu>
          {recording && (
            <button
              type="button"
              aria-label={tr('Stop voice input ({voiceLang})', { voiceLang })}
              title={tr('Listening ({voiceLang}) — click to stop', { voiceLang })}
              onClick={toggleVoice}
              className="icon-btn relative bg-bad/15 text-bad"
            >
              <Icon name="mic" size={16} />
              <span aria-hidden="true" className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-bad" />
            </button>
          )}
          {props.streaming ? (
            <div className="flex shrink-0 items-center gap-1">
              {text.trim() && (
                <button type="button" aria-label={tr('Queue or send message')} title={tr('Queue / Send')} onClick={() => void send()} className="grid size-[2.125rem] shrink-0 place-items-center rounded-[10px] bg-accent text-accent-ink">
                  <Icon name="send" size={14} />
                </button>
              )}
              <button type="button" aria-label={tr('Stop generating')} title={tr('Stop generating')} onClick={props.onStop} className="grid size-[2.125rem] shrink-0 place-items-center rounded-[10px] bg-raised text-ink">
                <Icon name="stop" size={14} />
              </button>
            </div>
          ) : (
            <button type="button" aria-label={tr('Send')} onClick={() => void send()} disabled={!text.trim() || props.sendBlocked} className="grid size-[2.125rem] shrink-0 place-items-center rounded-[10px] bg-accent text-accent-ink disabled:bg-raised disabled:text-muted">
              <Icon name="send" />
            </button>
          )}
        </div>
      </div>
    </div>
    </div>
    {agentMenu && props.onAgentModel && (
      <AgentContextMenu agent={agentMenu.agent} x={agentMenu.x} y={agentMenu.y} models={models} onModel={props.onAgentModel} onClose={() => setAgentMenu(null)} />
    )}
    </>
  );
}
