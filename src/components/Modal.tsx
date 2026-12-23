import { useEffect, useRef, type ReactNode } from 'react';
import Icon from './Icon';
import { tr } from '../lib/i18n';

interface Props {
  title: string;
  onClose: () => void;
  width?: string;
  children: ReactNode;
}

// Where focus goes when one dialog replaces another in the same render.
let handedOn: Element | null = null;

/** Native <dialog> gives focus trapping and Escape; a backdrop click also closes. */
export default function Modal({ title, onClose, width = 'max-w-md', children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);

  const opener = useRef<Element | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      opener.current = document.activeElement === document.body ? handedOn : document.activeElement;
      dialog.showModal();
      // React's autoFocus runs before the dialog is shown, so it has to be asked for again here.
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    // The X button and backdrop unmount the dialog without closing it, so the browser never hands focus back.
    return () => {
      const back = opener.current;
      handedOn = back;
      queueMicrotask(() => {
        handedOn = null;
        if (!dialog?.isConnected && document.activeElement === document.body && back instanceof HTMLElement && back.isConnected) back.focus();
      });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      // React bubbles `close` to outer dialogs, so only this dialog's own event counts.
      onClose={(e) => e.target === e.currentTarget && onClose()}
      // Press and release must both hit the backdrop, so a text-selection drag does not close it.
      onPointerDown={(e) => (pressedBackdrop.current = e.target === e.currentTarget)}
      onClick={(e) => pressedBackdrop.current && e.target === e.currentTarget && onClose()}
      className={`animate-pop m-auto w-[calc(100vw-32px)] ${width} overflow-hidden rounded-[28px] border border-line-strong bg-surface/90 p-0 text-ink shadow-2xl backdrop-blur-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm`}
    >
      <div className="flex max-h-[calc(100dvh-48px)] flex-col">
        <header className="flex shrink-0 items-center justify-between border-b border-line py-2.5 pr-3 pl-5">
          <h2 className="display text-[13px]">{title}</h2>
          <button type="button" className="icon-btn" aria-label={tr('Close {title}', { title })} onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
