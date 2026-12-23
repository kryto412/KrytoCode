import { useEffect, useRef, useState } from 'react';
import { formatAuthError, signOut, useAuthState } from '../lib/auth';
import Avatar, { usePhotoUpload } from './Avatar';
import Icon from './Icon';
import { tr } from '../lib/i18n';

// Photos picked before they were saved to the account. Nothing shows them now, so offer to delete.
const OLD_PHOTO_KEY = 'kryto.avatar';

function readOldPhoto(): string {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(OLD_PHOTO_KEY) ?? 'null');
    return typeof value === 'string' && value.startsWith('data:image/') ? value : '';
  } catch {
    return '';
  }
}

/** The account row at the bottom of the sidebar, with its menu. */
export default function AccountMenu({ onSettings }: { onSettings: (tab?: string) => void }) {
  const auth = useAuthState();
  const photo = usePhotoUpload();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const name = auth.displayName ?? tr('Local Guest');
  const error = photo.error || failed;
  const [oldPhoto, setOldPhoto] = useState(readOldPhoto);

  const close = () => {
    setOpen(false);
    setFailed('');
    photo.reset();
  };

  /** For actions whose button then disables or disappears: park focus on the row so Escape keeps working. */
  const keepFocus = (action: () => void) => () => {
    trigger.current?.focus();
    action();
  };

  // A save that fails after the menu was closed must still be seen.
  useEffect(() => {
    if (photo.error) setOpen(true);
  }, [photo.error]);

  useEffect(() => {
    if (!open) return;
    // While a dialog covers the menu or the sidebar is hidden, a click elsewhere must not erase an unseen error.
    const unseen = () => Boolean(root.current?.closest('[inert]') || document.querySelector('dialog[open]'));
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && !unseen() && close();
    // Ctrl+, opens Settings, Ctrl+B and Ctrl+Shift+Z hide the sidebar; none should leave the menu open.
    const shortcut = (e: KeyboardEvent) => {
      if (unseen()) return;
      // Escape also works when the menu reopened on its own and focus is somewhere else.
      if (e.key === 'Escape') return close();
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || !(key === ',' || key === 'b' || (key === 'z' && e.shiftKey))) return;
      if (root.current?.contains(document.activeElement)) {
        trigger.current?.focus();
        // Hiding the sidebar takes this row with it; move on to the button that brings it back.
        if (key !== ',') requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-label="Open sidebar"]')?.focus({ preventScroll: true }));
      }
      close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', shortcut);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', shortcut);
    };
  }, [open]);

  const go = (tab?: string) => {
    trigger.current?.focus(); // the dialog hands focus back to whatever had it
    close();
    onSettings(tab);
  };

  return (
    <div
      ref={root}
      className="relative p-2"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        close();
        trigger.current?.focus();
      }}
      onBlur={(e) => {
        // No relatedTarget means the file picker or another window took over: stay open.
        if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      {photo.input}
      <button ref={trigger} type="button" className="menu-item min-h-11" aria-label={tr('Account: {name}', { name })} aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <Avatar auth={auth} />
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <span className="text-muted">
          <Icon name="chevron" />
        </span>
      </button>
      {open && (
        <div className="absolute inset-x-2 bottom-full mb-1 grid gap-0.5 rounded-xl border border-line-strong bg-surface p-1.5 shadow-xl">
          {auth.email && <p className="truncate px-2 py-1 text-xs text-muted">{auth.email}</p>}
          {auth.user ? (
            <>
              <button type="button" className="menu-item aria-disabled:opacity-50" aria-disabled={photo.busy} onClick={keepFocus(photo.pick)}>
                <Icon name="user" /> {photo.busy ? tr('Saving…') : auth.photo ? tr('Change photo') : tr('Upload photo')}
              </button>
              {auth.photo && (
                <button type="button" className="menu-item aria-disabled:opacity-50" aria-disabled={photo.busy} onClick={keepFocus(photo.remove)}>
                  <Icon name="trash" /> {tr('Remove photo')}
                </button>
              )}
            </>
          ) : (
            <button type="button" className="menu-item" onClick={() => go('Account')}>
              <Icon name="user" /> {tr('Sign in to add a photo')}
            </button>
          )}
          {oldPhoto && (
            <button
              type="button"
              className="menu-item"
              onClick={keepFocus(() => {
                localStorage.removeItem(OLD_PHOTO_KEY);
                setOldPhoto('');
              })}
            >
              <img src={oldPhoto} alt="" className="size-4 rounded-full object-cover" /> {tr('Delete old local photo')}
            </button>
          )}
          <button type="button" className="menu-item" title={tr('Settings (Ctrl+,)')} onClick={() => go()}>
            <Icon name="gear" /> {tr('Settings')}
          </button>
          {auth.user && (
            <button type="button" className="menu-item" onClick={keepFocus(() => {
              setFailed('');
              void signOut().then(close, (err) => {
                setFailed(formatAuthError(err));
                setOpen(true);
              });
            })}>
              <Icon name="arrowRight" /> {tr('Sign out')}
            </button>
          )}
          {error && (
            <p role="alert" className="px-2 py-1 text-xs text-warn">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
