import { memo, type ReactNode } from 'react';

/**
 * The common markdown that chat models write, turned into React elements. Model output is never parsed as HTML.
 * Fenced code is split off before this runs (see Message.tsx).
 */

// Order matters: at the same position the first alternative wins. Emphasis only matches once its closing mark
// has arrived, and skips over code spans, so a half-streamed reply stays literal.
const INLINE = new RegExp(
  [
    /\\(?<escape>[`*_#~|])/,
    /(?<ticks>`+)(?<code>[^`]|[^`][\s\S]*?[^`])\k<ticks>(?!`)/,
    /!?\[(?<label>(?:[^[\]]|\[[^[\]]*\])*)\]\(\s*(?<href>(?:[^\s()]|\([^\s()]*\))*)(?:\s+"[^"\n]*")?\s*\)/,
    /(?<url>\bhttps?:\/\/(?:[^\s<>()[\]`*"]|\([^\s<>()`*"]*\))+)/,
    /\*\*\*(?=[^\s*])(?<both>(?:`[^`]*`|[^`])+?)(?<=[^\s\\])\*\*\*/,
    /\*\*(?=\S)(?<strong>(?:`[^`]*`|[^`])+?)(?<=[^\s\\])\*\*(?!\*)/,
    /(?<![\p{L}\p{N}_])__(?=[^\s_])(?<under>(?:`[^`]*`|[^`])+?)(?<=[^\s\\])__(?![\p{L}\p{N}_])/u,
    /~~(?=\S)(?<strike>(?:`[^`]*`|[^`])+?)(?<=[^\s\\])~~/,
    /(?<![\p{L}\p{N}*\\])\*(?=[^\s*])(?<em>(?:`[^`]*`|\*\*[^*]+\*\*|[^`*])+?)(?<=[^\s\\])\*(?![\p{L}\p{N}*])/u,
    /(?<![\p{L}\p{N}_\\])_(?=[^\s_])(?<emUnder>(?:`[^`]*`|[^`])+?)(?<=[^\s\\])_(?![\p{L}\p{N}_])/u,
  ]
    .map((part) => part.source)
    .join('|'),
  'gu',
);

/** Only https links become clickable: they are the only ones the window hands to the system browser. */
function link(href: string, children: ReactNode, key: number) {
  return /^https:\/\//i.test(href) ? (
    <a key={key} href={href} title={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <span key={key}>{children}</span>
  );
}

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    const g = match.groups!;
    const key = match.index;
    let tail = '';
    if (key > end) out.push(text.slice(end, key));
    if (g.escape) out.push(g.escape);
    else if (g.code !== undefined) out.push(<code key={key}>{g.code.replace(/^ (.*) $/s, '$1')}</code>);
    // Images are shown as links, so a reply cannot make the app load a remote address on its own.
    else if (g.href !== undefined) out.push(link(g.href, g.label ? inline(g.label) : g.href, key));
    else if (g.url) {
      const url = g.url.replace(/[.,;:!?'_~]+$/, '');
      tail = g.url.slice(url.length);
      out.push(link(url, url, key));
    } else if (g.both) {
      out.push(
        <strong key={key}>
          <em>{inline(g.both)}</em>
        </strong>,
      );
    } else if (g.strong || g.under) out.push(<strong key={key}>{inline(g.strong || g.under)}</strong>);
    else if (g.strike) out.push(<del key={key}>{inline(g.strike)}</del>);
    else out.push(<em key={key}>{inline(g.em || g.emUnder)}</em>);
    if (tail) out.push(tail);
    end = key + match[0].length;
  }
  if (end < text.length) out.push(text.slice(end));
  return out;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
const DIVIDER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

const indentOf = (line: string) => line.length - line.trimStart().length;

function cells(line: string): string[] {
  const row = line.trim().replace(/^\||(?<!\\)\|$/g, '');
  const out = [''];
  // A pipe inside a code span or after a backslash belongs to the cell.
  for (const [token] of row.matchAll(/`[^`]*`|\\\||[^`|\\]+|[\s\S]/g)) {
    if (token === '|') out.push('');
    else out[out.length - 1] += token;
  }
  return out.map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

