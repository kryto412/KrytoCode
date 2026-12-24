import { isActive, useTasks } from '../../hooks/useTasks';
import { tr } from '../../lib/i18n';
import StateMark from '../StateMark';
import Icon from '../Icon';

/** Sidebar row for background tasks. It is there only while one runs or needs the user; Search always has them. */
export default function TasksButton({ onOpen }: { onOpen: () => void }) {
  const tasks = useTasks();
  const running = tasks.filter(isActive).length;
  const waiting = tasks.some((t) => t.status === 'waiting');
  const review = tasks.filter((t) => t.status === 'review').length;
  if (!window.krytocode?.tasks || !(running || waiting || review)) return null;
  const label = waiting ? tr('A task needs you') : running ? tr('{running} running', { running }) : tr('{review} to review', { review });
  return (
    <button type="button" onClick={onOpen} title={tr('Background tasks (Ctrl+Shift+T)')} aria-label={tr('Background tasks: {label}', { label })} className="menu-item text-mid">
      <Icon name="bolt" /> <span className="min-w-0 flex-1 truncate">{label}</span>
      <StateMark state={waiting || !running ? 'turn' : 'working'} />
    </button>
  );
}
