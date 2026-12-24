import { useEffect, type Dispatch, type SetStateAction } from 'react';

export type AppModal = 'settings' | 'agent' | 'palette' | 'playbook' | 'tasks' | 'automations' | null;

type Setters = {
  /** Called from a listener that is set once, so it must only use setters and refs. */
  newChat: () => void;
  setVoiceSignal: Dispatch<SetStateAction<number>>;
  setSideChat: Dispatch<SetStateAction<boolean>>;
  setZen: Dispatch<SetStateAction<boolean>>;
  setSidebar: Dispatch<SetStateAction<boolean>>;
  setModal: Dispatch<SetStateAction<AppModal>>;
};

/** Window-wide Ctrl/Cmd shortcuts. Ignored while a dialog is open. */
export function useGlobalShortcuts({ newChat, setVoiceSignal, setSideChat, setZen, setSidebar, setModal }: Setters) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open]')) return;
      const key = e.key.toLowerCase();
      if (e.shiftKey && key === 'm') {
        setVoiceSignal((n) => n + 1);
        e.preventDefault();
        return;
      }
      if (e.shiftKey && key === 's') {
        setSideChat((open) => !open);
        e.preventDefault();
        return;
      }
      if (e.shiftKey && key === 't') {
        setModal('tasks');
        e.preventDefault();
        return;
      }
      if (e.shiftKey && key === 'z') {
        setZen((z) => !z);
        e.preventDefault();
        return;
      }
      if (e.shiftKey) return;
      if (key === 'n') newChat();
      else if (key === 'b') setSidebar((open) => !open);
      else if (key === 'k') setModal('palette');
      else if (key === ',') setModal('settings');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
