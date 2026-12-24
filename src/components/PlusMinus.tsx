import type { FileCount } from '../types';

/** "+2 -1": lines added and removed. */
export default function PlusMinus({ files }: { files: Pick<FileCount, 'add' | 'del'>[] }) {
  const add = files.reduce((sum, f) => sum + f.add, 0);
  const del = files.reduce((sum, f) => sum + f.del, 0);
  return (
    <span className="inline-flex shrink-0 gap-1.5 text-[.8125rem] tabular-nums">
      {(add > 0 || !del) && <span className="plus">+{add}</span>}
      {del > 0 && <span className="minus">-{del}</span>}
    </span>
  );
}
