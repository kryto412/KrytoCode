// Background agents: each task gets its own git worktree and runs the agent loop there,
// several at once, while the user keeps chatting. The task board in the app shows them.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ChatRequest, NewTask, TaskDiff, TaskStatus, TaskView } from '../../src/types/ipc.js';
import type { ToolContext } from './agent.js';
import { atomicWriteFileSync } from './store.js';
import { createWorktree, git, listWorktrees, mergeWorktree, removeWorktree, slugOf } from './worktrees.js';

export type AgentRunner = (request: ChatRequest, ctx: ToolContext, onDelta: (text: string) => void) => Promise<void>;

interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

interface TaskRecord extends TaskView {
  /** Commit the worktree started from; diffs are taken against it. */
  baseSha: string;
  system: string;
  history: Turn[];
}

export interface TaskRunnerOptions {
  dataDir: string;
  run: AgentRunner;
  /** Called with the latest view of a task, at most every `throttleMs` while it streams. */
  onUpdate(task: TaskView): void;
  onRemoved(id: string): void;
  /** After each run, e.g. to refresh usage rings. */
  onRunEnd?(): void;
  /** Commands the user chose to always allow in this project skip the approval. */
  commandAllowed?(workspaceDir: string, command: string): boolean;
  maxParallel?: number;
  throttleMs?: number;
}

const MAX_LOG = 120_000;
const MAX_PATCH = 400_000;
const ACTIVE = new Set<TaskStatus>(['queued', 'running', 'waiting']);

