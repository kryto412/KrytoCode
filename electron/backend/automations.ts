// Automations: a project check or an AI task that runs by itself while the app is open.
// Checks run in the real folder. AI tasks go through the task runner, so each works on its own copy.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AutomationInput, AutomationSchedule, AutomationView, VerifyResult } from '../../src/types/ipc.js';
import { JsonStore } from './store.js';
import type { TaskRunner } from './tasks.js';
import { assertCheckCommand } from './verify.js';
import { git } from './worktrees.js';

type Automation = Omit<AutomationView, 'running'>;

export interface AutomationOptions {
  dataDir: string;
  tasks: Pick<TaskRunner, 'create' | 'list' | 'diff' | 'remove'>;
  /** Runs a command in the project folder until it ends or `signal` stops it. */
  check(workspaceDir: string, command: string, signal: AbortSignal): Promise<VerifyResult>;
  /** True while the AI or another check works in the folder: a check then would judge half-made edits. */
  busy(workspaceDir: string): boolean;
  onChange(list: AutomationView[]): void;
  now?(): number;
}

const HOUR = 3_600_000;
const MAX_AUTOMATIONS = 30;
const ACTIVE = new Set(['queued', 'running', 'waiting']);

/** The first planned time after `after`, in the PC's own time zone. */
export function nextRun(schedule: AutomationSchedule, after: number): number {
  if (schedule.every === 'hours') return after + schedule.hours * HOUR;
  const [hour, minute] = schedule.time.split(':').map(Number);
  const start = new Date(after);
  for (let days = 0; days <= 7; days++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days, hour, minute);
    const weekday = date.getDay();
    const fits = schedule.every === 'week' ? weekday === schedule.day : schedule.every === 'day' || (weekday > 0 && weekday < 6);
    if (fits && date.getTime() > after) return date.getTime();
  }
  throw new Error('Invalid schedule');
}

