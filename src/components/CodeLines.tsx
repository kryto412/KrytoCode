import type { HunkLine } from '../types/ipc';
import { highlight, type Token } from '../lib/highlight';

/** One piece of code with its colours. */
export function Code({ text, lang }: { text: string; lang: string }) {
  return highlight(text, lang).map((t: Token, i) => (t.kind ? <span key={i} data-tok={t.kind}>{t.text}</span> : t.text));
}

interface Props {
  lines: HunkLine[];
  lang: string;
  /** First line numbers in the old and new file; without them the lines are marked + and - only. */
  oldStart?: number;
  newStart?: number;
}

/** Changed lines: removed ones in red, added ones in green, each also marked for people who cannot tell the colours apart. */
export default function CodeLines({ lines, lang, oldStart, newStart }: Props) {
  let before = oldStart ?? 0;
  let after = newStart ?? 0;
  return (
    <pre className="code-lines">
      {lines.map((line, i) => {
        const number = line.type === 'del' ? before : after;
        if (line.type !== 'add') before++;
        if (line.type !== 'del') after++;
        return (
          <div key={i} data-line={line.type}>
            {newStart !== undefined && <span className="code-number" aria-hidden="true">{number}</span>}
            <span className="code-sign">{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}</span>
            <Code text={line.text} lang={lang} />
          </div>
        );
      })}
    </pre>
  );
}
