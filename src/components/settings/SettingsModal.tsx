import { useState, type KeyboardEvent } from 'react';
import type { Catalog } from '../../lib/platform';
import type { Agent, Model, Prefs } from '../../types';
import Icon from '../Icon';
import Modal from '../Modal';
import AccountPane from './AccountPane';
import AgentsPane from './AgentsPane';
import AppearancePane from './AppearancePane';
import ModelsPane from './ModelsPane';
import { General, Notifications, Shortcuts } from './panes';
import PluginsPane from './PluginsPane';
import ProvidersPane from './ProvidersPane';

const TABS = [
  'General',
  'Appearance',
  'Shortcuts',
  'Notifications',
  'Providers',
  'Models',
  'Agents',
  'Plugins & Skills',
  'Account',
] as const;

export interface PaneProps {
  prefs: Prefs;
  onPrefs: (next: Prefs) => void;
}

interface Props extends PaneProps {
  catalog: Catalog;
  onCatalog: (catalog: Catalog) => void;
  agents: Agent[];
  onAgents: (agents: Agent[]) => void;
  /** Models the user has switched on, including resting ones. */
  models: Model[];
  pickerModel?: Model;
  initialTab?: string;
  onClose: () => void;
}

export default function SettingsModal({ prefs, onPrefs, catalog, onCatalog, agents, onAgents, models, pickerModel, initialTab, onClose }: Props) {
  const [tab, setTab] = useState(() => {
    const idx = initialTab ? TABS.indexOf(initialTab as (typeof TABS)[number]) : -1;
    return idx >= 0 ? idx : 0;
  });
  const [search, setSearch] = useState('');
  const pane = { prefs, onPrefs };

  const needle = search.trim().toLowerCase();
  const visibleTabs = needle ? TABS.filter((t) => t.toLowerCase().includes(needle)) : [...TABS];
  const activeName = TABS[tab];

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!visibleTabs.length) return;
    const curIdx = visibleTabs.indexOf(activeName);
    const moves: Record<string, number> = {
      ArrowDown: curIdx + 1,
      ArrowUp: curIdx - 1,
      Home: 0,
      End: visibleTabs.length - 1,
    };
    if (!(e.key in moves)) return;
    e.preventDefault();
    const nextIdx = (moves[e.key] + visibleTabs.length) % visibleTabs.length;
    const nextName = visibleTabs[nextIdx];
    setTab(TABS.indexOf(nextName));
    (e.currentTarget.children[nextIdx] as HTMLElement | undefined)?.focus();
  };

  return (
    <Modal title="Settings" onClose={onClose} width="max-w-3xl">
      <div className="flex h-[34rem] min-h-0">
        <div className="flex w-48 shrink-0 flex-col border-r border-[var(--border)] bg-sidebar p-2">
          <div className="relative mb-2">
            <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted">
              <Icon name="search" size={13} />
            </span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search settings…"
              aria-label="Search settings"
              className="field min-h-7 pl-7 text-xs"
            />
          </div>
          <div role="tablist" aria-label="Settings sections" aria-orientation="vertical" onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto">
            {visibleTabs.map((name) => {
              const i = TABS.indexOf(name);
              return (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  id={`settings-tab-${i}`}
                  aria-controls="settings-panel"
                  aria-selected={tab === i}
                  tabIndex={tab === i ? 0 : -1}
                  onClick={() => setTab(i)}
                  className="menu-item text-muted aria-selected:bg-raised aria-selected:text-ink"
                >
                  {name}
                </button>
              );
            })}
            {!visibleTabs.length && <p className="px-2 py-3 text-xs text-muted">No matching sections.</p>}
          </div>
        </div>
        <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`} className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-5">
          {activeName === 'General' && <General {...pane} />}
          {activeName === 'Appearance' && <AppearancePane {...pane} />}
          {activeName === 'Shortcuts' && <Shortcuts {...pane} />}
          {activeName === 'Notifications' && <Notifications {...pane} />}
          {activeName === 'Providers' && <ProvidersPane {...pane} catalog={catalog} onCatalog={onCatalog} />}
          {activeName === 'Models' && <ModelsPane {...pane} catalog={catalog} onCatalog={onCatalog} />}
          {activeName === 'Agents' && <AgentsPane {...pane} agents={agents} onAgents={onAgents} models={models} pickerModel={pickerModel} />}
          {activeName === 'Plugins & Skills' && <PluginsPane {...pane} />}
          {activeName === 'Account' && <AccountPane />}
        </div>
      </div>
      <p className="shrink-0 border-t border-[var(--border)] px-5 py-2 text-xs text-muted">
        Choices are saved on this device.
      </p>
    </Modal>
  );
}
