import type { ThemeId } from '../types';

export const THEMES: { id: ThemeId; name: string; canvas: string; light?: boolean }[] = [
  { id: 'samarkand', name: 'Samarkand', canvas: '#0e1c2e' },
  { id: 'samarkand-light', name: 'Samarkand Light', canvas: '#eaf0f0', light: true },
  { id: 'obsidian', name: 'Kryto Studio', canvas: '#171716' },
  { id: 'light', name: 'Crisp Light', canvas: '#ffffff', light: true },
  { id: 'midnight', name: 'Midnight Slate', canvas: '#12141f' },
  { id: 'sand', name: 'Warm Sand', canvas: '#f4efe6', light: true },
  { id: 'nord', name: 'Nord Frost', canvas: '#2e3440' },
  { id: 'rose', name: 'Graphite Rose', canvas: '#1c1b1d' },
];

export const themeOf = (id: ThemeId) => THEMES.find((t) => t.id === id) ?? THEMES[0];
