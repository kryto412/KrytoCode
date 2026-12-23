import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/platform';
import type { PreviewPlan, PreviewProblem, PreviewState } from '../types/ipc';

const OFF: PreviewState = { state: 'off', version: 0 };

/** The live preview of the open project. `busy` is true while a reply runs; when it ends, a project that had no page is looked at again. */
export function usePreview(workspaceDir: string | null | undefined, busy: boolean) {
  const api = window.krytocode?.preview;
  const [open, setOpen] = useState(false);
  /** undefined while the project is being looked at. */
  const [plan, setPlan] = useState<PreviewPlan | null | undefined>(undefined);
  const [current, setCurrent] = useState<PreviewState>(OFF);
  const [problem, setProblem] = useState<PreviewProblem>(null);
  const turn = useRef(0);

  useEffect(() => api?.onChange(setCurrent), []);
  // The first error is usually the cause of the ones after it.
  useEffect(() => api?.onProblem((next) => setProblem((now) => (next && now ? now : next))), []);

  const start = async (dir: string) => {
    if (!api) return;
    setProblem(null);
    try {
      await api.start(dir);
    } catch (error) {
      setCurrent((now) => ({ dir, state: 'failed', version: now.version + 1, errors: [errorMessage(error)] }));
    }
  };

  useEffect(() => {
    if (!api || !open || busy) return;
    if (!workspaceDir) return close();
    const mine = ++turn.current;
    void (async () => {
      const now = await api.state();
      if (mine !== turn.current) return;
      if (now.dir === workspaceDir && now.state !== 'off') return setCurrent(now);
      if (now.state !== 'off') await api.stop();
      setPlan(undefined);
      const next = await api.plan(workspaceDir).catch(() => null);
      if (mine !== turn.current) return;
      setPlan(next);
      // Showing plain pages runs nothing of the project's, so it needs no click.
      if (next?.kind === 'static') await start(workspaceDir);
    })();
  }, [open, workspaceDir, busy]);

  const close = () => {
    turn.current++;
    setOpen(false);
    setProblem(null);
    void api?.stop();
  };

  return {
    available: Boolean(api && workspaceDir),
    open: open && Boolean(workspaceDir),
    show: () => setOpen(true),
    close,
    plan,
    state: current.dir === workspaceDir ? current : OFF,
    problem,
    dismissProblem: () => setProblem(null),
    start: () => void (workspaceDir && start(workspaceDir)),
    stop: () => void api?.stop(),
    openInBrowser: () => void api?.openInBrowser(),
  };
}
