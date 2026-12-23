import { Switch as GlassSwitch } from 'glisse';
import { useEffect, useState } from 'react';
import { useTasks } from '../../hooks/useTasks';
import { cleanName } from '../../lib/brand';
import { errorMessage, PROVIDER_NAMES } from '../../lib/platform';
import { onThisComputer } from '../../lib/roles';
import { DAYS, scheduleText, whenText } from '../../lib/schedule';
import { folderName } from '../../lib/workspace';
import type { Model } from '../../types';
import type { AutomationInput, AutomationSchedule, AutomationView, TaskView } from '../../types/ipc';
import Icon from '../Icon';
import { Star } from '../Tile';
import Modal from '../Modal';
import Select from '../Select';
import { STATUS_LABEL } from '../tasks/TaskBoard';
import { msg, tr } from '../../lib/i18n';
import type { StarState } from '../../lib/tiles';

interface Props {
  list: AutomationView[];
  /** New automations work in the open project. */
  workspaceDir: string | null;
  models: Model[];
  /** The model picked in the message box; a new AI task keeps it. */
  model: Model | undefined;
  onFix: (automation: AutomationView) => void;
  onOpenTask: (taskId: string) => void;
  onClose: () => void;
}

const PRIMARY = 'btn border-transparent bg-accent font-semibold text-accent-ink hover:not-disabled:bg-accent hover:not-disabled:opacity-90';
const YOUR_TURN = 'btn border-transparent bg-turn font-semibold text-turn-ink hover:not-disabled:bg-turn hover:not-disabled:opacity-90';

/** Checks and AI tasks that run by themselves while the app is open. */
export default function Automations({ list, workspaceDir, models, model, onFix, onOpenTask, onClose }: Props) {
  const tasks = useTasks();
  /** An automation being changed, 'new' for the empty form, or null for the list alone. */
  const [editing, setEditing] = useState<AutomationView | 'new' | null>(null);
  const form = editing ?? (list.length ? null : 'new');

  return (
    <Modal title={tr('Automations')} onClose={onClose} width="max-w-2xl">
      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-5">
        <p className="max-w-[62ch] text-mid">
          {tr('Work that runs by itself while KrytoCode is open. If a run was missed, it happens once when you come back.')}
        </p>
        {list.length > 0 && (
          <ul className="border-b border-line">
            {list.map((a) => (
              <Row key={a.id} automation={a} task={tasks.find((t) => t.id === a.last?.taskId)} onEdit={() => setEditing(a)} onFix={() => onFix(a)} onOpenTask={onOpenTask} />
            ))}
          </ul>
        )}
        {form ? (
          <Form
            key={form === 'new' ? 'new' : form.id}
            automation={form === 'new' ? undefined : form}
            workspaceDir={form === 'new' ? workspaceDir : form.workspaceDir}
            models={models}
            model={model}
            onDone={() => setEditing(null)}
            onCancel={list.length ? () => setEditing(null) : undefined}
          />
        ) : (
          <button type="button" className="btn justify-self-start" onClick={() => setEditing('new')}>
            <Icon name="plus" size={16} /> {tr('New automation')}
          </button>
        )}
      </div>
    </Modal>
  );
}

const titleOf = (a: AutomationView) => (a.kind === 'check' ? tr('Project check') : a.prompt!.split(/\r?\n/)[0]);

function lastText(a: AutomationView, task: TaskView | undefined): { text: string; tone: string } | null {
  if (!a.last) return null;
  const when = whenText(a.last.at);
  if (a.last.status === 'passed') return { text: tr('Passed {when}', { when }), tone: 'text-good' };
  if (a.last.status === 'failed') return { text: a.kind === 'check' ? tr('Failed {when}', { when }) : tr('Could not start {when}', { when }), tone: 'text-bad' };
  if (!task) return { text: tr('Last run {when}', { when }), tone: 'text-muted' };
  return { text: tr('{status}, started {when}', { status: tr(STATUS_LABEL[task.status]), when }), tone: task.status === 'failed' ? 'text-bad' : 'text-mid' };
}

/** A failed check waits for the user; a finished AI task does too, until it is merged. */
function starOf(a: AutomationView, task: TaskView | undefined): { state: StarState; seed: number } {
  if (a.running || task?.status === 'running' || task?.status === 'queued') return { state: 'working', seed: 0 };
  if (task?.status === 'waiting' || task?.status === 'review' || (a.kind === 'check' && a.last?.status === 'failed')) return { state: 'turn', seed: 0 };
  if (a.last?.status === 'failed' || task?.status === 'failed') return { state: 'bad', seed: 0 };
  return { state: a.last?.status === 'passed' || task?.status === 'merged' || task?.status === 'pushed' ? 'kept' : 'quiet', seed: 0 };
}

