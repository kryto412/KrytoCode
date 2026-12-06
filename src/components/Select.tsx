import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

interface Props<T extends string> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Used when no wrapping <label> names the control. */
  label?: string;
  className?: string;
}

/**
 * A themed drop-in for <select>. The list lives in the top layer (Popover API), so a dialog or a
 * scrolling pane cannot clip it, and focus stays on the button like a native select.
 */
export default function Select<T extends string>({ value, options, onChange, disabled, label, className = '' }: Props<T>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const selected = Math.max(0, options.findIndex((o) => o.value === value));
  const [active, setActive] = useState(selected);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const close = () => setOpen(false);
  const choose = (i: number) => {
    const option = options[i];
    if (option) onChange(option.value);
    close();
  };

  // Show in the top layer and sit under the button, or above it when there is no room below.
  useLayoutEffect(() => {
    const box = list.current;
    const anchor = button.current;
    if (!open || !box || !anchor) return;
    box.showPopover();
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const want = Math.min(box.scrollHeight, 288);
      const down = below >= want || below >= above;
      const room = Math.max(96, down ? below : above);
      box.style.width = `${r.width}px`;
      box.style.left = `${Math.min(Math.max(8, r.left), window.innerWidth - r.width - 8)}px`;
      box.style.maxHeight = `${Math.min(288, room)}px`;
      const height = Math.min(box.scrollHeight, Math.min(288, room));
      box.style.top = `${down ? r.bottom + 6 : r.top - 6 - height}px`;
    };
    place();
    box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!button.current?.contains(target) && !list.current?.contains(target)) setOpen(false);
    };
    // The button moves when the pane scrolls; closing is simpler than chasing it.
    const scrolled = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('scroll', scrolled, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('scroll', scrolled, true);
    };
  }, [open]);

  const openList = () => {
    setActive(selected);
    setOpen(true);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
      return;
    }
    if (e.key === 'Tab') return close();
    const move = (to: number) => {
      e.preventDefault();
      if (!open) openList();
      else setActive(Math.min(options.length - 1, Math.max(0, to)));
    };
    if (e.key === 'ArrowDown') move(active + 1);
    else if (e.key === 'ArrowUp') move(active - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(options.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (open) choose(active);
      else openList();
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        aria-label={label}
        disabled={disabled}
        className={`field flex items-center justify-between gap-2 text-left transition-colors hover:bg-ink/5 disabled:opacity-50 ${className}`}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKeyDown}
        onBlur={close}
      >
        <span className="min-w-0 truncate">{options[selected]?.label}</span>
        <span className={`text-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`}>
          <Icon name="chevron" size={14} />
        </span>
      </button>
      {open && (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          popover="manual"
          className="animate-pop fixed m-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-surface p-1.5 text-ink shadow-2xl"
          style={{ inset: 'auto' }}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === selected}
              // Keep focus on the button so the blur handler does not close the list before the click lands.
              onPointerDown={(e) => e.preventDefault()}
              onPointerMove={() => setActive(i)}
              // preventDefault stops a wrapping <label> from forwarding this click to the button and reopening the list.
              onClick={(e) => {
                e.preventDefault();
                choose(i);
              }}
              className={`menu-item cursor-pointer justify-between ${i === active ? 'bg-raised' : ''} ${i === selected ? 'font-medium' : 'text-muted'}`}
            >
              <span className="min-w-0 truncate">{o.label}</span>
              {i === selected && <Icon name="check" size={14} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
