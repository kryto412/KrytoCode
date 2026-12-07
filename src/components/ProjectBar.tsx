import { useEffect, useState } from 'react';
import { projectRules } from '../lib/rules';
import { useStored } from '../storage';
import type { RuleFile } from '../types/ipc';
import Icon from './Icon';
import Menu from './composer/Menu';

interface Props {
  workspaceDir: string | null;
  onWorkspace: (dir: string | null) => void;
  /** Open menus above the bar (docked composer) or below it. */
  up: boolean;
  /** A worktree thread is bound to its own branch, so switching is off. */
  branchLocked?: boolean;
}

const nameOf = (dir: string) => dir.split(/[/\\]/).filter(Boolean).pop() ?? dir;
const trigger = 'chip max-w-48 text-xs';

/** Where the work runs: this computer, the project folder, and its git branch. */
export default function ProjectBar({ workspaceDir, onWorkspace, up, branchLocked }: Props) {
  const [recent, setRecent] = useStored<string[]>('kryto.recentProjects', []);
  const [git, setGit] = useState<{ current: string | null; branches: string[] }>({ current: null, branches: [] });
  const [error, setError] = useState('');
  const api = window.krytocode;

  const loadBranches = () => {
    if (!workspaceDir || !api?.git) return setGit({ current: null, branches: [] });
    api.git.branches(workspaceDir).then(setGit).catch(() => setGit({ current: null, branches: [] }));
  };
  useEffect(loadBranches, [workspaceDir]);

  const [rules, setRules] = useState<RuleFile[]>([]);
  const loadRules = () => {
    let live = true;
    void projectRules(workspaceDir).then((r) => live && setRules(r.files));
    return () => {
      live = false;
    };
  };
  useEffect(loadRules, [workspaceDir]);

  const choose = (dir: string | null) => {
    onWorkspace(dir);
    if (dir) setRecent([dir, ...recent.filter((r) => r !== dir)].slice(0, 6));
  };

  return (
    <div className="flex flex-wrap items-center justify-center gap-1.5">
      <Menu label="Where to run" up={up} triggerClass={trigger} width="w-52" trigger={<><Icon name="monitor" size={14} /><span className="truncate">This Computer</span><Icon name="chevron" size={12} /></>}>
        {(close) => (
          <button type="button" className="menu-item justify-between font-medium" onClick={close}>
            <span className="flex items-center gap-2"><Icon name="monitor" size={14} /> This Computer</span>
            <Icon name="check" size={14} />
          </button>
        )}
      </Menu>

      <Menu
        label="Project"
        up={up}
        triggerClass={trigger}
        width="w-64"
        trigger={
          <>
            {workspaceDir && <Icon name="folder" size={14} />}
            <span className="truncate">{workspaceDir ? nameOf(workspaceDir) : 'No Project'}</span>
            <Icon name="chevron" size={12} />
          </>
        }
      >
        {(close) => (
          <>
            <button type="button" className={`menu-item justify-between ${workspaceDir ? 'text-muted' : 'font-medium'}`} onClick={() => (choose(null), close())}>
              No Project {!workspaceDir && <Icon name="check" size={14} />}
            </button>
            {[...new Set([...(workspaceDir ? [workspaceDir] : []), ...recent])].map((dir) => (
              <button key={dir} type="button" title={dir} className={`menu-item justify-between ${dir === workspaceDir ? 'font-medium' : 'text-muted'}`} onClick={() => (choose(dir), close())}>
                <span className="flex min-w-0 items-center gap-2"><Icon name="folder" size={14} /><span className="truncate">{nameOf(dir)}</span></span>
                {dir === workspaceDir && <Icon name="check" size={14} />}
              </button>
            ))}
            {api?.checkpoints && (
              <button
                type="button"
                className="menu-item mt-1 border-t border-line text-muted"
                onClick={async () => {
                  close();
                  const picked = await api.checkpoints.pickWorkspace();
                  if (picked) choose(picked);
                }}
              >
                <Icon name="plus" size={14} /> Choose folder…
              </button>
            )}
          </>
        )}
      </Menu>

      {workspaceDir && git.current && (
        <Menu
          label="Git branch"
          up={up}
          triggerClass={trigger}
          width="w-56"
          trigger={<><Icon name="branch" size={14} /><span className="truncate">{git.current}</span><Icon name="chevron" size={12} /></>}
        >
          {(close) => (
            <>
              {git.branches.map((b) => (
                <button
                  key={b}
                  type="button"
                  disabled={branchLocked}
                  className={`menu-item justify-between disabled:opacity-50 ${b === git.current ? 'font-medium' : 'text-muted'}`}
                  onClick={async () => {
                    close();
                    if (b === git.current) return;
                    try {
                      await api!.git.checkout(workspaceDir, b);
                      setError('');
                    } catch (e) {
                      setError(e instanceof Error ? e.message : String(e));
                    }
                    loadBranches();
                  }}
                >
                  <span className="truncate">{b}</span>
                  {b === git.current && <Icon name="check" size={14} />}
                </button>
              ))}
            </>
          )}
        </Menu>
      )}
      {workspaceDir && rules.length > 0 && (
        <Menu
          label="Project rules"
          up={up}
          triggerClass={trigger}
          width="w-64"
          trigger={<><Icon name="file" size={14} /><span className="truncate">{rules.length === 1 ? rules[0].name : `${rules.length} rule files`}</span><Icon name="chevron" size={12} /></>}
        >
          {(close) => (
            <>
              <p className="px-3 pt-1 pb-1.5 text-xs text-muted">Added to every message in this project</p>
              {rules.map((r) => (
                <div key={r.name} className="menu-item justify-between" title={r.truncated ? 'Too long; the start of it is used' : undefined}>
                  <span className="flex min-w-0 items-center gap-2"><Icon name="file" size={14} /><span className="truncate">{r.name}</span></span>
                  <span className="shrink-0 text-xs text-muted">{r.truncated ? 'cut' : r.chars < 1000 ? `${r.chars} chars` : `${(r.chars / 1000).toFixed(1)}k chars`}</span>
                </div>
              ))}
              <button type="button" className="menu-item mt-1 border-t border-line text-muted" onClick={() => (loadRules(), close())}>
                Reload
              </button>
            </>
          )}
        </Menu>
      )}
      {error && <p role="alert" className="w-full truncate text-center text-xs text-warn" title={error}>{error}</p>}
    </div>
  );
}