function Row({ automation: a, task, onEdit, onFix, onOpenTask }: { automation: AutomationView; task: TaskView | undefined; onEdit: () => void; onFix: () => void; onOpenTask: (id: string) => void }) {
  const api = window.krytocode!.automations;
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const act = (run: () => Promise<unknown>) => {
    setError('');
    run().catch((e) => setError(errorMessage(e)));
  };
  const title = titleOf(a);
  const last = lastText(a, task);
  const next = !a.on ? tr('Off') : a.nextRun <= Date.now() ? tr('Due now, waiting for its turn') : tr('Next run {when}', { when: whenText(a.nextRun) });

  return (
    <li aria-label={title} className="grid gap-2 border-t border-line py-4">
      <div className="flex items-start gap-4">
        <Star {...starOf(a, task)} size={34} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold" title={a.kind === 'task' ? a.prompt : a.command}>{title}</h3>
          <p className="text-sm text-muted">
            <span title={a.workspaceDir}>{folderName(a.workspaceDir)}</span>. {scheduleText(a.schedule)}. {next}.
          </p>
          {a.running ? (
            <p role="status" className="mt-1 flex items-center gap-2 text-sm">{tr('Running now')}</p>
          ) : (
            last && <p className={`mt-1 text-sm ${last.tone}`}>{last.text}</p>
          )}
          {a.skipped && <p className="mt-1 text-sm text-mid">{tr('Did not run {when}.', { when: whenText(a.skipped.at) })} {a.skipped.reason}</p>}
        </div>
        <GlassSwitch aria-label={tr('{title}: on', { title })} checked={a.on} onCheckedChange={(on) => act(() => api.setOn(a.id, on))} />
      </div>
      {a.last?.status === 'failed' && !a.running && (
        <pre className="max-h-40 overflow-auto rounded-lg bg-canvas p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">{a.last.errors.join('\n') || tr('The command gave no reason.')}</pre>
      )}
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {asking ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{tr('Delete this automation?')}</span>
          <button type="button" className="btn text-bad" onClick={() => act(() => api.remove(a.id))}>{tr('Yes, delete')}</button>
          <button type="button" className="btn" onClick={() => setAsking(false)}>{tr('Keep it')}</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {a.kind === 'check' && a.last?.status === 'failed' && !a.running && (
            <button type="button" className={YOUR_TURN} onClick={onFix}>{tr('Ask for a fix')}</button>
          )}
          {task && <button type="button" className="btn" onClick={() => onOpenTask(task.id)}>{tr('See result')}</button>}
          {a.running ? (
            <button type="button" className="btn" onClick={() => act(() => api.stop(a.id))}>{tr('Stop')}</button>
          ) : (
            <button type="button" className="btn" onClick={() => act(() => api.runNow(a.id))}>{tr('Run now')}</button>
          )}
          <button type="button" className="btn" onClick={onEdit}>{tr('Edit')}</button>
          <button type="button" className="btn" onClick={() => setAsking(true)}>{tr('Delete')}</button>
        </div>
      )}
    </li>
  );
}

const OFTEN = [
  { value: 'h1', label: msg('Every hour') },
  { value: 'h4', label: msg('Every 4 hours') },
  { value: 'day', label: msg('Every day') },
  { value: 'weekdays', label: msg('Weekdays') },
  { value: 'week', label: msg('Every week') },
];

const toSchedule = (often: string, time: string, day: string): AutomationSchedule =>
  often.startsWith('h') ? { every: 'hours', hours: Number(often.slice(1)) } : often === 'week' ? { every: 'week', day: Number(day), time } : { every: often as 'day' | 'weekdays', time };

