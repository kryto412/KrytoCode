import path from 'node:path';
import type { ProviderId } from '../../src/types/ipc.js';
import { JsonStore } from './store.js';

/** Satisfied by Electron's safeStorage (DPAPI / Keychain / libsecret). */
export interface Cipher {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

type Entry = { blob: string; last4: string };

export class Vault {
  private readonly store: JsonStore<{ keys: Partial<Record<ProviderId, Entry>> }>;

  constructor(dir: string, private readonly cipher: Cipher) {
    this.store = new JsonStore(path.join(dir, 'keys.json'), { keys: {} });
  }

  set(provider: ProviderId, key: string): void {
    if (!this.cipher.isEncryptionAvailable()) throw new Error('OS keychain unavailable; key was not saved');
    this.store.data.keys[provider] = {
      blob: this.cipher.encryptString(key).toString('base64'),
      last4: key.length >= 12 ? key.slice(-4) : '',
    };
    this.store.save();
  }

  get(provider: ProviderId): string | null {
    const entry = this.store.data.keys[provider];
    return entry ? this.cipher.decryptString(Buffer.from(entry.blob, 'base64')) : null;
  }

  has(provider: ProviderId): boolean {
    return Object.hasOwn(this.store.data.keys, provider);
  }

  delete(provider: ProviderId): void {
    delete this.store.data.keys[provider];
    this.store.save();
  }

  summary(): Partial<Record<ProviderId, { last4: string }>> {
    return Object.fromEntries(Object.entries(this.store.data.keys).map(([id, e]) => [id, { last4: e!.last4 }]));
  }
}
