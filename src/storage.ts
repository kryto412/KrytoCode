import { useEffect, useState } from 'react';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** State remembered on this device; safely validates shape so stale storage never crashes startup. */
export function useStored<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(fallback)) return (Array.isArray(parsed) ? parsed : fallback) as T;
      if (isPlainObject(fallback)) {
        if (!isPlainObject(parsed)) return fallback;
        const merged: Record<string, unknown> = { ...fallback };
        for (const k of Object.keys(parsed)) {
          const defVal = fallback[k];
          const nextVal = parsed[k];
          if (Array.isArray(defVal)) {
            merged[k] = Array.isArray(nextVal) ? nextVal : defVal;
          } else if (isPlainObject(defVal)) {
            merged[k] = isPlainObject(nextVal) ? { ...defVal, ...nextVal } : defVal;
          } else if (nextVal !== undefined) {
            merged[k] = nextVal;
          }
        }
        return merged as T;
      }
      if (fallback === null) return (parsed === null || typeof parsed === 'string' ? parsed : fallback) as T;
      return (typeof parsed === typeof fallback ? parsed : fallback) as T;
    } catch {
      return fallback;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // keep the value in memory only
    }
  }, [key, value]);

  return [value, setValue] as const;
}
