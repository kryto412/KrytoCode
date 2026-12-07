import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { errorMessage } from '../../lib/platform';
import type { SkillMode } from '../../types';
import type { SkillInfo } from '../../types/ipc';
import Icon from '../Icon';
import { MCPS, SKILLS, skillMode } from './catalog';
import type { PaneProps } from './SettingsModal';

const TABS = ['Skills', 'MCP servers'] as const;
const MODES: { id: SkillMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'auto', label: 'Auto' },
  { id: 'always', label: 'Always' },
];

const count = (n: number) => n.toLocaleString('en-US');

interface Row {
  id: string;
  name: string;
  about: string;
  size: number;
  hint?: string;
}

export default function PluginsPane({ prefs, onPrefs }: PaneProps) {
  const [tab, setTab] = useState(0);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = (tab + 1) % TABS.length;
    setTab(next);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };

  return (
    <div className="grid gap-4">
      <div role="tablist" aria-label="Plugins and skills" onKeyDown={onKeyDown} className="flex gap-4 border-b border-line">
        {TABS.map((name, i) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`plugins-tab-${i}`}
            aria-controls="plugins-panel"
            aria-selected={tab === i}
            tabIndex={tab === i ? 0 : -1}
            onClick={() => setTab(i)}
            className="-mb-px border-b-2 border-transparent pb-2 font-medium text-muted hover:text-ink aria-selected:border-accent aria-selected:text-ink"
          >
            {name}
          </button>
        ))}
      </div>
      <div id="plugins-panel" role="tabpanel" aria-labelledby={`plugins-tab-${tab}`}>
        {tab === 0 ? <Skills prefs={prefs} onPrefs={onPrefs} /> : <Servers prefs={prefs} onPrefs={onPrefs} />}
      </div>
    </div>
  );
}

