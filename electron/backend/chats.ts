// Chat history on disk: one JSON file per conversation under <userData>/chats.
// Replaces the renderer's localStorage copy, which silently stopped saving once it hit its size cap.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './store.js';

/** Thread ids are `t-<timestamp>` today; anything else that is safe as a file name is accepted too. */
const ID = /^[A-Za-z0-9_.-]{1,120}$/;
const MIGRATED = '.migrated-from-localstorage';

export interface ChatSearchHit {
  threadId: string;
  messageId: number;
  /** A short piece of the message around the match. */
  snippet: string;
}

export function assertThreadId(value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value) || value.startsWith('.')) throw new Error('Invalid thread id');
  return value;
}

function assertMessages(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Messages must be a list');
  for (const m of value) {
    if (!m || typeof m !== 'object' || typeof (m as { id?: unknown }).id !== 'number') throw new Error('Invalid message');
  }
  return value;
}

export class ChatStore {
  /** Filled on first load and kept in step with every save, so search never re-reads the disk. */
  private cache: Map<string, unknown[]> | null = null;

  constructor(private readonly dir: string) {}

  private file(threadId: string) {
    return path.join(this.dir, `${assertThreadId(threadId)}.json`);
  }

  private read(file: string): unknown[] | null {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      // Keep a damaged file for recovery instead of overwriting it on the next save.
      try {
        renameSync(file, `${file}.corrupt-${Date.now()}`);
      } catch {
        /* already gone */
      }
      return null;
    }
  }

  /** Every saved conversation, keyed by thread id. */
  loadAll(): Record<string, unknown[]> {
    return Object.fromEntries(this.entries());
  }

  private entries(): Map<string, unknown[]> {
    if (this.cache) return this.cache;
    const all = new Map<string, unknown[]>();
    if (existsSync(this.dir)) {
      for (const name of readdirSync(this.dir)) {
        if (!name.endsWith('.json')) continue;
        const id = name.slice(0, -5);
        if (!ID.test(id) || id.startsWith('.')) continue;
        const messages = this.read(path.join(this.dir, name));
        if (messages) all.set(id, messages);
      }
    }
    this.cache = all;
    return all;
  }

  save(threadId: string, messages: unknown): void {
    const list = assertMessages(messages);
    atomicWriteFileSync(this.file(threadId), JSON.stringify(list));
    this.cache?.set(threadId, list);
  }

  remove(threadId: string): void {
    rmSync(this.file(threadId), { force: true });
    this.cache?.delete(threadId);
  }

  get migrated(): boolean {
    return existsSync(path.join(this.dir, MIGRATED));
  }

  /**
   * One-time copy of the old localStorage history. A thread that already has a file is kept as is,
   * so running it twice (or after new chats were saved) never loses anything.
   */
  importOnce(all: unknown): { imported: number; skipped: number } {
    if (this.migrated) return { imported: 0, skipped: 0 };
    if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('Invalid chat history');
    let imported = 0;
    let skipped = 0;
    for (const [id, messages] of Object.entries(all as Record<string, unknown>)) {
      try {
        if (existsSync(this.file(id))) {
          skipped++;
          continue;
        }
        this.save(id, messages);
        imported++;
      } catch {
        skipped++;
      }
    }
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(path.join(this.dir, MIGRATED), new Date().toISOString());
    return { imported, skipped };
  }

  /** Case-insensitive search through every message; newest conversations first. */
  search(query: unknown, limit = 50): ChatSearchHit[] {
    if (typeof query !== 'string') throw new Error('Invalid search');
    const needle = query.trim().toLowerCase().slice(0, 200);
    if (needle.length < 2) return [];
    const hits: ChatSearchHit[] = [];
    const all = this.entries();
    // `t-<timestamp>` ids sort newest last; numeric compare keeps 9- and 10-digit stamps in order.
    const ids = [...all.keys()].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const threadId of ids) {
      for (const m of all.get(threadId)!) {
        const { id, text } = m as { id: number; text?: unknown };
        if (typeof text !== 'string') continue;
        const at = text.toLowerCase().indexOf(needle);
        if (at < 0) continue;
        const start = Math.max(0, at - 40);
        const snippet = `${start > 0 ? '…' : ''}${text.slice(start, at + needle.length + 60).replace(/\s+/g, ' ')}`;
        hits.push({ threadId, messageId: id, snippet });
        if (hits.length >= limit) return hits;
        break; // one hit per conversation is enough for the list
      }
    }
    return hits;
  }
}
