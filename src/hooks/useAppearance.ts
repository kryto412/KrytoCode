import { useEffect } from 'react';
import { themeOf } from '../lib/themes';
import type { Prefs } from '../types';

/** Applies theme, density, font size and accent to the page and window, and registers the Quick-Ask shortcut. */
export function useAppearance(prefs: Prefs) {
  useEffect(() => {
    void window.krytocode?.quickAsk?.setShortcut(prefs.quickAskShortcut);
  }, [prefs.quickAskShortcut]);

  useEffect(() => {
    const root = document.documentElement;
    const { id, canvas, light } = themeOf(prefs.theme);
    Object.assign(root.dataset, { palette: id, theme: light ? 'light' : 'dark', density: prefs.density, font: prefs.fontSize });
    if (prefs.accent) {
      root.style.setProperty('--accent', prefs.accent);
      root.style.setProperty('--accent-ink', '#ffffff');
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-ink');
    }
    void window.krytocode?.window?.setTheme(canvas, light ? '#1b1c1e' : '#ededef');
  }, [prefs.theme, prefs.density, prefs.fontSize, prefs.accent]);
}
