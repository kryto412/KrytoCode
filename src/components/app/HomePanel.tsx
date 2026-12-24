import type { ReactNode } from 'react';
import Icon, { type IconName } from '../Icon';
import { msg, tr } from '../../lib/i18n';

interface Props {
  /** A project is open, so there is something to ask about. */
  hasProject: boolean;
  /** Nothing has been done yet, so the practice shop is offered. */
  firstStart: boolean;
  opening: 'sample' | 'folder' | null;
  /** The practice shop is the open project. */
  sampleOpen: boolean;
  onSample?: () => void;
  onOpenFolder?: () => void;
  /** Puts the text in the message box, for the user to send. */
  onSuggest: (text: string) => void;
}

const IDEAS: { icon: IconName; text: string }[] = [
  { icon: 'file', text: msg('Explain how this project works') },
  { icon: 'search', text: msg('Find a bug and fix it') },
  { icon: 'wand', text: msg('Suggest what to improve next') },
];

/** Under the message box on the home screen: a few ways to begin. */
export default function HomePanel({ hasProject, firstStart, opening, sampleOpen, onSample, onOpenFolder, onSuggest }: Props) {
  const row = (key: string, icon: IconName, label: string, run: () => void, about?: ReactNode) => (
    <li key={key} className="relative flex min-h-11 items-center gap-3 rounded-lg px-2.5 py-2 text-mid hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] has-disabled:opacity-60">
      <Icon name={icon} />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
        {/* The whole row is the button. */}
        <button type="button" className="text-left text-ink after:absolute after:inset-0" disabled={opening !== null} onClick={run}>
          {label}
        </button>
        {about && <span className="text-sm text-muted">{about}</span>}
      </div>
    </li>
  );
  const offerSample = onSample && (firstStart || !hasProject || sampleOpen);
  return (
    <div className="mx-auto mt-5 w-full max-w-[45rem] shrink-0">
      {firstStart && sampleOpen && <p className="px-2.5 pb-2 text-mid">{tr('Its total stays the same when a quantity changes. Press Send, watch the AI fix it, and decide whether to keep the change.')}</p>}
      <ul className="grid divide-y divide-line">
        {hasProject && !sampleOpen && (firstStart ? IDEAS.slice(0, 1) : IDEAS).map(({ icon, text }) => row(text, icon, tr(text), () => onSuggest(tr(text))))}
        {offerSample &&
          row('sample', sampleOpen ? 'reload' : 'compose', opening === 'sample' ? tr('Opening sample…') : sampleOpen ? tr('Get a fresh copy') : tr('Open the sample'), onSample, sampleOpen ? undefined : tr('A small shop whose cart adds up wrong'))}
        {onOpenFolder && (firstStart || !hasProject) && row('folder', 'folder', opening === 'folder' ? tr('Opening folder…') : tr('Open a folder'), onOpenFolder, tr('Work on a project of your own'))}
      </ul>
    </div>
  );
}