function assertSchedule(input: unknown): AutomationSchedule {
  const s = (input ?? {}) as { every?: unknown; hours?: unknown; time?: unknown; day?: unknown };
  if (s.every === 'hours') {
    if (!Number.isInteger(s.hours) || (s.hours as number) < 1 || (s.hours as number) > 24) throw new Error('Choose between 1 and 24 hours');
    return { every: 'hours', hours: s.hours as number };
  }
  if (s.every !== 'day' && s.every !== 'weekdays' && s.every !== 'week') throw new Error('Choose how often it runs');
  if (typeof s.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)) throw new Error('Choose a time');
  if (s.every !== 'week') return { every: s.every, time: s.time };
  if (!Number.isInteger(s.day) || (s.day as number) < 0 || (s.day as number) > 6) throw new Error('Choose a day');
  return { every: 'week', day: s.day as number, time: s.time };
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class Automations {
  private readonly store: JsonStore<{ automations: Automation[] }>;
  private readonly running = new Map<string, AbortController>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private ticking = false;
  private closed = false;

  constructor(private readonly options: AutomationOptions) {
    this.store = new JsonStore(path.join(options.dataDir, 'automations.json'), { automations: [] });
    if (!Array.isArray(this.store.data.automations)) this.store.data.automations = [];
  }

  private get items() {
    return this.store.data.automations;
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  private changed() {
    this.store.save();
    this.options.onChange(this.list());
  }

  private get(id: string): Automation {
    const found = this.items.find((a) => a.id === id);
    if (!found) throw new Error('No such automation');
    return found;
  }

  list(): AutomationView[] {
    return this.items.map((a) => ({ ...a, running: this.running.has(a.id) }));
  }

  /** Adds an automation, or changes the one with `input.id`. */
  async save(input: AutomationInput): Promise<AutomationView> {
    const schedule = assertSchedule(input.schedule);
    if (!existsSync(input.workspaceDir)) throw new Error('The project folder does not exist');
    let work: Pick<Automation, 'command' | 'prompt' | 'provider' | 'modelId'>;
    if (input.kind === 'check') {
      work = { command: assertCheckCommand(input.command ?? '') };
    } else {
      if (!input.prompt?.trim()) throw new Error('Describe the task first');
      if (!input.provider || !input.modelId) throw new Error('Choose a model first');
      // The copy an AI task works on is made from the last commit.
      await git(input.workspaceDir, ['rev-parse', '--verify', 'HEAD']).catch(() => {
        throw new Error('AI tasks need a project that uses git and has at least one commit');
      });
      work = { prompt: input.prompt.trim(), provider: input.provider, modelId: input.modelId };
    }
    const now = this.now();
    let item = input.id ? this.get(input.id) : undefined;
    if (item) {
      if (item.kind !== input.kind) throw new Error('Add a new automation for this');
      // A result of another command says nothing about this one.
      if (item.command !== work.command) item.last = undefined;
      Object.assign(item, work, { schedule, nextRun: nextRun(schedule, now), skipped: undefined });
    } else {
      if (this.items.length >= MAX_AUTOMATIONS) throw new Error(`There can be ${MAX_AUTOMATIONS} automations at most. Delete one first.`);
      item = { id: crypto.randomUUID(), kind: input.kind, workspaceDir: input.workspaceDir, on: true, createdAt: now, schedule, nextRun: nextRun(schedule, now), ...work };
      this.items.push(item);
    }
    this.changed();
    return { ...item, running: this.running.has(item.id) };
  }

  setOn(id: string, on: boolean) {
    const item = this.get(id);
    Object.assign(item, { on, skipped: undefined });
    if (on) item.nextRun = nextRun(item.schedule, this.now());
    else this.running.get(id)?.abort();
    this.changed();
  }

  /** Forgets the automation. Results of its AI tasks stay on the task board. */
  remove(id: string) {
    this.get(id);
    this.running.get(id)?.abort();
    this.store.data.automations = this.items.filter((a) => a.id !== id);
    this.changed();
  }

  /** Stops a running check. AI tasks are stopped on the task board. */
  stop(id: string) {
    this.running.get(id)?.abort();
  }

  runNow(id: string): Promise<void> {
    return this.run(this.get(id), true);
  }

  /** Runs what is due, one after another so a slow PC is not swamped. */
  async tick(): Promise<void> {
    if (this.ticking || this.closed) return;
    this.ticking = true;
    try {
      const now = this.now();
      for (const item of this.items) {
        // A clock that was wrong for a while must not put the next run years away.
        const latest = nextRun(item.schedule, now);
        if (item.nextRun > latest) item.nextRun = latest;
      }
      const due = this.items.filter((a) => a.on && a.nextRun <= now).sort((a, b) => a.nextRun - b.nextRun);
      for (const item of due) {
        if (this.closed) return;
        if (item.on && this.items.includes(item)) await this.run(item, false);
      }
    } finally {
      this.ticking = false;
    }
  }

  /** `firstMs` leaves the app time to start and find its models before missed runs begin. */
  start(everyMs = 30_000, firstMs = everyMs) {
    const tick = () => void this.tick().catch((error) => console.error('automations:', describe(error)));
    this.timers = [setTimeout(tick, firstMs), setInterval(tick, everyMs)];
  }

  /** Stops everything as the app closes. A check that was cut off runs again next time. */
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.timers.forEach(clearTimeout);
    for (const [id, controller] of this.running) {
      const item = this.items.find((a) => a.id === id);
      if (item) item.nextRun = this.now();
      controller.abort();
    }
    if (this.running.size) this.store.save();
  }

  private async run(item: Automation, byHand: boolean): Promise<void> {
    if (this.running.has(item.id)) return;
    if (item.kind === 'check') await this.runCheck(item, byHand);
    else await this.runTask(item, byHand);
  }

  /** Saved before the work starts, so a run that crashes the app does not repeat at every launch. */
  private planNext(item: Automation) {
    item.nextRun = nextRun(item.schedule, this.now());
    item.skipped = undefined;
  }

  private async runCheck(item: Automation, byHand: boolean) {
    if (this.options.busy(item.workspaceDir)) {
      if (byHand) throw new Error('KrytoCode is working in this project. Try again when it has finished.');
      return; // stays due
    }
    const controller = new AbortController();
    this.running.set(item.id, controller);
    this.planNext(item);
    this.changed();
    let result: Pick<VerifyResult, 'ok' | 'errors'>;
    try {
      result = await this.options.check(item.workspaceDir, item.command!, controller.signal);
    } catch (error) {
      result = { ok: false, errors: [describe(error)] };
    }
    this.running.delete(item.id);
    if (this.closed || !this.items.includes(item)) return;
    if (!controller.signal.aborted) {
      const wasFailing = item.last?.status === 'failed';
      item.last = {
        at: this.now(),
        status: result.ok ? 'passed' : 'failed',
        errors: result.errors,
        // Every hour the same bad news would only teach people to ignore it.
        tell: !result.ok && !byHand && !(wasFailing && item.schedule.every === 'hours'),
      };
    }
    this.changed();
  }

  private async runTask(item: Automation, byHand: boolean) {
    const { tasks } = this.options;
    const last = tasks.list().find((t) => t.id === item.last?.taskId);
    let replaces: string | undefined;
    if (last && last.status !== 'merged' && last.status !== 'pushed') {
      let reason = '';
      if (ACTIVE.has(last.status)) reason = 'The last run has not finished yet.';
      else {
        // When the changes cannot be read they count as work that must not be lost.
        const files = await tasks.diff(last.id).then((d) => d.files, () => (existsSync(last.worktreePath) ? 1 : 0));
        if (files) reason = 'Its last changes still wait for your review.';
        else replaces = last.id;
      }
      if (reason) {
        if (byHand) throw new Error(reason);
        this.planNext(item);
        item.skipped = { at: this.now(), reason };
        return this.changed();
      }
    }
    const others = new Set(this.items.filter((a) => a !== item).map((a) => a.last?.taskId));
    if (!byHand && tasks.list().some((t) => others.has(t.id) && ACTIVE.has(t.status))) return; // stays due
    this.planNext(item);
    this.changed();
    try {
      const task = await tasks.create({ workspaceDir: item.workspaceDir, prompt: item.prompt!, provider: item.provider!, modelId: item.modelId! });
      item.last = { at: this.now(), status: 'started', errors: [], tell: false, taskId: task.id };
      if (replaces) await tasks.remove(replaces).catch(() => {});
    } catch (error) {
      item.last = { at: this.now(), status: 'failed', errors: [describe(error)], tell: !byHand, taskId: item.last?.taskId };
    }
    this.changed();
  }
}
