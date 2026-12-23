import { useEffect, useRef } from 'react';
import type { ApprovalRequest, AutomationView, ProviderQuota, QuestionRequest } from '../types/ipc';
import type { Prefs } from '../types';
import { PROVIDER_NAMES } from '../lib/platform';
import { folderName } from '../lib/workspace';
import { useTasks } from './useTasks';
import { tr } from '../lib/i18n';

type Deps = {
  flags: Prefs['flags'];
  /** A reply is in flight, or more messages are queued behind it. */
  working: boolean;
  title: string;
  approvals: ApprovalRequest[];
  questions: QuestionRequest[];
  automations: AutomationView[];
  /** A scheduled run went wrong while the user is in the app. */
  onAutomationFailed: (text: string) => void;
  openAutomations: () => void;
};

const LOW_QUOTA = 20;

/** Windows notifications for what happens while the user is in another app. Settings > Notifications decides which. */
export function useNotifications({ flags, working, title, approvals, questions, automations, onAutomationFailed, openAutomations }: Deps) {
  const flagsRef = useRef(flags);
  flagsRef.current = flags;

  const notify = (flag: string, heading: string, body: string, open?: () => void) => {
    if (!flagsRef.current[flag] || document.hasFocus() || typeof Notification === 'undefined') return;
    const note = new Notification(heading, { body: body.slice(0, 160), silent: !flagsRef.current['notify.sound'] });
    note.onclick = () => {
      window.focus();
      open?.();
    };
  };

  const wasWorking = useRef(false);
  const lastTitle = useRef(title);
  if (working) lastTitle.current = title;
  useEffect(() => {
    if (wasWorking.current && !working) notify('notify.done', tr('Reply finished'), lastTitle.current);
    wasWorking.current = working;
  }, [working]);

  const seen = useRef(new Set<string>());
  useEffect(() => {
    const fresh = <T extends { id: string }>(items: T[]) => items.filter((item) => !seen.current.has(item.id) && seen.current.add(item.id));
    for (const a of fresh(approvals)) notify('notify.approval', tr('KrytoCode needs your OK'), a.title);
    for (const q of fresh(questions)) notify('notify.approval', tr('KrytoCode has a question'), q.questions[0]?.question ?? '');
  }, [approvals, questions]);

  const tasks = useTasks();
  const taskStatus = useRef(new Map<string, string>());
  useEffect(() => {
    for (const task of tasks) {
      const before = taskStatus.current.get(task.id);
      taskStatus.current.set(task.id, task.status);
      if (!before || before === task.status) continue;
      if (task.status === 'waiting') notify('notify.approval', tr('A background task needs you'), task.title);
      else if (task.status === 'review') notify('notify.done', tr('Background task ready to review'), task.title);
      else if (task.status === 'failed') notify('notify.done', tr('Background task failed'), task.title);
    }
  }, [tasks]);

  const lastRuns = useRef(new Map<string, number>());
  useEffect(() => {
    for (const a of automations) {
      const before = lastRuns.current.get(a.id);
      const at = a.last?.at ?? 0;
      lastRuns.current.set(a.id, at);
      if (before === undefined || before === at || !a.last?.tell) continue;
      const what = a.kind === 'check' ? tr('Project check failed') : tr('An automation could not start');
      if (document.hasFocus()) onAutomationFailed(`${what}: ${folderName(a.workspaceDir)}`);
      else notify('notify.done', what, folderName(a.workspaceDir), openAutomations);
    }
  }, [automations]);

  const lowProviders = useRef(new Set<string>());
  useEffect(
    () =>
      window.krytocode?.quota?.onChange((quotas: ProviderQuota[]) => {
        for (const q of quotas) {
          const low = q.remainingPct !== null && q.remainingPct < LOW_QUOTA;
          if (low && !lowProviders.current.has(q.provider)) notify('notify.quota', tr('Quota running low'), `${PROVIDER_NAMES[q.provider] ?? q.provider}: ${tr('{left}% left', { left: Math.round(q.remainingPct!) })}`);
          if (low) lowProviders.current.add(q.provider);
          else lowProviders.current.delete(q.provider);
        }
      }),
    [],
  );
}
