import { useEffect, useRef, useState } from 'react';
import { crossPath, GLAZES, GOLD, octagonPath, PATTERNS, petalsPath, seedOf, starPath, visibleTiles, type StarState, type WallTile } from '../lib/tiles';
import { tr, trn } from '../lib/i18n';

/** A small star that shows how something stands. Give it a label where no words beside it say the same. */
export function Star({ state, seed = 0, size = 16, label }: { state: StarState; seed?: number; size?: number; label?: string }) {
  const c = size / 2;
  const outline = starPath(c, c, c - 1);
  const width = size < 20 ? 1.3 : 1.2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {label && <title>{label}</title>}
      {state === 'quiet' || state === 'working' ? (
        <>
          <path d={outline} fill="none" stroke="var(--muted)" strokeOpacity={state === 'working' ? 0.45 : 0.8} strokeWidth={width} />
          {state === 'working' && <path d={outline} pathLength={100} className="star-working" fill="none" stroke="var(--good)" strokeWidth={width + 0.4} />}
        </>
      ) : (
        <>
          <path d={starPath(c, c, c)} fill={state === 'turn' ? 'var(--turn)' : state === 'bad' ? 'var(--bad)' : GLAZES[seed % GLAZES.length][0]} />
          <path d={starPath(c, c, size * 0.22, Math.PI / 8)} fill={state === 'turn' ? 'var(--turn-ink)' : state === 'bad' ? 'var(--canvas)' : '#e9f0e6'} />
        </>
      )}
    </svg>
  );
}

function Glazed({ cx, cy, r, seed, gold }: { cx: number; cy: number; r: number; seed: number; gold?: boolean }) {
  const [body, shade, light] = gold ? GOLD : GLAZES[seed % GLAZES.length];
  const pattern = gold ? 0 : Math.floor(seed / GLAZES.length) % PATTERNS;
  return (
    <>
      <path d={starPath(cx, cy, r)} fill={body} />
      <path d={starPath(cx, cy, r * 0.86)} fill="none" stroke={shade} strokeWidth={r * 0.045} />
      {pattern === 0 && <path d={petalsPath(cx, cy, r) + octagonPath(cx, cy, r * 0.15)} fill={light} />}
      {pattern === 1 && (
        <>
          <path d={starPath(cx, cy, r * 0.66, Math.PI / 8)} fill={shade} />
          <path d={starPath(cx, cy, r * 0.42)} fill={light} />
          <path d={starPath(cx, cy, r * 0.2, Math.PI / 8)} fill={body} />
        </>
      )}
      {pattern === 2 && (
        <>
          <path d={octagonPath(cx, cy, r * 0.62)} fill={shade} />
          <path d={petalsPath(cx, cy, r * 0.82, Math.PI / 8)} fill={light} />
        </>
      )}
    </>
  );
}

/** One change as a full tile: gold while it waits. Its glaze runs in when the user keeps it. */
export function ChangeTile({ messageId, kept, size = 44 }: { messageId: number; kept: boolean; size?: number }) {
  const [waited] = useState(!kept);
  const c = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-hidden="true">
      {(!kept || waited) && <Glazed cx={c} cy={c} r={c} seed={0} gold />}
      {kept && (
        <g className={waited ? 'tile-fill' : undefined}>
          <Glazed cx={c} cy={c} r={c} seed={seedOf(messageId)} />
        </g>
      )}
    </svg>
  );
}

const SIZE = 80;
const COLUMNS = 4;

const LABEL = {
  kept: (title: string) => tr('Kept: {title}', { title }),
  turn: (title: string) => tr('Your turn: {title}', { title }),
  working: (title: string) => tr('Working: {title}', { title }),
};

/** The user's wall: a tile for every change they kept. Each one opens its task. */
export function TileWall({ tiles, onOpen }: { tiles: WallTile[]; onOpen: (threadId: string) => void }) {
  const field = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!field.current) return;
    const watcher = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height));
    watcher.observe(field.current);
    return () => watcher.disconnect();
  }, []);

  const rows = Math.ceil(height / SIZE);
  const shown = visibleTiles(tiles, Math.floor(height / SIZE) * COLUMNS, COLUMNS);
  const glazed = (x: number, y: number) => x >= 0 && x < COLUMNS && y >= 0 && ['kept', 'turn'].includes(shown[y * COLUMNS + x]?.state);
  const kept = tiles.filter((t) => t.state === 'kept').length;
  const middle = (i: number) => [(i % COLUMNS) * SIZE + SIZE / 2, Math.floor(i / COLUMNS) * SIZE + SIZE / 2];

  return (
    <section aria-label={tr('Your changes')} className="tile-wall">
      <div ref={field} className="relative min-h-0 flex-1 overflow-hidden">
        <svg aria-hidden="true" width={COLUMNS * SIZE} height={rows * SIZE} className="absolute top-0 left-0">
          {Array.from({ length: (rows + 1) * (COLUMNS + 1) }, (_, i) => {
            const x = i % (COLUMNS + 1);
            const y = Math.floor(i / (COLUMNS + 1));
            const near = [glazed(x - 1, y - 1), glazed(x, y - 1), glazed(x - 1, y), glazed(x, y)].filter(Boolean).length;
            return <path key={i} d={crossPath(x * SIZE, y * SIZE, SIZE)} fill={near >= 3 ? 'var(--cross)' : near ? 'var(--cross-faint)' : 'none'} stroke={near ? 'none' : 'var(--grid)'} />;
          })}
          {Array.from({ length: rows * COLUMNS }, (_, i) => {
            const [cx, cy] = middle(i);
            const r = SIZE / 2 - 2;
            const tile = shown[i];
            if (tile?.state === 'kept' || tile?.state === 'turn') return <Glazed key={i} cx={cx} cy={cy} r={r} seed={seedOf(tile.messageId)} gold={tile.state === 'turn'} />;
            return (
              <g key={i} fill="none">
                <path d={starPath(cx, cy, r)} stroke="var(--grid)" fill={tile ? 'var(--surface)' : 'none'} />
                {tile && <path d={starPath(cx, cy, r)} pathLength={100} className="star-working" stroke="var(--good)" strokeWidth={1.8} />}
              </g>
            );
          })}
        </svg>
        {shown.map((tile, i) => {
          const [cx, cy] = middle(i);
          const label = LABEL[tile.state](tile.title);
          return <button key={`${tile.threadId}-${tile.messageId}`} type="button" aria-label={label} title={label} className="tile-button" style={{ left: cx - SIZE / 2, top: cy - SIZE / 2, width: SIZE, height: SIZE }} onClick={() => onOpen(tile.threadId)} />;
        })}
      </div>
      <div className="shrink-0 px-5 pt-3.5 pb-4">
        <h2 className="font-semibold">{kept ? trn(kept, '{n} change kept', '{n} changes kept') : tr('Your wall')}</h2>
        <p className="text-sm text-muted">{kept ? tr('Each tile is a change you decided on.') : tr('Every change you keep adds a tile here.')}</p>
      </div>
    </section>
  );
}
