import { useEffect, useRef, useState } from 'react';
import { isActive, useTasks } from '../../hooks/useTasks';
import { PROVIDER_NAMES } from '../../lib/platform';
import type { Model } from '../../types';
import type { TaskDiff, TaskStatus, TaskView } from '../../types/ipc';
import Icon from '../Icon';
import StateMark from '../StateMark';
import type { State } from '../../lib/status';
import Markdown from '../Markdown';
import Modal from '../Modal';
import { msg, tr, trn } from '../../lib/i18n';

interface Props {
  /** The open project; new tasks branch from its checked-out commit. */
  workspaceDir: string | null;
  /** The model new tasks use: the one picked in the composer. */
  model: Model | undefined;
  /** Extra instructions for new tasks, such as the current agent's description. */
  agentAbout?: string;
  /** The task to show first. */
  initialId?: string | null;
  onClose: () => void;
}

const COLUMNS: { title: string; statuses: TaskStatus[]; empty: string }[] = [
  { title: msg('Queued'), statuses: ['queued'], empty: msg('Tasks wait here while every slot is busy.') },
  { title: msg('Running'), statuses: ['running', 'waiting'], empty: msg('Nothing running.') },
  { title: msg('Review'), statuses: ['review', 'failed', 'stopped'], empty: msg('Finished tasks land here for you to check.') },
  { title: msg('Done'), statuses: ['merged', 'pushed'], empty: msg('Merged and pushed tasks.') },
];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: msg('Queued'),
  running: msg('Running'),
  waiting: msg('Needs you'),
  review: msg('Ready for review'),
  failed: msg('Failed'),
  stopped: msg('Stopped'),
  merged: msg('Merged'),
  pushed: msg('Pushed'),
};

const STATUS_MARK: Record<TaskStatus, State> = {
  queued: 'quiet',
  running: 'working',
  waiting: 'turn',
  review: 'turn',
  failed: 'bad',
  stopped: 'quiet',
  merged: 'kept',
  pushed: 'kept',
};

const STATUS_TONE: Record<TaskStatus, string> = {
  queued: 'text-muted',
  running: 'text-ink',
  waiting: 'text-turn',
  review: 'text-turn',
  failed: 'text-bad',
  stopped: 'text-muted',
  merged: 'text-good',
  pushed: 'text-good',
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Tool lines from the agent loop read better as a list than as raw tags. */
const readableLog = (log: string) => log.replace(/<tool>([\s\S]*?)<\/tool>/g, (_m, summary: string) => `\n- \`${summary.trim().replace(/`/g, "'")}\`\n`);

