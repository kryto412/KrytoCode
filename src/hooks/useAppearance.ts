import { useEffect } from 'react';
import type { Prefs } from '../types';

/** Applies theme, density, font size and accent to the page and window, and registers the Quick-Ask shortcut. */
export function useAppearance(prefs: Prefs) {
  useEffect(() => {
    void window.krytocode?.quickAsk?.setShortcut(prefs.quickAskShortcut);
  }, [prefs.quickAskShortcut]);

  useEffect(() => {
    const root = document.documentElement;
    const light = prefs.theme === 'light' || prefs.theme === 'sand';
    Object.assign(root.dataset, { palette: prefs.theme, theme: light ? 'light' : 'dark', density: prefs.density, font: prefs.fontSize });
    if (prefs.accent) {
      root.style.setProperty('--accent', prefs.accent);
      root.style.setProperty('--accent-ink', '#ffffff');
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-ink');
    }
    const canvas = { obsidian: '#050506', midnight: '#12141f', sand: '#f4efe6', nord: '#2e3440', rose: '#1c1b1d', light: '#ffffff' }[prefs.theme] ?? '#050506';
    void window.krytocode?.window?.setTheme(canvas, light ? '#1b1b1f' : '#F3F4F6');
  }, [prefs.theme, prefs.density, prefs.fontSize, prefs.accent]);
}
