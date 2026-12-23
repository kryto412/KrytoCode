type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Moves someone who still has the old default look to the new one, once. "Kryto Studio" stays in Settings. */
export function adoptNewLook(store: Store): void {
  try {
    if (store.getItem('kryto.look')) return;
    store.setItem('kryto.look', '2');
    const prefs = JSON.parse(store.getItem('kryto.prefs') ?? 'null') as { theme?: string } | null;
    if (prefs?.theme === 'obsidian') store.setItem('kryto.prefs', JSON.stringify({ ...prefs, theme: 'samarkand' }));
  } catch {
    // Settings that cannot be read are replaced by the defaults, which have the new look.
  }
}
