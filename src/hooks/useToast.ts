import { useEffect, useState } from 'react';

export type ToastState = { text: string; undo?: () => void; action?: { label: string; run: () => void } };

/** A single status toast that clears itself after four seconds. */
export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, setToast] as const;
}
