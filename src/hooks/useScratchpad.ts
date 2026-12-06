import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ScratchItem } from '../components/SideChatDrawer';
import { useStored } from '../storage';
import type { ToastState } from './useToast';

type Deps = {
  projectKey: string;
  nextId: MutableRefObject<number>;
  setSideChatTab: Dispatch<SetStateAction<'chat' | 'scratchpad'>>;
  setSideChat: Dispatch<SetStateAction<boolean>>;
  setToast: Dispatch<SetStateAction<ToastState | null>>;
};

/** Notes pinned per project, shown in the Side Chat drawer. */
export function useScratchpad({ projectKey, nextId, setSideChatTab, setSideChat, setToast }: Deps) {
  const [scratchByProject, setScratchByProject] = useStored<Record<string, ScratchItem[]>>('kryto.scratchpad', {});
  const scratchItems = Array.isArray(scratchByProject[projectKey]) ? scratchByProject[projectKey] : [];

  const pinToScratchpad = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const item: ScratchItem = { id: nextId.current++, text: clean, createdAt: new Date().toISOString() };
    setScratchByProject((all) => ({ ...all, [projectKey]: [item, ...(Array.isArray(all[projectKey]) ? all[projectKey] : [])] }));
    setSideChatTab('scratchpad');
    setSideChat(true);
    setToast({ text: 'Pinned to Scratchpad' });
  };

  const removeScratchItem = (id: number) => {
    setScratchByProject((all) => ({
      ...all,
      [projectKey]: (Array.isArray(all[projectKey]) ? all[projectKey] : []).filter((x) => x.id !== id),
    }));
  };

  return { scratchItems, pinToScratchpad, removeScratchItem };
}
