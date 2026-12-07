// Where conversations are kept. In the desktop app every thread is a JSON file in the app's data
// folder (see electron/backend/chats.ts); localStorage capped out at a few MB and then silently
// stopped saving. The browser build has no files, so it keeps using localStorage.
import type { Message } from '../types';
import type { ChatSearchHit } from '../types/ipc';

export type ChatMap = Record<string, Message[]>;

/** The key the history used to live under; read once to migrate, then removed. */
export const LEGACY_KEY = 'kryto.messagesByThread';
const SAVE_DELAY_MS = 400;

let loaded: ChatMap = {};

function readLegacy(): ChatMap | null {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ChatMap) : null;
  } catch {
    return null;
  }
}

function clean(all: Record<string, unknown[]>): ChatMap {
  const out: ChatMap = {};
  for (const [id, list] of Object.entries(all)) if (Array.isArray(list)) out[id] = list as Message[];
  return out;
}

/**
 * Loads every saved conversation before the app renders. On the first desktop run after the update
 * it copies the old localStorage history into files, and only then drops the localStorage copy.
 */
export async function initChatStore(): Promise<void> {
  const api = window.krytocode;
  // The Quick Ask window shows no history.
  if (new URLSearchParams(window.location.search).get('quickAsk') === '1') return;
  if (!api) {
    loaded = readLegacy() ?? {};
    return;
  }
  try {
    let { chats, migrated } = await api.chats.load();
    const legacy = readLegacy();
    if (!migrated && legacy) {
      await api.chats.import(legacy);
      ({ chats } = await api.chats.load());
    }
    loaded = clean(chats);
    // Only forget the old copy once the files hold it.
    if (legacy && Object.keys(legacy).every((id) => id in loaded || !Array.isArray(legacy[id]))) localStorage.removeItem(LEGACY_KEY);
  } catch (error) {
    console.error('Could not load saved chats; falling back to this window only', error);
    loaded = readLegacy() ?? {};
  }
}

/** What initChatStore found; read once as the starting state. */
export function initialChats(): ChatMap {
  return loaded;
}

export function searchChats(query: string): Promise<ChatSearchHit[]> {
  const api = window.krytocode;
  if (!api || query.trim().length < 2) return Promise.resolve([]);
  return api.chats.search(query).catch(() => []);
}

/**
 * Writes only the threads whose message list changed (by reference), a moment after the last change,
 * so a streaming reply does not rewrite its file on every token. Returns a flush for window close.
 */
export function createChatSaver(start: ChatMap) {
  const api = window.krytocode;
  let saved = start;
  let pending: ChatMap | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const next = pending;
    pending = null;
    if (!next || next === saved) return;
    if (!api) {
      try {
        localStorage.setItem(LEGACY_KEY, JSON.stringify(next));
      } catch {
        // full: keep it in memory only
      }
      saved = next;
      return;
    }
    for (const [id, list] of Object.entries(next)) if (saved[id] !== list && Array.isArray(list)) api.chats.save(id, list);
    for (const id of Object.keys(saved)) if (!(id in next)) api.chats.remove(id);
    saved = next;
  };

  const schedule = (next: ChatMap) => {
    pending = next;
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY_MS);
  };

  return { schedule, flush };
}
