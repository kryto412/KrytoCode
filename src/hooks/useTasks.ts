import { useEffect, useState } from 'react';
import type { TaskView } from '../types/ipc';

/** Background tasks, newest first, kept live from the main process. Empty in the browser build. */
export function useTasks() {
  const [tasks, setTasks] = useState<TaskView[]>([]);
  useEffect(() => {
    const api = window.krytocode?.tasks;
    if (!api) return;
    let live = true;
    const off = api.onUpdate((update) => {
      setTasks((all) => {
        const rest = all.filter((t) => t.id !== update.id);
        if ('removed' in update) return rest;
        const at = all.findIndex((t) => t.id === update.id);
        if (at === -1) return [update, ...rest];
        const next = [...all];
        next[at] = update;
        return next;
      });
    });
    // Updates that arrive before the first list are newer, so they win.
    void api.list().then(
      (list) =>
        live &&
        setTasks((seen) => {
          const ids = new Set(seen.map((t) => t.id));
          return [...seen, ...list.filter((t) => !ids.has(t.id))].sort((a, b) => b.createdAt - a.createdAt);
        }),
      () => {},
    );
    return () => {
      live = false;
      off();
    };
  }, []);
  return tasks;
}

export const isActive = (task: TaskView) => task.status === 'queued' || task.status === 'running' || task.status === 'waiting';
