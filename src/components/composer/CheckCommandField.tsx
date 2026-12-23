import { useEffect, useState } from 'react';
import type { CheckCommand } from '../../types/ipc';
import { tr } from '../../lib/i18n';

/** Shows the command "Verify until green" runs for this project, and lets the user replace it. */
export default function CheckCommandField({ workspaceDir }: { workspaceDir: string }) {
  const api = window.krytocode?.verify;
  const [check, setCheck] = useState<CheckCommand | null | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!api?.command) return;
    let live = true;
    api.command(workspaceDir).then(
      (c) => {
        if (!live) return;
        setCheck(c);
        setDraft(c?.command ?? '');
      },
      () => live && setCheck(null),
    );
    return () => {
      live = false;
    };
  }, [api, workspaceDir]);

  if (!api?.setCommand || check === undefined) return null;

  const save = async (command: string) => {
    if (command.trim() === (check?.command ?? '')) return;
    try {
      const next = await api.setCommand(workspaceDir, command);
      setCheck(next);
      setDraft(next?.command ?? '');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
    }
  };

  return (
    <div className="grid gap-1 pb-2 text-xs">
      <label className="grid gap-1">
        <span className="text-muted">{tr('Check command')}</span>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void save(draft);
            }
          }}
          placeholder={tr('None found. Type one, such as npm test')}
          aria-label={tr('Check command')}
          spellCheck={false}
          className="field font-mono text-xs"
        />
      </label>
      <span className="flex items-center justify-between gap-2 text-muted">
        <span className="min-w-0 truncate" title={check?.reason}>
          {check ? (check.source === 'custom' ? tr('Set for this project') : tr('Found in {place}', { place: check.reason })) : tr('Nothing found; verify is skipped')}
        </span>
        {check?.source === 'custom' && (
          <button type="button" className="chip text-xs" onClick={() => void save('')}>
            {tr('Detect again')}
          </button>
        )}
      </span>
      {error && <span className="text-bad">{error}</span>}
    </div>
  );
}
