import type { State } from '../lib/status';
import Icon from './Icon';

/** The small mark that shows how something stands. Give it a label where no words beside it say the same. */
export default function StateMark({ state, label }: { state: State; label?: string }) {
  if (state === 'quiet') return null;
  return (
    <span role={label ? 'img' : undefined} aria-label={label} title={label} aria-hidden={label ? undefined : true} data-state={state} className="state-mark">
      {state === 'turn' ? <i className="turn-dot" /> : state === 'working' ? <i className="spinner" /> : <Icon name={state === 'bad' ? 'close' : 'check'} size={14} />}
    </span>
  );
}
