// Symbol scanner, cached per project by file mtime: regexes for TS/JS/Python, tree-sitter for Go/Rust/Java/C#.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { SymbolInfo } from '../../src/types/ipc.js';
import { scanWithTreeSitter, TREE_SITTER_EXTS } from './treesitter.js';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-electron', 'build', 'release', 'out', 'coverage', '__pycache__', 'venv', 'target', 'bin', 'obj', 'vendor']);
const EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', ...Object.keys(TREE_SITTER_EXTS)]);
const MAX_FILES = 3000;
const MAX_FILE_BYTES = 500_000;
/** A mention attaches one tight block, never a whole file. */
export const MAX_BLOCK_LINES = 60;

const ID = '[A-Za-z_$][\\w$]*';
const RE_FUNCTION = new RegExp(`^(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\*?\\s+(${ID})`);
const RE_CLASS = new RegExp(`^(?:export\\s+)?(?:default\\s+)?(?:abstract\\s+)?class\\s+(${ID})`);
const RE_TYPE = new RegExp(`^(?:export\\s+)?(?:declare\\s+)?(?:const\\s+)?(?:interface|type|enum)\\s+(${ID})`);
const RE_ARROW = new RegExp(`^(?:export\\s+)?(?:const|let)\\s+(${ID})\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:\\([^)]*\\)|${ID})\\s*(?::[^=]+)?=>`);
const RE_FN_EXPR = new RegExp(`^(?:export\\s+)?(?:const|let)\\s+(${ID})\\s*(?::[^=]+)?=\\s*(?:async\\s+)?function`);
const RE_WRAPPED = new RegExp(`^(?:export\\s+)?(?:const|let)\\s+(${ID})\\s*=\\s*(?:React\\.)?(?:memo|forwardRef)\\(`);

/** Index of the line where the block starting at `start` ends (brace matching that skips strings and comments). */
function braceEnd(lines: string[], start: number): number {
  let depth = 0;
  let opened = false;
  let inBlock = false;
  const limit = Math.min(lines.length, start + 600);
  for (let i = start; i < limit; i++) {
    const line = lines[i];
    let quote = '';
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      const next = line[c + 1];
      if (inBlock) {
        if (ch === '*' && next === '/') {
          inBlock = false;
          c++;
        }
        continue;
      }
      if (quote) {
        if (ch === '\\') c++;
        else if (ch === quote) quote = '';
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === '/' && next === '*') {
        inBlock = true;
        c++;
      } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '{') {
        depth++;
        opened = true;
      } else if (ch === '}') depth--;
    }
    if (opened && depth <= 0) return i;
    if (!opened && /;\s*$/.test(line)) return i;
  }
  return Math.min(limit - 1, start);
}

function scanTs(file: string, lines: string[]): SymbolInfo[] {
  const out: SymbolInfo[] = [];
  const jsx = file.endsWith('x') || file.endsWith('.js');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] === ' ' || line[0] === '\t' || line.startsWith('//') || line.startsWith('*')) continue;
    let kind: SymbolInfo['kind'] | null = null;
    let name: string | undefined;
    let m: RegExpExecArray | null;
    if ((m = RE_CLASS.exec(line))) (kind = 'class'), (name = m[1]);
    else if ((m = RE_TYPE.exec(line))) (kind = 'type'), (name = m[1]);
    else if ((m = RE_FUNCTION.exec(line) ?? RE_ARROW.exec(line) ?? RE_FN_EXPR.exec(line) ?? RE_WRAPPED.exec(line))) {
      name = m[1];
      kind = jsx && /^[A-Z]/.test(name) ? 'component' : 'function';
    }
    if (!kind || !name) continue;
    out.push({ name, kind, file, startLine: i + 1, endLine: braceEnd(lines, i) + 1, exported: line.startsWith('export') });
  }
  return out;
}

function scanPython(file: string, lines: string[]): SymbolInfo[] {
  const out: SymbolInfo[] = [];
  const re = /^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/;
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    let end = i;
    for (let j = i + 1; j < lines.length && j < i + 600; j++) {
      const t = lines[j];
      if (!t.trim()) continue;
      if (t.length - t.trimStart().length <= indent) break;
      end = j;
    }
    out.push({ name: m[3], kind: m[2] === 'class' ? 'class' : 'function', file, startLine: i + 1, endLine: end + 1, exported: indent === 0 && !m[3].startsWith('_') });
  }
  return out;
}

export async function scanSource(file: string, text: string): Promise<SymbolInfo[]> {
  if (TREE_SITTER_EXTS[path.extname(file)]) return scanWithTreeSitter(file, text);
  const lines = text.split(/\r?\n/);
  return file.endsWith('.py') ? scanPython(file, lines) : scanTs(file, lines);
}

interface Cached {
  mtimeMs: number;
  symbols: SymbolInfo[];
}

export class SymbolIndexer {
  private readonly cache = new Map<string, Map<string, Cached>>();

  private walk(root: string): string[] {
    const found: string[] = [];
    const stack = [root];
    while (stack.length && found.length < MAX_FILES) {
      const dir = stack.pop()!;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) stack.push(path.join(dir, entry.name));
        } else if (entry.isFile() && EXTS.has(path.extname(entry.name)) && !entry.name.endsWith('.d.ts')) found.push(path.join(dir, entry.name));
      }
    }
    return found;
  }

  /** Re-scans only files whose mtime changed since the last call. */
  async index(workspaceDir: string): Promise<SymbolInfo[]> {
    const root = path.resolve(workspaceDir);
    if (!existsSync(root)) throw new Error('Workspace folder does not exist');
    const files = this.cache.get(root) ?? new Map<string, Cached>();
    this.cache.set(root, files);
    const seen = new Set<string>();
    for (const full of this.walk(root)) {
      const rel = path.relative(root, full).replace(/\\/g, '/');
      seen.add(rel);
      let stat;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) continue;
      if (files.get(rel)?.mtimeMs === stat.mtimeMs) continue;
      try {
        files.set(rel, { mtimeMs: stat.mtimeMs, symbols: await scanSource(rel, readFileSync(full, 'utf8')) });
      } catch {
        files.delete(rel);
      }
    }
    for (const rel of [...files.keys()]) if (!seen.has(rel)) files.delete(rel);
    return [...files.values()].flatMap((f) => f.symbols);
  }

  /** The exact block for one symbol, capped so a mention stays small. */
  read(workspaceDir: string, file: string, startLine: number, endLine: number): SymbolBlock {
    const root = path.resolve(workspaceDir);
    const full = path.resolve(root, file);
    if (!full.startsWith(`${root}${path.sep}`)) throw new Error('Path escapes workspace');
    const lines = readFileSync(full, 'utf8').split(/\r?\n/);
    const start = Math.max(1, Math.floor(startLine));
    const wanted = Math.min(lines.length, Math.max(start, Math.floor(endLine)));
    const end = Math.min(wanted, start + MAX_BLOCK_LINES - 1);
    return { text: lines.slice(start - 1, end).join('\n'), startLine: start, endLine: end, truncated: end < wanted };
  }
}

export interface SymbolBlock {
  text: string;
  startLine: number;
  endLine: number;
  truncated: boolean;
}