const lastLine = (log: string) =>
  readableLog(log)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1)
    ?.replace(/^[-*]\s+/, '')
    .replace(/`/g, '')
    .slice(0, 140) ?? '';

function elapsed(task: TaskView, now: number) {
  if (!task.startedAt) return '';
  const seconds = Math.max(0, Math.round(((isActive(task) ? now : (task.finishedAt ?? now)) - task.startedAt) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

const projectName = (dir: string) => dir.split(/[\\/]/).filter(Boolean).at(-1) ?? dir;

/** Parallel background agents: start tasks, watch them run, review and ship each one. */
export default function TaskBoard({ workspaceDir, model, agentAbout, initialId = null, onClose }: Props) {
  const tasks = useTasks();
  const api = window.krytocode?.tasks;
  const [prompt, setPrompt] = useState('');
  const [autoApprove, setAutoApprove] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(initialId);
  const [now, setNow] = useState(Date.now());
  const anyRunning = tasks.some(isActive);

  useEffect(() => {
    if (!anyRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [anyRunning]);

  const open = tasks.find((t) => t.id === openId);

  const start = async () => {
    if (!api || !workspaceDir || !model || !prompt.trim()) return;
    setStarting(true);
    setError('');
    try {
      const task = await api.create({ workspaceDir, prompt, provider: model.provider, modelId: model.modelId, system: agentAbout, autoApprove });
      setPrompt('');
      setOpenId(task.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setStarting(false);
    }
  };

  const blocker = !api
    ? tr('Background tasks run in the desktop app.')
    : !workspaceDir
      ? tr('Open a project folder first.')
      : !model
        ? tr('Choose a model in the message box first.')
        : '';

  return (
    <Modal title={tr('Background tasks')} onClose={onClose} width="max-w-6xl">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:flex-row">
        <section className="flex min-w-0 flex-1 flex-col gap-4">
          <form
            className="rounded-2xl border border-line bg-raised/60 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void start();
            }}
          >
            <textarea
              data-autofocus
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void start();
                }
              }}
              rows={3}
              placeholder={tr('Describe a task. Each one gets its own branch and worktree, so several can run at once.')}
              aria-label={tr('New task')}
              className="field resize-y text-sm"
              disabled={Boolean(blocker)}
            />
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span className="truncate" title={workspaceDir ?? undefined}>
                {workspaceDir ? projectName(workspaceDir) : tr('No project')} · {model ? model.name : tr('No model')}
              </span>
              <label className="flex items-center gap-1.5" title={tr('Edits always apply inside the task\'s own worktree. Commands ask first unless this is on.')}>
                <input type="checkbox" checked={autoApprove} onChange={(e) => setAutoApprove(e.target.checked)} className="accent-[var(--accent)]" />
                {tr('Run commands without asking')}
              </label>
              <button
                type="submit"
                disabled={Boolean(blocker) || starting || !prompt.trim()}
                className="ml-auto rounded-md bg-accent px-4 py-1.5 text-xs font-medium text-accent-ink transition-opacity duration-150 hover:opacity-90 disabled:opacity-40"
                title={tr('Start (Ctrl+Enter)')}
              >
                {starting ? tr('Starting…') : tr('Start task')}
              </button>
            </div>
            {(blocker || error) && <p className={`mt-2 text-xs ${error ? 'text-bad' : 'text-muted'}`}>{error || blocker}</p>}
          </form>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {COLUMNS.map((column) => {
              const items = tasks.filter((t) => column.statuses.includes(t.status));
              return (
                <section key={column.title} aria-label={tr(column.title)} className="flex min-w-0 flex-col gap-2">
                  <h3 className="px-1 text-xs font-medium text-muted">
                    {tr(column.title)} <span className="opacity-70">{items.length || ''}</span>
                  </h3>
                  {items.length ? (
                    items.map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => setOpenId(task.id === openId ? null : task.id)}
                        aria-pressed={task.id === openId}
                        className={`flex min-w-0 flex-col gap-1 rounded-xl border p-2.5 text-left transition-colors duration-150 hover:bg-raised ${
                          task.id === openId ? 'border-line-strong bg-raised' : 'border-line bg-surface/60'
                        }`}
                      >
                        <span className="line-clamp-2 text-sm font-medium text-ink">{task.title}</span>
                        <span className="flex items-center gap-1.5 text-[11px]">
                          <StateMark state={STATUS_MARK[task.status]} />
                          <span className={STATUS_TONE[task.status]}>{tr(STATUS_LABEL[task.status])}</span>
                          <span className="ml-auto text-muted">{elapsed(task, now)}</span>
                        </span>
                        <span className="truncate text-[11px] text-muted">
                          {task.status === 'waiting' ? task.approval?.title : task.error || lastLine(task.log) || task.modelId}
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="rounded-xl border border-dashed border-line px-2.5 py-3 text-[11px] text-muted">{tr(column.empty)}</p>
                  )}
                </section>
              );
            })}
          </div>
        </section>

        {open && <TaskDetail key={open.id} task={open} now={now} onClosed={() => setOpenId(null)} />}
      </div>
    </Modal>
  );
}

function TaskDetail({ task, now, onClosed }: { task: TaskView; now: number; onClosed: () => void }) {
  const api = window.krytocode!.tasks;
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean; url?: string } | null>(null);
  const [diff, setDiff] = useState<TaskDiff | null>(null);
  const [showPatch, setShowPatch] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const active = isActive(task);

  useEffect(() => {
    const el = logRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [task.log]);

  // Refresh the change summary whenever a run ends.
  useEffect(() => {
    if (active) return;
    let live = true;
    api.diff(task.id).then((d) => live && setDiff(d), () => live && setDiff(null));
    return () => {
      live = false;
    };
  }, [task.id, active, task.finishedAt, task.status]);

  const act = async (label: string, run: () => Promise<{ text: string; url?: string } | void>) => {
    setBusy(label);
    setNote(null);
    try {
      const result = await run();
      if (result) setNote(result);
    } catch (e) {
      setNote({ text: message(e), bad: true });
    } finally {
      setBusy(null);
    }
  };

  const target = task.baseBranch ?? 'main';
  const shipped = task.status === 'merged';

  return (
    <aside aria-label={tr('Task: {title}', { title: task.title })} className="flex min-h-[420px] w-full shrink-0 flex-col gap-3 rounded-2xl border border-line bg-raised/60 p-3 md:w-[44%]">
      <header className="flex items-start gap-3">
        <span className="pt-1"><StateMark state={STATUS_MARK[task.status]} /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium text-ink">{task.title}</h3>
          <p className="mt-0.5 truncate text-[11px] text-muted" title={task.worktreePath}>
            <span className={STATUS_TONE[task.status]}>{tr(STATUS_LABEL[task.status])}</span> · {task.branch} · {PROVIDER_NAMES[task.provider] ?? task.provider} {task.modelId}
            {task.startedAt ? ` · ${elapsed(task, now)}` : ''}
          </p>
        </div>
        <button type="button" className="icon-btn" aria-label={tr('Close task')} onClick={onClosed}>
          <Icon name="close" size={16} />
        </button>
      </header>

      {task.approval && (
        <section role="alertdialog" aria-label={task.approval.title} className="rounded-xl border border-line-strong bg-surface p-2.5">
          <p className="text-xs font-medium text-ink">{task.approval.title}</p>
          <pre className="mt-1.5 max-h-32 overflow-auto rounded-lg bg-sidebar p-2 font-mono text-[11px] whitespace-pre-wrap text-ink">{task.approval.detail}</pre>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="chip text-xs" onClick={() => void api.respond(task.id, task.approval!.id, false)}>
              {tr('Deny')}
            </button>
            <button
              type="button"
              className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-accent-ink hover:opacity-90"
              onClick={() => void api.respond(task.id, task.approval!.id, true)}
            >
              {tr('Allow')}
            </button>
          </div>
        </section>
      )}

      <div ref={logRef} className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-surface/70 p-3 text-sm" style={{ maxHeight: '42vh' }}>
        <p className="mb-2 text-xs whitespace-pre-wrap text-muted">{task.prompt}</p>
        {task.log ? <Markdown text={readableLog(task.log)} /> : <p className="text-xs text-muted">{task.status === 'queued' ? tr('Waiting for a free slot…') : tr('Starting…')}</p>}
        {task.error && <p className="mt-2 text-xs text-bad">{task.error}</p>}
      </div>

      {!active && diff && (
        <section className="text-xs">
          <button type="button" className="chip -ml-2 text-xs" onClick={() => setShowPatch((s) => !s)} aria-expanded={showPatch} disabled={!diff.files}>
            <Icon name="file" size={14} />
            {diff.files ? trn(diff.files, '{n} file changed', '{n} files changed') : tr('No changes yet')}
            {diff.files ? <Icon name="chevronRight" size={12} /> : null}
          </button>
          {showPatch && (
            <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-sidebar p-2 font-mono text-[11px] leading-relaxed">
              {diff.patch.split('\n').map((line, i) => (
                <span
                  key={i}
                  className={`block ${line.startsWith('+') && !line.startsWith('+++') ? 'text-good' : line.startsWith('-') && !line.startsWith('---') ? 'text-bad' : 'text-muted'}`}
                >
                  {line || ' '}
                </span>
              ))}
            </pre>
          )}
        </section>
      )}

      {!active && !shipped && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!followUp.trim()) return;
            void act('follow', async () => {
              await api.followUp(task.id, followUp);
              setFollowUp('');
            });
          }}
        >
          <input value={followUp} onChange={(e) => setFollowUp(e.target.value)} placeholder={tr('Ask for changes or say continue')} aria-label={tr('Follow-up')} className="field text-xs" />
          <button type="submit" className="btn shrink-0 text-xs" disabled={!followUp.trim() || busy !== null}>
            {tr('Send')}
          </button>
        </form>
      )}

      <footer className="flex flex-wrap items-center gap-2">
        {active ? (
          <button type="button" className="btn text-xs" onClick={() => void act('stop', async () => api.stop(task.id))}>
            <Icon name="stop" size={14} /> {tr('Stop')}
          </button>
        ) : (
          <>
            {!shipped && (
              <>
                <button
                  type="button"
                  className="btn text-xs"
                  disabled={busy !== null || !diff?.files}
                  onClick={() => void act('commit', async () => ({ text: (await api.commit(task.id)).message }))}
                >
                  <Icon name="check" size={14} /> {tr('Commit')}
                </button>
                <button
                  type="button"
                  className="btn text-xs"
                  disabled={busy !== null || !diff?.files}
                  title={tr('Commit, then merge {branch} into {target}', { branch: task.branch, target })}
                  onClick={() => void act('merge', async () => ({ text: (await api.merge(task.id)).message || tr('Merged into {target}', { target }) }))}
                >
                  <Icon name="branch" size={14} /> {tr('Merge into {target}', { target })}
                </button>
                <button
                  type="button"
                  className="btn text-xs"
                  disabled={busy !== null || !diff?.files}
                  title={tr('Commit, push the branch to origin and open a pull request')}
                  onClick={() =>
                    void act('push', async () => {
                      const result = await api.push(task.id);
                      if (result.url) window.open(result.url, '_blank');
                      return { text: result.url ? `${result.message}. ${tr('Opening the pull request page.')}` : result.message, url: result.url ?? undefined };
                    })
                  }
                >
                  <Icon name="globe" size={14} /> {tr('Push & open PR')}
                </button>
              </>
            )}
            {task.prUrl && (
              <a href={task.prUrl} target="_blank" rel="noreferrer" className="chip text-xs">
                {tr('Pull request page')}
              </a>
            )}
          </>
        )}
        {confirmRemove ? (
          <span className="ml-auto flex items-center gap-1 text-[11px] text-muted">
            {shipped ? tr('Delete the separate copy?') : tr('Delete the separate copy and its uncommitted changes?')}
            <button type="button" className="chip text-xs" onClick={() => setConfirmRemove(false)}>
              {tr('Keep')}
            </button>
            <button
              type="button"
              className="chip text-xs text-bad"
              onClick={() =>
                void act('remove', async () => {
                  await api.remove(task.id);
                  onClosed();
                })
              }
            >
              {tr('Delete')}
            </button>
          </span>
        ) : (
          <button type="button" className="icon-btn ml-auto" aria-label={tr('Remove task')} title={tr('Remove task and worktree')} onClick={() => setConfirmRemove(true)}>
            <Icon name="trash" size={15} />
          </button>
        )}
      </footer>
      {busy && <p className="text-[11px] text-muted">{tr('Working…')}</p>}
      {note && <p className={`text-[11px] ${note.bad ? 'text-bad' : 'text-muted'}`}>{note.text}</p>}
    </aside>
  );
}
