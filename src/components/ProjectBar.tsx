import { useEffect, useState } from 'react';
import { projectRules } from '../lib/rules';
import { folderName as nameOf } from '../lib/workspace';
import type { RuleFile } from '../types/ipc';
import Icon from './Icon';
import Menu from './composer/Menu';
import { tr, trn } from '../lib/i18n';

interface Props {
  /** The project picker, or the branch and rules under the message box. */
  part: 'project' | 'details';
  /** The picker in the home heading, before a task's title, or on its own. */
  look?: 'heading' | 'crumb';
  workspaceDir: string | null;
  onWorkspace: (dir: string | null) => void;
  recent: string[];
  onPickWorkspace?: () => void;
  /** Open menus above the bar (docked composer) or below it. */
  up: boolean;
  /** A worktree thread is bound to its own branch, so switching is off. */
  branchLocked?: boolean;
}

const trigger = 'chip max-w-44 px-2';

/** Where the work happens: the project folder, or its git branch and rule files. */
export default function ProjectBar({ part, look, workspaceDir, onWorkspace, recent, onPickWorkspace, up, branchLocked }: Props) {
  const [git, setGit] = useState<{ current: string | null; branches: string[] }>({ current: null, branches: [] });
  const [error, setError] = useState('');
  const api = window.krytocode;

  const loadBranches = () => {
    if (part === 'project') return;
    if (!workspaceDir || !api?.git) return setGit({ current: null, branches: [] });
    api.git.branches(workspaceDir).then(setGit).catch(() => setGit({ current: null, branches: [] }));
  };
  useEffect(loadBranches, [workspaceDir]);

  const [rules, setRules] = useState<RuleFile[]>([]);
  const loadRules = () => {
    if (part === 'project') return;
    let live = true;
    void projectRules(workspaceDir).then((r) => live && setRules(r.files));
    return () => {
      live = false;
    };
  };
  useEffect(loadRules, [workspaceDir]);

  return (
    <div className={look === 'heading' ? 'contents' : 'flex min-w-0 items-center gap-0.5'}>
      {part === 'project' && <Menu
        label={tr('Project')}
        up={up}
        inline={look === 'heading'}
        triggerClass={look === 'heading' ? 'max-w-full truncate align-bottom text-mid underline decoration-line-strong decoration-1 underline-offset-[.22em] hover:text-ink' : look === 'crumb' ? 'max-w-44 truncate rounded-md text-muted hover:text-ink' : trigger}
        width="w-64"
        trigger={
          look ? (
            workspaceDir ? nameOf(workspaceDir) : tr('No project')
          ) : (
            <>
              <Icon name="folder" size={14} />
              <span className="truncate">{workspaceDir ? nameOf(workspaceDir) : tr('Choose a project')}</span>
              <Icon name="chevron" size={12} />
            </>
          )
        }
      >
        {(close) => (
          <>
            <button type="button" className={`menu-item justify-between ${workspaceDir ? 'text-muted' : 'font-medium'}`} onClick={() => (onWorkspace(null), close())}>
              {tr('No Project')} {!workspaceDir && <Icon name="check" size={14} />}
            </button>
            {[...new Set([...(workspaceDir ? [workspaceDir] : []), ...recent])].map((dir) => (
              <button key={dir} type="button" title={dir} className={`menu-item justify-between ${dir === workspaceDir ? 'font-medium' : 'text-muted'}`} onClick={() => (onWorkspace(dir), close())}>
                <span className="flex min-w-0 items-center gap-2"><Icon name="folder" size={14} /><span className="truncate">{nameOf(dir)}</span></span>
                {dir === workspaceDir && <Icon name="check" size={14} />}
              </button>
            ))}
            {onPickWorkspace && (
              <button
                type="button"
                className="menu-item mt-1 border-t border-line text-muted"
                onClick={() => {
                  close();
                  onPickWorkspace();
                }}
              >
                <Icon name="plus" size={14} /> {tr('Choose folder…')}
              </button>
            )}
          </>
        )}
      </Menu>}

      {part === 'details' && workspaceDir && git.current && (
        <Menu
          label={tr('Git branch')}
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
      {part === 'details' && workspaceDir && rules.length > 0 && (
        <Menu
          label={tr('Project rules')}
          up={up}
          triggerClass={trigger}
          width="w-64"
          trigger={<><Icon name="file" size={14} /><span className="truncate">{rules.length === 1 ? rules[0].name : trn(rules.length, '{n} rule file', '{n} rule files')}</span><Icon name="chevron" size={12} /></>}
        >
          {(close) => (
            <>
              <p className="px-3 pt-1 pb-1.5 text-xs text-muted">{tr('Added to every message in this project')}</p>
              {rules.map((r) => (
                <div key={r.name} className="menu-item justify-between" title={r.truncated ? tr('Too long; the start of it is used') : undefined}>
                  <span className="flex min-w-0 items-center gap-2"><Icon name="file" size={14} /><span className="truncate">{r.name}</span></span>
                  <span className="shrink-0 text-xs text-muted">{r.truncated ? tr('cut') : tr('{size} chars', { size: r.chars < 1000 ? r.chars : `${(r.chars / 1000).toFixed(1)}k` })}</span>
                </div>
              ))}
              <button type="button" className="menu-item mt-1 border-t border-line text-muted" onClick={() => (loadRules(), close())}>
                {tr('Reload')}
              </button>
            </>
          )}
        </Menu>
      )}
      {error && <p role="alert" className="truncate text-xs text-warn" title={error}>{error}</p>}
    </div>
  );
}