function Skills({ prefs, onPrefs }: PaneProps) {
  const desktop = window.krytocode;
  const [query, setQuery] = useState('');
  const [library, setLibrary] = useState<{ skills: SkillInfo[]; dirs: string[] } | null>(null);
  const [problem, setProblem] = useState('');

  const load = async () => {
    if (!desktop) return;
    try {
      const [skills, config] = await Promise.all([desktop.skills.list(), desktop.config.get()]);
      setLibrary({ skills: skills.sort((a, b) => a.name.localeCompare(b.name)), dirs: config.skills.dirs });
      setProblem('');
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const change = (run: () => Promise<unknown>) => run().then(load, (error) => setProblem(errorMessage(error)));

  const builtIn: Row[] = SKILLS.map((s) => ({ id: s.id, name: s.name, about: s.about, size: s.prompt.length }));
  const folder: Row[] = (library?.skills ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    about: s.description || 'No description in this SKILL.md.',
    size: s.size,
    hint: s.path,
  }));
  const all = [...builtIn, ...folder];
  const always = all.filter((r) => skillMode(prefs, r.id) === 'always');
  const auto = all.filter((r) => skillMode(prefs, r.id) === 'auto');
  const added = always.reduce((sum, r) => sum + r.size, 0);

  const needle = query.trim().toLowerCase();
  const matching = (rows: Row[]) => rows.filter((r) => `${r.name} ${r.about}`.toLowerCase().includes(needle));
  const choose = (id: string, mode: SkillMode) => onPrefs({ ...prefs, skillModes: { ...prefs.skillModes, [id]: mode } });

  const list = (rows: Row[]) => (
    <ul className="divide-y divide-line">
      {rows.map((row) => {
        const mode = skillMode(prefs, row.id);
        return (
          <li key={row.id} className="flex items-center gap-4 py-2.5">
            <div className="min-w-0 flex-1" title={row.hint}>
              <p className="truncate font-medium">{row.name}</p>
              <p className="line-clamp-2 break-words text-muted">{row.about}</p>
              {mode === 'always' && <p className="text-xs text-muted">{count(row.size)} characters on every message</p>}
            </div>
            <fieldset data-skill={row.name} className="flex shrink-0 rounded-lg border border-line-strong bg-canvas p-0.5">
              <legend className="sr-only">When to use {row.name}</legend>
              {MODES.map((m) => (
                <label
                  key={m.id}
                  className={`relative cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium text-muted has-focus-visible:outline-2 has-focus-visible:outline-[var(--focus-ring)] [&:not(:has(:checked))]:hover:text-ink ${
                    m.id === 'off' ? 'has-checked:bg-raised has-checked:text-ink' : 'has-checked:bg-accent has-checked:text-accent-ink'
                  }`}
                >
                  <input type="radio" className="sr-only" name={`mode:${row.id}`} value={m.id} checked={mode === m.id} onChange={() => choose(row.id, m.id)} />
                  {m.label}
                </label>
              ))}
            </fieldset>
          </li>
        );
      })}
    </ul>
  );

  const shownBuiltIn = matching(builtIn);
  const shownFolder = matching(folder);

  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <input type="search" className="field" aria-label="Search skills" placeholder="Search skills…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <p role="status" className="text-xs text-muted">
          {always.length} always, {auto.length} auto. {always.length ? `${count(added)} characters are added to every message.` : 'No skill is always on.'}
        </p>
        <p className="text-xs text-muted">
          Auto adds a skill only when your message matches it, at most two from your folders. A skill that is used is sent to the model with your message.
        </p>
      </div>

      <section>
        <h3 className="font-medium">Built in</h3>
        {shownBuiltIn.length ? list(shownBuiltIn) : <p className="py-2 text-muted">No built-in skill matches “{query.trim()}”.</p>}
      </section>

      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-medium">From your folders{library ? ` (${folder.length})` : ''}</h3>
          {desktop && (
            <button type="button" className="btn" onClick={() => void change(() => desktop.skills.addFolder())}>
              Add folder
            </button>
          )}
        </div>
        {problem && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-bad">
            <span>Could not read your skills. {problem}</span>
            <button type="button" className="btn text-ink" onClick={() => void load()}>
              Retry
            </button>
          </div>
        )}
        {!desktop && <p className="text-muted">Skills from folders work in the desktop app.</p>}
        {desktop && !library && !problem && <p className="text-muted">Reading your skill folders…</p>}
        {library && !folder.length && <p className="text-muted">No SKILL.md files found. Add a folder that contains them.</p>}
        {library && folder.length > 0 && !shownFolder.length && <p className="text-muted">No folder skill matches “{query.trim()}”.</p>}
        {shownFolder.length > 0 && list(shownFolder)}
        {library && library.dirs.length > 0 && (
          <details className="text-xs text-muted">
            <summary className="py-1">Folders being read ({library.dirs.length})</summary>
            <ul className="divide-y divide-line">
              {library.dirs.map((dir) => (
                <li key={dir} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 break-all">{dir}</span>
                  <button type="button" className="btn" aria-label={`Stop reading ${dir}`} onClick={() => void change(() => desktop!.skills.removeFolder(dir))}>
                    Stop reading
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
}

function Servers({ prefs, onPrefs }: PaneProps) {
  const desktop = window.krytocode;
  const [status, setStatus] = useState<Record<string, { busy?: boolean; ok?: boolean; text: string }>>({});
  const test = async (m: { name: string; command: string }) => {
    if (!desktop?.mcp) return;
    setStatus((s) => ({ ...s, [m.name]: { busy: true, text: 'Connecting…' } }));
    try {
      const { tools } = await desktop.mcp.check(m);
      const names = tools.map((t) => t.name).join(', ');
      setStatus((s) => ({ ...s, [m.name]: { ok: true, text: `Connected · ${tools.length} tool${tools.length === 1 ? '' : 's'}${names ? `: ${names}` : ''}` } }));
    } catch (error) {
      setStatus((s) => ({ ...s, [m.name]: { ok: false, text: `Could not connect. ${errorMessage(error)}` } }));
    }
  };
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const taken = [...MCPS, ...prefs.customMcps].some((m) => m.name.toLowerCase() === name.trim().toLowerCase());

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !command.trim() || taken) return;
    onPrefs({ ...prefs, customMcps: [...prefs.customMcps, { name: name.trim(), command: command.trim() }] });
    setName('');
    setCommand('');
    setAdding(false);
  };

  return (
    <div className="grid gap-5">
      <p className="text-muted">
        Agent mode can use the tools of the servers you add here. Give a command that starts the server (it runs in the open project) or an http(s) URL.
        Tools the server marks read-only run straight away; any other tool asks you first.
      </p>

      <section className="grid gap-2">
        <h3 className="font-medium">Your servers</h3>
        {prefs.customMcps.length > 0 ? (
          <ul className="divide-y divide-line">
            {prefs.customMcps.map((m) => (
              <li key={m.name} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{m.name}</span>
                  <span className="block truncate font-mono text-xs text-muted">{m.command}</span>
                  {status[m.name] && (
                    <span role="status" className={`block line-clamp-2 break-words text-xs ${status[m.name].ok === false ? 'text-bad' : 'text-muted'}`}>
                      {status[m.name].text}
                    </span>
                  )}
                </span>
                {desktop?.mcp && (
                  <button type="button" className="btn" disabled={status[m.name]?.busy} onClick={() => void test(m)}>
                    Test
                  </button>
                )}
                <button type="button" className="icon-btn" aria-label={`Remove ${m.name}`} onClick={() => onPrefs({ ...prefs, customMcps: prefs.customMcps.filter((c) => c.name !== m.name) })}>
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          !adding && <p className="text-muted">None saved.</p>
        )}
        {adding ? (
          <form onSubmit={add} className="grid gap-2">
            <input className="field" aria-label="MCP name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <input className="field" aria-label="MCP command or URL" placeholder="Command or URL, e.g. npx -y @playwright/mcp" value={command} onChange={(e) => setCommand(e.target.value)} />
            {taken && (
              <p role="alert" className="text-bad">
                That name is taken. Pick another.
              </p>
            )}
            <div className="flex gap-2">
              <button type="submit" className="btn" disabled={!name.trim() || !command.trim() || taken}>
                Add
              </button>
              <button type="button" className="btn" onClick={() => setAdding(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="btn justify-self-start" onClick={() => setAdding(true)}>
            Add MCP server
          </button>
        )}
      </section>

      <section>
        <h3 className="font-medium">Popular servers</h3>
        <ul className="divide-y divide-line">
          {MCPS.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-4 py-2">
              <span className="min-w-0">
                <span className="block font-medium">{m.name}</span>
                <span className="block text-muted">{m.about}</span>
              </span>
              <span className="shrink-0 text-xs text-muted">Not connected</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
