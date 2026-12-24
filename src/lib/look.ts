type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Moves someone on an old default look to the quiet one, once. A theme they picked themselves stays. */
export function adoptNewLook(store: Store): void {
  try {
    const seen = store.getItem('kryto.look');
    if (seen === '3') return;
    store.setItem('kryto.look', '3');
    const prefs = JSON.parse(store.getItem('kryto.prefs') ?? 'null') as { theme?: string } | null;
    // After look 2, "obsidian" could only be there because the user chose it.
    const theme = prefs?.theme === 'samarkand-light' ? 'quiet-light' : prefs?.theme === 'samarkand' || (prefs?.theme === 'obsidian' && !seen) ? 'quiet' : null;
    if (theme) store.setItem('kryto.prefs', JSON.stringify({ ...prefs, theme }));
  } catch {
    // Settings that cannot be read are replaced by the defaults, which have the new look.
  }
}