const TASK_PROMPT = (task: TaskRecord) =>
  [
    'You are a KrytoCode background agent. You work alone, in parallel with other agents, while the user does something else.',
    `Your workspace is a git worktree of the project on its own branch (${task.branch}). Nobody else edits these files.`,
    'Finish the task end to end without asking questions: make the changes, run a quick check if one exists, and fix what it finds.',
    'The worktree is a fresh checkout, so dependencies such as node_modules may need installing before a build or test runs.',
    'Do not commit, push or switch branches; the user reviews your changes and merges them from the task board.',
    'End with a short summary of what you changed and anything left to do.',
  ].join('\n');

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class TaskRunner {
  private readonly file: string;
  private readonly tasks = new Map<string, TaskRecord>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly approvals = new Map<string, (ok: boolean) => void>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  readonly maxParallel: number;

  constructor(private readonly options: TaskRunnerOptions) {
    this.file = path.join(options.dataDir, 'tasks.json');
    this.maxParallel = options.maxParallel ?? 3;
    this.load();
  }

  private load() {
    if (!existsSync(this.file)) return;
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8')) as { tasks?: TaskRecord[] };
      for (const task of saved.tasks ?? []) {
        // A run cannot survive a restart; the user can follow up to carry on.
        if (ACTIVE.has(task.status)) Object.assign(task, { status: 'stopped', error: 'KrytoCode closed before this finished. Send a follow-up to continue.', approval: undefined });
        this.tasks.set(task.id, task);
      }
    } catch {
      // A damaged file only loses the board, never the worktrees on disk.
    }
  }

  private saveNow() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    atomicWriteFileSync(this.file, JSON.stringify({ tasks: [...this.tasks.values()] }));
  }

  private saveSoon() {
    this.saveTimer ??= setTimeout(() => this.saveNow(), 2000);
  }

  private view(task: TaskRecord): TaskView {
    const { baseSha: _sha, system: _system, history: _history, ...view } = task;
    return { ...view, approval: view.approval && { ...view.approval } };
  }

  /** Sends now (status changes) or within `throttleMs` (streamed text). */
  private emit(task: TaskRecord, now = true) {
    const send = () => {
      this.timers.delete(task.id);
      if (this.tasks.has(task.id)) this.options.onUpdate(this.view(task));
    };
    if (now) {
      clearTimeout(this.timers.get(task.id));
      send();
      this.saveNow();
    } else if (!this.timers.has(task.id)) {
      this.timers.set(task.id, setTimeout(send, this.options.throttleMs ?? 250));
      this.saveSoon();
    }
  }

  private get(id: string): TaskRecord {
    const task = this.tasks.get(String(id));
    if (!task) throw new Error('No such task');
    return task;
  }

  list(): TaskView[] {
    return [...this.tasks.values()].sort((a, b) => b.createdAt - a.createdAt).map((t) => this.view(t));
  }

  async create(input: NewTask): Promise<TaskView> {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error('Describe the task first');
    let main;
    try {
      [main] = await listWorktrees(input.workspaceDir);
    } catch {
      throw new Error('Background tasks need the project folder to be a git repository');
    }
    const title = (input.title?.trim() || prompt.split(/\r?\n/)[0]).slice(0, 80);
    const id = `task-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const base = (await git(main.path, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    const worktree = await createWorktree(main.path, `${slugOf(title).slice(0, 28) || 'task'}-${id.slice(-6)}`);
    const baseSha = (await git(worktree.path, ['rev-parse', 'HEAD'])).trim();
    const task: TaskRecord = {
      id,
      title,
      prompt,
      status: 'queued',
      provider: input.provider,
      modelId: input.modelId,
      // Kept as the app names it, so per-project settings such as allowed commands match.
      workspaceDir: input.workspaceDir,
      worktreePath: worktree.path,
      branch: worktree.branch ?? '',
      baseBranch: base === 'HEAD' ? null : base,
      autoApprove: input.autoApprove === true,
      log: '',
      createdAt: Date.now(),
      baseSha,
      system: input.system?.trim() ?? '',
      history: [{ role: 'user', content: prompt }],
    };
    this.tasks.set(id, task);
    this.emit(task);
    this.schedule();
    return this.view(task);
  }

  /** Starts queued tasks, oldest first, while there is a free slot. */
  private schedule() {
    const busy = () => [...this.tasks.values()].filter((t) => t.status === 'running' || t.status === 'waiting').length;
    const queued = [...this.tasks.values()].filter((t) => t.status === 'queued').sort((a, b) => a.createdAt - b.createdAt);
    for (const task of queued) {
      if (busy() >= this.maxParallel) return;
      void this.execute(task);
    }
  }

  private async execute(task: TaskRecord) {
    const controller = new AbortController();
    this.controllers.set(task.id, controller);
    Object.assign(task, { status: 'running', error: undefined, startedAt: Date.now(), finishedAt: undefined });
    this.emit(task);
    let reply = '';
    const append = (text: string) => {
      reply += text;
      task.log = (task.log + text).slice(-MAX_LOG);
      this.emit(task, false);
    };
    try {
      await this.options.run(
        {
          provider: task.provider,
          modelId: task.modelId,
          system: `${TASK_PROMPT(task)}${task.system ? `\n\n${task.system}` : ''}`,
          messages: task.history.slice(-40),
        },
        {
          workspaceDir: task.worktreePath,
          permission: 'edit',
          signal: controller.signal,
          beforeWrite: () => {},
          commandAllowed: (command) => this.options.commandAllowed?.(task.workspaceDir, command) ?? false,
          approve: (request) => {
            if (task.autoApprove) return Promise.resolve(true);
            if (controller.signal.aborted) return Promise.resolve(false);
            return new Promise<boolean>((resolve) => {
              const id = crypto.randomUUID();
              const settle = (ok: boolean) => {
                if (!this.approvals.delete(id)) return;
                controller.signal.removeEventListener('abort', onAbort);
                if (task.approval?.id === id) Object.assign(task, { approval: undefined, status: 'running' });
                this.emit(task);
                resolve(ok);
              };
              const onAbort = () => settle(false);
              this.approvals.set(id, settle);
              controller.signal.addEventListener('abort', onAbort, { once: true });
              Object.assign(task, { status: 'waiting', approval: { id, ...request } });
              this.emit(task);
            });
          },
          // No one is watching to answer questions; the agent is told to decide for itself.
          ask: async () => null,
        },
        append,
      );
      task.status = controller.signal.aborted ? 'stopped' : 'review';
    } catch (error) {
      if (controller.signal.aborted) task.status = 'stopped';
      else Object.assign(task, { status: 'failed', error: describe(error) });
    } finally {
      this.controllers.delete(task.id);
      if (reply.trim()) task.history.push({ role: 'assistant', content: reply.slice(-60_000) });
      Object.assign(task, { approval: undefined, finishedAt: Date.now() });
      if (this.tasks.has(task.id)) this.emit(task);
      this.options.onRunEnd?.();
      this.schedule();
    }
  }

  stop(id: string) {
    const task = this.get(id);
    if (task.status === 'queued') {
      task.status = 'stopped';
      this.emit(task);
    }
    this.controllers.get(task.id)?.abort();
  }

  followUp(id: string, text: string) {
    const task = this.get(id);
    if (ACTIVE.has(task.status)) throw new Error('The task is still running');
    if (task.status === 'merged') throw new Error('This task is already merged; start a new one');
    const message = text.trim();
    if (!message) throw new Error('Write what the agent should do next');
    // Two user turns in a row confuse some providers, so a run with no reply gets a stand-in.
    if (task.history.at(-1)?.role === 'user') task.history.push({ role: 'assistant', content: '(stopped before replying)' });
    task.history.push({ role: 'user', content: message });
    task.log = `${task.log}\n\n---\n\n**You:** ${message}\n\n`.slice(-MAX_LOG);
    Object.assign(task, { status: 'queued', error: undefined, prUrl: task.status === 'pushed' ? task.prUrl : undefined });
    this.emit(task);
    this.schedule();
  }

  respond(id: string, approvalId: string, approved: boolean) {
    const task = this.get(id);
    if (task.approval?.id !== approvalId) return;
    this.approvals.get(approvalId)?.(approved);
  }

  private idle(id: string): TaskRecord {
    const task = this.get(id);
    if (ACTIVE.has(task.status)) throw new Error('Stop the task first');
    return task;
  }

  async diff(id: string): Promise<TaskDiff> {
    const task = this.get(id);
    const cwd = task.worktreePath;
    // Intent-to-add makes new files show up in the diff without staging their content.
    await git(cwd, ['add', '-A', '--intent-to-add']).catch(() => {});
    const stat = (await git(cwd, ['-c', 'core.quotepath=off', 'diff', '--stat', task.baseSha])).trim();
    const patch = await git(cwd, ['-c', 'core.quotepath=off', 'diff', task.baseSha]);
    const files = (await git(cwd, ['diff', '--name-only', task.baseSha])).split(/\r?\n/).filter(Boolean).length;
    return { stat, patch: patch.length > MAX_PATCH ? `${patch.slice(0, MAX_PATCH)}\n… diff cut at ${MAX_PATCH / 1000} KB` : patch, files };
  }

  /** Commits everything in the worktree with the task's title, using the user's git identity when set. */
  async commit(id: string): Promise<{ committed: boolean; message: string }> {
    const task = this.idle(id);
    const cwd = task.worktreePath;
    if (!(await git(cwd, ['status', '--porcelain'])).trim()) return { committed: false, message: 'Nothing new to commit' };
    await git(cwd, ['add', '-A']);
    const named = await git(cwd, ['config', 'user.email']).then((v) => Boolean(v.trim()), () => false);
    const identity = named ? [] : ['-c', 'user.name=KrytoCode', '-c', 'user.email=agent@krytocode.local'];
    await git(cwd, [...identity, 'commit', '-m', task.title, '-m', `Background task run by KrytoCode (${task.provider}/${task.modelId}).`]);
    const sha = (await git(cwd, ['rev-parse', '--short', 'HEAD'])).trim();
    return { committed: true, message: `Committed ${sha} on ${task.branch}` };
  }

  async merge(id: string): Promise<{ merged: boolean; message: string }> {
    const task = this.idle(id);
    await this.commit(id);
    const result = await mergeWorktree(task.workspaceDir, task.worktreePath);
    task.status = 'merged';
    this.emit(task);
    return result;
  }

  async push(id: string): Promise<{ url: string | null; message: string }> {
    const task = this.idle(id);
    await this.commit(id);
    await git(task.worktreePath, ['push', '-u', 'origin', task.branch]);
    const remote = (await git(task.worktreePath, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
    const url = compareUrl(remote, task.baseBranch, task.branch);
    Object.assign(task, { status: 'pushed', prUrl: url ?? undefined });
    this.emit(task);
    return { url, message: url ? `Pushed ${task.branch}` : `Pushed ${task.branch} to ${remote || 'origin'}` };
  }

  async remove(id: string) {
    const task = this.get(id);
    this.controllers.get(task.id)?.abort();
    if (existsSync(task.worktreePath)) await removeWorktree(task.workspaceDir, task.worktreePath);
    this.tasks.delete(task.id);
    clearTimeout(this.timers.get(task.id));
    this.timers.delete(task.id);
    this.saveNow();
    this.options.onRemoved(task.id);
  }

  /** Stops every run, e.g. when the app quits. */
  dispose() {
    for (const controller of this.controllers.values()) controller.abort();
    if (this.saveTimer) this.saveNow();
  }
}

/** The GitHub page that opens a pull request from `branch` into `base`; null for other hosts. */
export function compareUrl(remote: string, base: string | null, branch: string): string | null {
  const match = remote.trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  if (!match) return null;
  const [, owner, repo] = match;
  const enc = (ref: string) => ref.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${owner}/${repo}/compare/${base ? `${enc(base)}...` : ''}${enc(branch)}?expand=1`;
}
