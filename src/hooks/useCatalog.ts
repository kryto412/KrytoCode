import { useEffect, useState } from 'react';
import { platform, type Catalog } from '../lib/platform';

/** The model catalog: loaded once, kept in sync by the desktop, refreshed every six hours. */
export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog>({ models: [], errors: {}, keys: [] });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const off = platform.subscribe(setCatalog);
    const load = () => platform.load().then(setCatalog, (error) => console.error(error));
    void load().finally(() => setLoading(false));
    // Desktop syncs in the background; catch anything that landed before we subscribed.
    const timer = setTimeout(load, 4000);
    const sixHours = setInterval(() => void platform.refresh().then(setCatalog, () => {}), 6 * 60 * 60 * 1000);
    return () => {
      off();
      clearTimeout(timer);
      clearInterval(sixHours);
    };
  }, []);

  return { catalog, setCatalog, loading };
}