/** A table needs its header and its divider line; until both are there the text stays as written. */
function startsTable(lines: string[], i: number) {
  const next = lines[i + 1];
  return lines[i].includes('|') && next !== undefined && next.includes('|') && DIVIDER.test(next) && cells(next).length === cells(lines[i]).length;
}

/** Whether this line ends the paragraph above it. */
function interrupts(lines: string[], i: number) {
  const line = lines[i];
  const item = ITEM.exec(line);
  // "2024. That year…" on a wrapped line is not a list; only a bullet or a "1." may cut a paragraph short.
  return HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || Boolean(item?.[3] && (!/\d/.test(item[2]) || parseInt(item[2], 10) === 1)) || startsTable(lines, i);
}

function blocks(lines: string[], depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = i;
    if (!line.trim()) {
      i++;
      continue;
    }
    // Past this depth the text is shown as written, so absurd nesting cannot overflow the stack.
    if (depth > 8) {
      out.push(<p key={key}>{lines.slice(i).join('\n')}</p>);
      break;
    }
    const heading = HEADING.exec(line);
    const item = ITEM.exec(line);
    if (heading) {
      // The agent's name above the reply is already an h3.
      const Tag = (['h4', 'h5', 'h6'] as const)[Math.min(heading[1].length, 3) - 1];
      out.push(<Tag key={key}>{inline(heading[2])}</Tag>);
      i++;
    } else if (RULE.test(line)) {
      out.push(<hr key={key} />);
      i++;
    } else if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) inner.push(lines[i++].replace(QUOTE, ''));
      out.push(<blockquote key={key}>{blocks(inner, depth + 1)}</blockquote>);
    } else if (startsTable(lines, i)) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : undefined));
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      out.push(
        <div key={key} className="md-table">
          <table>
            <thead>
              <tr>
                {head.map((cell, c) => (
                  <th key={c} style={{ textAlign: align[c] }}>
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {head.map((_, c) => (
                    <td key={c} style={{ textAlign: align[c] }}>
                      {inline(row[c] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (item) {
      const base = item[1].length;
      const ordered = /\d/.test(item[2]);
      const sibling = (l: string | undefined) => {
        const m = l === undefined || RULE.test(l) ? null : ITEM.exec(l);
        return m && m[1].length <= base + 1 && /\d/.test(m[2]) === ordered ? m : null;
      };
      const items: string[][] = [];
      let loose = false;
      for (let m = sibling(lines[i]); m; m = sibling(lines[i])) {
        const body = [m[3] ?? ''];
        for (i++; i < lines.length; i++) {
          if (!lines[i].trim()) {
            let next = i + 1;
            while (next < lines.length && !lines[next].trim()) next++;
            if (next === lines.length || indentOf(lines[next]) <= base + 1) break;
            body.push('');
          } else if (indentOf(lines[i]) > base + 1 || (body[body.length - 1] && !ITEM.test(lines[i]) && !interrupts(lines, i))) {
            body.push(lines[i]);
          } else break;
        }
        // Nested lines lose the indent they share, so they parse as blocks of their own.
        const shared = Math.min(...body.slice(1).filter((l) => l.trim() && indentOf(l) > base + 1).map(indentOf));
        items.push(body.map((l, n) => (n ? l.slice(Math.min(shared, indentOf(l))) : l)));
        // A blank line between two items keeps them in one list, spaced apart.
        let next = i;
        while (next < lines.length && !lines[next].trim()) next++;
        if (next > i && sibling(lines[next])) {
          loose = true;
          i = next;
        }
      }
      const List = ordered ? 'ol' : 'ul';
      out.push(
        <List key={key} start={ordered ? parseInt(item[2], 10) : undefined} data-loose={loose || undefined}>
          {items.map((body, n) => (
            <li key={n}>{blocks(body, depth + 1)}</li>
          ))}
        </List>,
      );
    } else {
      const text = [line];
      for (i++; i < lines.length && lines[i].trim() && !interrupts(lines, i); i++) text.push(lines[i]);
      out.push(<p key={key}>{inline(text.join('\n'))}</p>);
    }
  }
  return out;
}

function Markdown({ text }: { text: string }) {
  return <div className="md">{blocks(text.replace(/\r\n?/g, '\n').split('\n'))}</div>;
}

export default memo(Markdown);
