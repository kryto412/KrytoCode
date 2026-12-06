import { useEffect, useRef, useState } from 'react';

/** When the window regains focus, offers to debug an error message found on the clipboard. */
export function useClipboardErrorHint(enabled: boolean) {
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const dismissedClipboard = useRef('');

  useEffect(() => {
    const checkClipboard = async () => {
      if (!enabled || !window.krytocode?.clipboard) return;
      try {
        const clip = (await window.krytocode.clipboard.readText()).trim();
        if (!clip || clip.length > 8000 || clip === dismissedClipboard.current) return;
        if (/\b(Error:|TypeError:|SyntaxError:|ReferenceError:|Traceback|TS\d{4}:|npm ERR!)/.test(clip)) {
          setClipboardError(clip);
        }
      } catch {
        // ignore clipboard read failure
      }
    };
    window.addEventListener('focus', checkClipboard);
    return () => window.removeEventListener('focus', checkClipboard);
  }, [enabled]);

  /** Hides the hint and stops offering this same clipboard text again. */
  const dismissClipboardError = () => {
    if (clipboardError !== null) dismissedClipboard.current = clipboardError;
    setClipboardError(null);
  };

  return { clipboardError, dismissClipboardError };
}
