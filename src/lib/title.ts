const MAX = 48;

/** A task's title from its first message: one line, cut at the end of a word. */
export function shortTitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= MAX) return line;
  const cut = line.slice(0, MAX - 1);
  const space = line[MAX - 1] === ' ' ? cut.length : cut.lastIndexOf(' ');
  return `${(space > MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
}
