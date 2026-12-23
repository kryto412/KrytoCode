import type { Message } from '../types';

/** The conversation as text, cut into parts of at most `limit` characters. Nothing is left out. */
export function transcriptParts(messages: Pick<Message, 'from' | 'text'>[], limit: number): string[] {
  const parts: string[] = [];
  let rest = messages.map((m) => `${m.from}: ${m.text}`).join('\n\n');
  while (rest.length > limit) {
    // Cut at a space or line end so no word is split; a longer unbroken run is cut anywhere.
    const at = Math.max(rest.lastIndexOf(' ', limit), rest.lastIndexOf('\n', limit));
    const end = at > 0 ? at : limit;
    parts.push(rest.slice(0, end));
    rest = rest.slice(at > 0 ? end + 1 : end);
  }
  if (rest.trim()) parts.push(rest);
  return parts;
}
