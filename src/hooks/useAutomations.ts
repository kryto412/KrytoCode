import { useEffect, useState } from 'react';
import type { AutomationView } from '../types/ipc';

/** Automations of every project, kept live from the main process. Empty in the browser build. */
export function useAutomations() {
  const [list, setList] = useState<AutomationView[]>([]);
  useEffect(() => {
    const api = window.krytocode?.automations;
    if (!api) return;
    // A change that arrives before the first list is newer, so it wins.
    let newer = false;
    const off = api.onChange((next) => {
      newer = true;
      setList(next);
    });
    void api.list().then((first) => !newer && setList(first), () => {});
    return () => {
      newer = true;
      off();
    };
  }, []);
  return list;
}

/** A check that is on and failed last time: the user has something to do. */
export const isFailing = (a: AutomationView) => a.on && a.last?.status === 'failed';
