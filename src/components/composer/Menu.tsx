import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  label: string;
  trigger: ReactNode;
  triggerClass?: string;
  /** Open above the trigger (docked composer) or below it (centred). */
  up: boolean;
  align?: 'left' | 'right';
  width?: string;
  /** Opens the menu from elsewhere each time this number goes up. */
  openSignal?: number;
  /** Sits in a line of text. */
  inline?: boolean;
  children: (close: () => void) => ReactNode;
}

/** Disclosure popover: closes on Escape, an outside press, or focus leaving. */
export default function Menu({ label, trigger, triggerClass = 'chip', up, align = 'left', width = 'w-56', openSignal = 0, inline = false, children }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const lastSignal = useRef(openSignal);
  useEffect(() => {
    if (openSignal === lastSignal.current) return;
    lastSignal.current = openSignal;
    setOpen(true);
    button.current?.focus();
  }, [openSignal]);

  // Keep the popover inside the window: slide it sideways and cap its height to the room on its side.
  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const box = panel.current;
      const scroller = list.current;
      if (!box || !scroller || !button.current || !root.current) return;
      // A search field that autofocused while the panel still stuck out will have scrolled the page sideways.
      for (let el = root.current.parentElement; el; el = el.parentElement) if (el.scrollLeft) el.scrollLeft = 0;
      const anchor = root.current.getBoundingClientRect();
      const left = align === 'left' ? anchor.left : anchor.right - box.offsetWidth;
      const shift = Math.max(8 - left, Math.min(0, window.innerWidth - 8 - left - box.offsetWidth));
      box.style.translate = `${shift}px 0`;
      const trigger = button.current.getBoundingClientRect();
      const room = (up ? trigger.top : window.innerHeight - trigger.bottom) - 16;
      const frame = box.offsetHeight - scroller.offsetHeight;
      scroller.style.maxHeight = `${Math.max(120, Math.min(448, room - frame))}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    // The trigger moves or grows when its label changes while the menu is open.
    const watcher = new ResizeObserver(fit);
    if (root.current) watcher.observe(root.current);
    return () => {
      window.removeEventListener('resize', fit);
      watcher.disconnect();
    };
  }, [open, up, align]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-model-context-menu]')) return;
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // The item that had focus can go away (a page of the menu closing), which leaves focus on the page itself.
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || document.activeElement !== document.body) return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div
      ref={root}
      className={`relative min-w-0 ${inline ? 'inline-block max-w-full' : ''}`}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
      onBlur={(e) => {
        const next = e.relatedTarget as Element | null;
        if (next && !e.currentTarget.contains(next) && !next.closest('[data-model-context-menu]')) setOpen(false);
      }}
    >
      <button ref={button} type="button" className={triggerClass} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {trigger}
      </button>
      {open && (
        <div ref={panel} className={`studio-menu absolute z-20 max-w-[calc(100vw-32px)] ${width} ${up ? 'bottom-full mb-2' : 'top-full mt-2'} ${align === 'left' ? 'left-0' : 'right-0'}`}>
          <div ref={list} className="overflow-x-hidden overflow-y-auto overscroll-contain p-1.5">{children(close)}</div>
        </div>
      )}
    </div>
  );
}
