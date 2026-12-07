import { useEffect } from 'react';
import type { ToastState } from './useToast';

/** Shows a toast with a Restart button once a new version has been downloaded. It also installs on the next quit. */
export function useUpdateNotice(setToast: (toast: ToastState) => void) {
  useEffect(() => {
    const updates = window.krytocode?.updates;
    if (!updates) return;
    return updates.onReady((version) =>
      setToast({ text: `KrytoCode ${version} is ready`, action: { label: 'Restart to update', run: () => void updates.install() } }),
    );
  }, [setToast]);
}
