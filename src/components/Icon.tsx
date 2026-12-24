/** One set, drawn with straight lines and hard corners to match the logo. */
const PATHS = {
  compose: 'M12 4H4v16h16v-8M10 14v-3l8-8 3 3-8 8z',
  plus: 'M12 4v16M4 12h16',
  clock: 'M8 3h8l5 5v8l-5 5H8l-5-5V8zM12 7v6h4',
  search: 'M7 3h6l4 4v6l-4 4H7l-4-4V7zM15.5 15.5L21 21',
  gear: 'M3 7h9M18 7h3M12 4h6v6h-6zM3 17h3M12 17h9M6 14h6v6H6z',
  shield: 'M4 4h16v9l-8 8-8-8z',
  user: 'M9 3h6l2 2v4l-2 2H9L7 9V5zM4 21v-4l3-2h10l3 2v4',
  chevron: 'M5 9l7 7 7-7',
  send: 'M12 21V4M5 11l7-7 7 7',
  stop: 'M6 6h12v12H6z',
  close: 'M5 5l14 14M19 5L5 19',
  folder: 'M3 5h7l2 3h9v11H3z',
  file: 'M5 3h9l5 5v13H5zM14 3v5h5',
  at: 'M15 9H9v6h6zM15 8v7h5V4H4v16h13',
  bolt: 'M13 3L5 14h6v7l8-11h-6z',
  globe: 'M8 3h8l5 5v8l-5 5H8l-5-5V8zM3 12h18M12 3l-4 9 4 9 4-9z',
  check: 'M4 12l6 6L20 6',
  arrowRight: 'M4 12h16M13 5l7 7-7 7',
  pencil: 'M4 20v-5L15 4l5 5L9 20zM12 7l5 5',
  trash: 'M3 6h18M8 6V3h8v3M6 6v15h12V6',
  mic: 'M9 2h6v11H9zM5 10v4l3 3h8l3-3v-4M12 17v5',
  branch: 'M4 3h5v5H4zM4 16h5v5H4zM15 3h5v5h-5zM6.5 8v8M17.500 8v4h-11',
  columns2: 'M3 4h18v16H3zM12 4v16',
  more: 'M4 11h2v2H4zM11 11h2v2h-2zM18 11h2v2h-2z',
  cornerDownRight: 'M5 4v11h14M14 10l5 5-5 5',
  chevronRight: 'M9 5l7 7-7 7',
  panelRight: 'M3 4h18v16H3zM15 4v16',
  wand: 'M3 21L13 11M17 3v8M13 7h8',
  terminal: 'M4 5l7 7-7 7M12 19h9',
  clip: 'M18 6v15H6V3h8v13h-4V7',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  monitor: 'M3 4h18v12H3zM12 16v5M7 21h10',
  phone: 'M7 2h10v20H7zM11 18h2',
  reload: 'M20 3v7h-7M20 10l-4-5H8l-4 5v5l4 5h8l3-4',
  external: 'M13 4h7v7M20 4L10 14M17 14v6H4V7h6',
  pin: 'M8 3h8v7l3 5H5l3-5zM12 15v7',
  panel: 'M3 4h18v16H3zM9 4v16',
};

export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="butt" strokeLinejoin="miter" aria-hidden="true" className="shrink-0">
      <path d={PATHS[name]} />
    </svg>
  );
}
