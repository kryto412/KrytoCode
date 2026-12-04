import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Writes via temp file + rename so a crash can never leave a half-written file. */
export function atomicWriteFileSync(file: string, content: string, mode = 0o600): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode });
  renameSync(tmp, file);
}

/** Small JSON file with synchronous, atomic writes. */
export class JsonStore<T extends object> {
  data: T;

  constructor(private readonly file: string, defaults: T) {
    this.data = defaults;
    if (!existsSync(file)) return;
    try {
      this.data = { ...defaults, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<T>) };
    } catch {
      renameSync(file, `${file}.corrupt-${Date.now()}`); // keep it for recovery
    }
  }

  save(): void {
    atomicWriteFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
}
