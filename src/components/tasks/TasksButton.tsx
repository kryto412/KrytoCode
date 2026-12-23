import { isActive, useTasks } from '../../hooks/useTasks';
import { tr } from '../../lib/i18n';
import { Star } from '../Tile';

/** Header button for the task board; shows how many tasks are running and if one needs you. */
export default function TasksButton({ onOpen }: { onOpen: () => void }) {
  const tasks = useTasks();
  if (!window.krytocode?.tasks) return null;
  const running = tasks.filter(isActive).length;
  const waiting = tasks.some((t) => t.status === 'waiting');
  const review = tasks.filter((t) => t.status === 'review').length;
  const label = waiting ? tr('A task needs you') : running ? tr('{running} running', { running }) : review ? tr('{review} to review', { review }) : tr('Tasks');
  return (
    <button type="button" onClick={onOpen} title={tr('Background tasks (Ctrl+Shift+T)')} aria-label={tr('Background tasks: {label}', { label })} className="chip shrink-0 text-xs">
      <Star state={waiting || (review && !running) ? 'turn' : running ? 'working' : 'quiet'} size={14} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