function Form({ automation, workspaceDir, models, model, onDone, onCancel }: { automation?: AutomationView; workspaceDir: string | null; models: Model[]; model: Model | undefined; onDone: () => void; onCancel?: () => void }) {
  const api = window.krytocode?.automations;
  const was = automation?.schedule;
  const [kind, setKind] = useState<'check' | 'task'>(automation?.kind ?? 'check');
  const [command, setCommand] = useState(automation?.command ?? '');
  const [prompt, setPrompt] = useState(automation?.prompt ?? '');
  const [often, setOften] = useState(!was ? 'day' : was.every === 'hours' ? `h${was.hours}` : was.every);
  const [time, setTime] = useState(was && was.every !== 'hours' ? was.time : '09:00');
  const [day, setDay] = useState(was?.every === 'week' ? String(was.day) : '1');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // The project's own check, found the same way as after an edit.
  useEffect(() => {
    if (automation || !workspaceDir) return;
    let live = true;
    void window.krytocode?.verify.command(workspaceDir).then((c) => live && setCommand((typed) => typed || (c?.command ?? '')), () => {});
    return () => {
      live = false;
    };
  }, [automation, workspaceDir]);

  // An automation keeps its own model, so changing the one in the message box never moves its code elsewhere.
  const kept = automation?.modelId ? models.find((m) => m.provider === automation.provider && m.modelId === automation.modelId) : undefined;
  const [useCurrent, setUseCurrent] = useState(false);
  const provider = automation?.provider && !useCurrent ? automation.provider : model?.provider;
  const modelId = automation?.modelId && !useCurrent ? automation.modelId : model?.modelId;
  const shown = automation?.modelId && !useCurrent ? kept : model;
  const modelName = shown ? cleanName(shown.name) : modelId;
  const where = shown && onThisComputer(shown) ? tr('Your code stays on this computer.') : provider ? tr('Each run sends code to {provider}.', { provider: PROVIDER_NAMES[provider] ?? tr('your own server') }) : '';

  const blocker = !api ? tr('Automations run in the desktop app.') : !workspaceDir ? tr('Open a project folder first.') : kind === 'task' && !modelId ? tr('Choose a model in the message box first.') : '';
  const empty = kind === 'check' ? !command.trim() : !prompt.trim();

  const save = async () => {
    if (!api || !workspaceDir || blocker || empty) return;
    setSaving(true);
    setError('');
    const input: AutomationInput = { id: automation?.id, kind, workspaceDir, schedule: toSchedule(often, time, day), ...(kind === 'check' ? { command } : { prompt, provider, modelId }) };
    try {
      await api.save(input);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      aria-label={automation ? tr('Edit automation') : tr('New automation')}
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3 className="text-[1.0625rem] font-semibold">
        {automation ? tr('Edit: {automation}', { automation: titleOf(automation) }) : workspaceDir ? tr('New automation in {workspaceDir}', { workspaceDir: folderName(workspaceDir) }) : tr('New automation')}
      </h3>
      {!automation && (
        <div role="radiogroup" aria-label={tr('What to run')} className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ['check', tr('Project check'), tr('Runs the project’s own tests. Free, uses no AI.')],
              ['task', tr('AI task'), tr('The AI works on a separate copy. You review the result.')],
            ] as const
          ).map(([id, name, about]) => (
            <label key={id} className={`cursor-pointer rounded-lg border p-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 ${kind === id ? 'border-line-strong bg-raised' : 'border-line hover:bg-raised/50'}`}>
              <input type="radio" name="kind" className="sr-only" checked={kind === id} onChange={() => setKind(id)} />
              <span className="flex items-center justify-between font-medium">{name} {kind === id && <Icon name="check" size={16} />}</span>
              <span className="mt-0.5 block text-sm text-muted">{about}</span>
            </label>
          ))}
        </div>
      )}
      {kind === 'check' ? (
        <label className="grid gap-1.5">
          <span className="font-medium">{tr('Command')}</span>
          <input aria-label={tr('Command')} value={command} onChange={(e) => setCommand(e.target.value)} placeholder={tr('None found. Type one, such as npm test')} spellCheck={false} maxLength={300} className="field font-mono text-sm" />
          <span className="text-sm text-muted">{tr('Exactly this command runs in your project each time.')}</span>
        </label>
      ) : (
        <div className="grid gap-1.5">
          <label className="grid gap-1.5">
            <span className="font-medium">{tr('Task')}</span>
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} maxLength={20_000} placeholder={tr('For example: look for broken links and fix them')} className="field resize-y" />
          </label>
          <p className="text-sm text-muted">
            {modelName && `${tr('{model} does it every time.', { model: modelName })} ${where} `}
            {tr('It starts from your last commit, so newer edits are not included. Commands still ask for your OK.')}
            {automation && !useCurrent && model && model.modelId !== automation.modelId && (
              <button type="button" className="ml-1 text-mid underline underline-offset-[3px] hover:text-ink" onClick={() => setUseCurrent(true)}>
                {tr('Use {model} instead', { model: cleanName(model.name) })}
              </button>
            )}
          </p>
        </div>
      )}
      <div className="grid gap-1.5">
        <span className="font-medium">{tr('When')}</span>
        <div className="flex flex-wrap items-center gap-2">
          <Select label={tr('How often')} value={often} options={OFTEN.map((o) => ({ ...o, label: tr(o.label) }))} onChange={setOften} className="w-44" />
          {often === 'week' && <Select label={tr('Day')} value={day} options={DAYS.map((d, i) => ({ value: String(i), label: tr(d) }))} onChange={setDay} className="w-40" />}
          {!often.startsWith('h') && <input type="time" aria-label={tr('Time')} required value={time} onChange={(e) => setTime(e.target.value)} className="field w-40" />}
        </div>
      </div>
      {(error || blocker) && <p role={error ? 'alert' : undefined} className={`text-sm ${error ? 'text-bad' : 'text-muted'}`}>{error || blocker}</p>}
      <div className="flex gap-2">
        <button type="submit" className={PRIMARY} disabled={Boolean(blocker) || empty || saving}>{automation ? tr('Save changes') : tr('Add automation')}</button>
        {onCancel && <button type="button" className="btn" onClick={onCancel}>{tr('Cancel')}</button>}
      </div>
    </form>
  );
}
