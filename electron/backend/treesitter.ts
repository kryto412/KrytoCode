// Tree-sitter symbol scanning for Go, Rust, Java and C#, using the prebuilt WASM grammars
// from @vscode/tree-sitter-wasm. Loaded lazily the first time one of these files is indexed.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { SymbolInfo } from '../../src/types/ipc.js';
import type * as TS from '@vscode/tree-sitter-wasm';

const require = createRequire(import.meta.url);

type Lang = 'go' | 'rust' | 'java' | 'c-sharp';
type Kind = SymbolInfo['kind'];

export const TREE_SITTER_EXTS: Record<string, Lang> = { '.go': 'go', '.rs': 'rust', '.java': 'java', '.cs': 'c-sharp' };

/** Declaration node types per language and the symbol kind each one makes. */
const DECLS: Record<Lang, Record<string, Kind>> = {
  go: { function_declaration: 'function', method_declaration: 'function', type_spec: 'type', type_alias: 'type' },
  rust: {
    function_item: 'function',
    function_signature_item: 'function',
    struct_item: 'class',
    union_item: 'class',
    enum_item: 'type',
    trait_item: 'type',
    type_item: 'type',
    macro_definition: 'function',
  },
  java: {
    class_declaration: 'class',
    record_declaration: 'class',
    interface_declaration: 'type',
    enum_declaration: 'type',
    annotation_type_declaration: 'type',
    method_declaration: 'function',
    constructor_declaration: 'function',
  },
  'c-sharp': {
    class_declaration: 'class',
    struct_declaration: 'class',
    record_declaration: 'class',
    interface_declaration: 'type',
    enum_declaration: 'type',
    delegate_declaration: 'type',
    method_declaration: 'function',
    constructor_declaration: 'function',
    local_function_statement: 'function',
  },
};

/** Nodes whose children are not searched: symbols declared inside function bodies are not mentionable. */
const NO_DESCEND = new Set(['function_item', 'function_declaration', 'method_declaration', 'constructor_declaration', 'local_function_statement', 'func_literal', 'block']);

let ready: Promise<{ Parser: typeof TS.Parser; Language: typeof TS.Language }> | null = null;
const languages = new Map<Lang, Promise<TS.Language>>();

function wasmDir(): string {
  return path.dirname(require.resolve('@vscode/tree-sitter-wasm'));
}

function runtime() {
  ready ??= (async () => {
    const mod = require('@vscode/tree-sitter-wasm') as typeof TS;
    // Read the bytes ourselves: works the same from node_modules and from inside the packaged app.asar.
    await mod.Parser.init({ wasmBinary: readFileSync(path.join(wasmDir(), 'tree-sitter.wasm')) } as never);
    return { Parser: mod.Parser, Language: mod.Language };
  })();
  ready.catch(() => (ready = null));
  return ready;
}

function language(lang: Lang): Promise<TS.Language> {
  let p = languages.get(lang);
  if (!p) {
    p = runtime().then(({ Language }) => Language.load(readFileSync(path.join(wasmDir(), `tree-sitter-${lang}.wasm`))));
    p.catch(() => languages.delete(lang));
    languages.set(lang, p);
  }
  return p;
}

function isExported(lang: Lang, node: TS.Node, name: string): boolean {
  if (lang === 'go') return /^[A-Z]/.test(name);
  if (lang === 'rust') return node.children.some((c) => c?.type === 'visibility_modifier' && c.text.startsWith('pub'));
  // Java keeps modifiers in one `modifiers` node; C# lists each `modifier` as a child.
  return node.children.some((c) => (c?.type === 'modifiers' || c?.type === 'modifier') && /\bpublic\b/.test(c.text));
}

function collect(lang: Lang, file: string, root: TS.Node): SymbolInfo[] {
  const decls = DECLS[lang];
  const out: SymbolInfo[] = [];
  const stack: TS.Node[] = [root];
  while (stack.length) {
    const node = stack.pop()!;
    const kind = decls[node.type];
    if (kind) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        // Go: `type X struct{...}` is the class-like one; a Go type_spec's block starts at its `type` keyword.
        let k = kind;
        let block = node;
        if (lang === 'go' && node.type === 'type_spec') {
          if (node.childForFieldName('type')?.type === 'struct_type') k = 'class';
          if (node.parent?.type === 'type_declaration' && node.parent.namedChildCount === 1) block = node.parent;
        }
        // Include doc comments and attributes/annotations directly above the declaration.
        let start = block.startPosition.row;
        for (let prev = block.previousSibling; prev && (prev.type.includes('comment') || prev.type === 'attribute_item' || prev.type === 'attribute_list'); prev = prev.previousSibling) {
          if (prev.endPosition.row < start - 1) break;
          start = prev.startPosition.row;
        }
        out.push({ name: nameNode.text, kind: k, file, startLine: start + 1, endLine: block.endPosition.row + 1, exported: isExported(lang, node, nameNode.text) });
      }
    }
    if (NO_DESCEND.has(node.type) && node !== root) continue;
    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const child = node.namedChild(i);
      if (child) stack.push(child);
    }
  }
  return out.sort((a, b) => a.startLine - b.startLine);
}

/** Symbols of one Go/Rust/Java/C# file. Rejects if the grammar cannot load. */
export async function scanWithTreeSitter(file: string, text: string): Promise<SymbolInfo[]> {
  const lang = TREE_SITTER_EXTS[path.extname(file)];
  if (!lang) return [];
  const [{ Parser }, grammar] = await Promise.all([runtime(), language(lang)]);
  const parser = new Parser();
  try {
    parser.setLanguage(grammar);
    const tree = parser.parse(text);
    if (!tree) return [];
    try {
      return collect(lang, file, tree.rootNode);
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
}
