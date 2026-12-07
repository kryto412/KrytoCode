import type { Prefs } from '../../types';
import Select from '../Select';
import Switch from '../Switch';
import AllowedCommands from './AllowedCommands';
import type { PaneProps } from './SettingsModal';

const LAYOUTS: { id: Prefs['layout']; name: string; about: string }[] = [
  { id: 'knowledge', name: 'Knowledge Work', about: 'Writing, research and planning first.' },
  { id: 'engineering', name: 'Software Engineering', about: 'Repositories, diffs and terminals first.' },
];

const choice = 'rounded-xl border border-line-strong p-3 text-left hover:bg-raised active:scale-[0.97] aria-checked:border-ink aria-checked:bg-raised';

function Flags({ prefs, onPrefs, items }: PaneProps & { items: { id: string; name: string; about: string }[] }) {
  return (
    <div className="divide-y divide-[var(--border)]">
      {items.map((item) => (
        <Switch
          key={item.id}
          label={item.name}
          about={item.about}
          checked={prefs.flags[item.id] ?? false}
          onChange={(on) => onPrefs({ ...prefs, flags: { ...prefs.flags, [item.id]: on } })}
        />
      ))}
    </div>
  );
}

export function General({ prefs, onPrefs }: PaneProps) {
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => onPrefs({ ...prefs, [key]: value });

  return (
    <div className="grid gap-5">
      <fieldset>
        <legend className="mb-2 font-medium">Layout</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {LAYOUTS.map((l) => (
            <button key={l.id} type="button" role="radio" aria-checked={prefs.layout === l.id} onClick={() => set('layout', l.id)} className={choice}>
              <span className="block font-medium">{l.name}</span>
              <span className="block text-muted">{l.about}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <label className="grid gap-1 font-medium">
        Global permissions
        <Select
          className="font-normal"
          value={prefs.permission}
          onChange={(v) => set('permission', v)}
          options={[
            { value: 'ask', label: 'Ask before editing files' },
            { value: 'edit', label: 'Edit files without asking' },
            { value: 'read', label: 'Read only' },
          ]}
        />
      </label>

      <AllowedCommands />

      <div className="divide-y divide-[var(--border)]">
        <Switch label="Local-first code routing" about="Try a local model before a paid one for code tasks." checked={prefs.localFirst} onChange={(v) => set('localFirst', v)} />
        <Switch label="Switch to another free model on failure" about="When a free model errors or is rate-limited, retry on another free model. Turn off to see the real error instead." checked={prefs.freeFailover} onChange={(v) => set('freeFailover', v)} />
        <Switch label="Show suggested next steps" about="Show follow-up suggestions below the latest assistant reply." checked={prefs.showNextSteps} onChange={(v) => set('showNextSteps', v)} />
        <Switch label="Smart clipboard error detection" about="Offer to debug copied stack traces when focusing KrytoCode." checked={prefs.clipboardErrorHint} onChange={(v) => set('clipboardErrorHint', v)} />
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-2 font-medium">Input box</legend>
        <label className="grid gap-1">
          Send a message with
          <Select
            value={prefs.sendKey}
            onChange={(v) => set('sendKey', v)}
            options={[
              { value: 'enter', label: 'Enter (Shift+Enter for a new line)' },
              { value: 'mod-enter', label: 'Ctrl+Enter (Enter for a new line)' },
            ]}
          />
        </label>
        <label className="grid gap-1">
          Queued messages
          <Select
            value={prefs.whileBusy}
            onChange={(v) => set('whileBusy', v)}
            options={[
              { value: 'queue', label: 'Queue' },
              { value: 'interrupt', label: 'Send Immediately' },
            ]}
          />
        </label>
        <div className="divide-y divide-[var(--border)]">
          <Switch
            label="Show token & quota indicator"
            about="Show the circular token/quota ring in the composer bar."
            checked={prefs.showQuotaIndicator}
            onChange={(v) => set('showQuotaIndicator', v)}
          />
        </div>
        <label className="grid gap-1">
          Indicator mode
          <Select
            value={prefs.quotaIndicatorMode}
            onChange={(v) => set('quotaIndicatorMode', v)}
            disabled={!prefs.showQuotaIndicator}
            options={[
              { value: 'auto', label: 'Auto (Quota or Context)' },
              { value: 'tokens', label: 'Tokens Used Only' },
              { value: 'off', label: 'Off' },
            ]}
          />
        </label>
      </fieldset>
    </div>
  );
}

export function Application(props: PaneProps) {
  return (
    <Flags
      {...props}
      items={[
        { id: 'app.login', name: 'Open at login', about: 'Start KrytoCode when you sign in.' },
        { id: 'app.tray', name: 'Keep running in the tray', about: 'Closing the window leaves agents running.' },
        { id: 'app.updates', name: 'Check for updates', about: 'Look for a new version at startup.' },
      ]}
    />
  );
}

export function Shortcuts({ prefs, onPrefs }: PaneProps) {
  const rows = [
    ['Toggle sidebar', 'Ctrl+B'],
    ['Toggle side chat', 'Ctrl+Shift+S'],
    ['Zen focus mode', 'Ctrl+Shift+Z'],
    ['Command palette', 'Ctrl+K'],
    ['Toggle voice input', 'Ctrl+Shift+M'],
    ['Open settings', 'Ctrl+,'],
    ['Send message', prefs.sendKey === 'enter' ? 'Enter' : 'Ctrl+Enter'],
    ['New line', prefs.sendKey === 'enter' ? 'Shift+Enter' : 'Enter'],
    ['Close menu or dialog', 'Esc'],
  ];

  return (
    <div className="grid gap-4">
      <label className="grid gap-1 font-medium">
        Global Quick-Ask shortcut
        <Select
          className="font-normal"
          value={prefs.quickAskShortcut}
          onChange={(v) => onPrefs({ ...prefs, quickAskShortcut: v })}
          options={[
            { value: 'Alt+Space', label: 'Alt+Space (Default)' },
            { value: 'Ctrl+Shift+Space', label: 'Ctrl+Shift+Space' },
            { value: 'Ctrl+Alt+K', label: 'Ctrl+Alt+K' },
            { value: 'Off', label: 'Disabled' },
          ]}
        />
      </label>
      <dl className="divide-y divide-[var(--border)]">
        {rows.map(([action, keys]) => (
          <div key={action} className="flex justify-between gap-4 py-2.5">
            <dt>{action}</dt>
            <dd>
              <kbd className="rounded-md border border-line-strong px-1.5 py-0.5 font-sans text-xs">{keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Notifications(props: PaneProps) {
  return (
    <Flags
      {...props}
      items={[
        { id: 'notify.done', name: 'Task finished', about: 'Tell me when an agent completes its work.' },
        { id: 'notify.approval', name: 'Approval needed', about: 'Tell me when an agent is waiting for me.' },
        { id: 'notify.quota', name: 'Quota running low', about: 'Warn when a provider drops below 20%.' },
        { id: 'notify.sound', name: 'Play a sound', about: 'Add a sound to notifications.' },
      ]}
    />
  );
}

export function Artifacts() {
  return (
    <div className="rounded-xl border border-dashed border-line-strong p-6 text-center">
      <p className="font-medium">No artifacts yet</p>
      <p className="text-muted">Files and documents your agents produce will be listed here.</p>
    </div>
  );
}
