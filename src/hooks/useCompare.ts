import { useEffect, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { CompareSlot } from '../components/CompareView';
import { folderSkills } from '../components/settings/catalog';
import { identityLine } from '../lib/failover';
import { platform } from '../lib/platform';
import { projectRules } from '../lib/rules';
import { workspaceOf } from '../lib/workspace';
import type { EffortLevel, Message, Model, Prefs, Thread } from '../types';

export type CompareRun = {
  id: number;
  threadId: string;
  skills: string[];
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  left: CompareSlot;
  right: CompareSlot;
};

type Deps = {
  prefs: Prefs;
  threads: Thread[];
  workspaceDir: string | null;
  effortByModel: Record<string, EffortLevel>;
  setMessagesByThread: Dispatch<SetStateAction<Record<string, Message[]>>>;
  nextId: MutableRefObject<number>;
};

/** Compare mode: streams one prompt to two models side by side, then keeps the reply the user picks. */
export function useCompare({ prefs, threads, workspaceDir, effortByModel, setMessagesByThread, nextId }: Deps) {
  const [compareMode, setCompareMode] = useState(false);
  const [compareRun, setCompareRun] = useState<CompareRun | null>(null);

  useEffect(() => {
    if (!compareRun) return;
    const { id, threadId, system, messages, left, right } = compareRun;
    const ws = workspaceOf(threads.find((t) => t.id === threadId), workspaceDir);
    const controller = new AbortController();

    const streamSide = (side: 'left' | 'right', m: Model, system: string) =>
      platform
        .chat(
          { provider: m.provider, modelId: m.modelId, system, messages, effort: effortByModel[m.id], strict: true },
          (delta) =>
            setCompareRun((cur) =>
              cur && cur.id === id ? { ...cur, [side]: { ...cur[side], text: cur[side].text + delta } } : cur,
            ),
          controller.signal,
        )
        .then(
          () =>
            setCompareRun((cur) => (cur && cur.id === id ? { ...cur, [side]: { ...cur[side], done: true } } : cur)),
          (err) => {
            if (controller.signal.aborted) return;
            const msg = err instanceof Error ? err.message : String(err);
            setCompareRun((cur) =>
              cur && cur.id === id ? { ...cur, [side]: { ...cur[side], done: true, error: msg } } : cur,
            );
          },
        );

    void Promise.all([folderSkills(prefs, messages[messages.length - 1].content), projectRules(ws)]).then(([extra, rules]) => {
      if (controller.signal.aborted) return;
      if (extra.names.length) setCompareRun((cur) => (cur && cur.id === id ? { ...cur, skills: [...cur.skills, ...extra.names] } : cur));
      const full = `${system}${rules.text}${extra.text}`;
      return Promise.allSettled([streamSide('left', left.model, `${full}${identityLine(left.model.name)}`), streamSide('right', right.model, `${full}${identityLine(right.model.name)}`)]);
    });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareRun?.id]);

  const keepCompareReply = (side: 'left' | 'right') => {
    if (!compareRun) return;
    const chosen = compareRun[side];
    const msg: Message = {
      id: nextId.current++,
      from: 'agent',
      agent: `${chosen.model.name}`,
      skills: compareRun.skills,
      tier: chosen.model.tier,
      provider: chosen.model.provider,
      modelId: chosen.model.modelId,
      modelName: chosen.model.name,
      text: chosen.text || chosen.error || '',
      error: Boolean(chosen.error && !chosen.text),
    };
    setMessagesByThread((all) => ({
      ...all,
      [compareRun.threadId]: [...(all[compareRun.threadId] ?? []), msg],
    }));
    setCompareRun(null);
  };

  return { compareMode, setCompareMode, compareRun, setCompareRun, keepCompareReply };
}
