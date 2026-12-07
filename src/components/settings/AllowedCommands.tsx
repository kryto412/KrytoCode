import { useEffect, useState } from 'react';

const folderName = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;

/** Commands the user chose "Always allow" for, by project, with a way to take each back. Desktop only. */
export default function AllowedCommands() {
  const api = window.krytocode?.config;
  const [allowed, setAllowed] = useState<Record<string, string[]> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!api) return;
    api.get().then((view) => setAllowed(view.allowedCommands ?? {}), (e: unknown) => setError(String(e)));
  }, [api]);

  if (!api) return null;
  const projects = Object.entries(allowed ?? {}).filter(([, list]) => list.length);

  const remove = async (dir: string, pattern: string) => {
    try {
      setAllowed((await api.removeAllowedCommand(dir, pattern)).allowedCommands ?? {});
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="grid gap-2" aria-labelledby="allowed-commands-title">
      <h3 id="allowed-commands-title" className="font-medium">
        Always-allowed commands
      </h3>
      <p className="text-muted">
        These run without asking, also with more arguments added. A command that chains, pipes or redirects (such as <code>&amp;&amp;</code>, <code>|</code> or <code>&gt;</code>) always asks.
      </p>
      {allowed && !projects.length && <p className="text-muted">None yet. Choose "Always allow in this project" when the agent asks to run a command.</p>}
      {projects.map(([dir, list]) => (
        <div key={dir} className="rounded-xl border border-line-strong p-3">
          <p className="mb-2 truncate font-medium" title={dir}>
            {folderName(dir)}
          </p>
          <ul className="grid gap-1">
            {list.map((pattern) => (
              <li key={pattern} className="flex items-center justify-between gap-2">
                <code className="min-w-0 truncate rounded-md bg-sidebar px-1.5 py-0.5 font-mono text-[12px]" title={pattern}>
                  {pattern}
                </code>
                <button type="button" className="chip text-xs" onClick={() => void remove(dir, pattern)} aria-label={`Stop always allowing ${pattern}`}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {error && <p className="text-bad">{error}</p>}
    </section>
  );
}
