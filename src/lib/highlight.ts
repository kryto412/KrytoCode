// Small code colouring for replies and reviews. It reads one piece of text at a time and never changes it.

export type TokenKind = 'key' | 'str' | 'num' | 'fn' | 'note';
export interface Token {
  text: string;
  kind?: TokenKind;
}
type Lang = 'js' | 'py' | 'sh' | 'css' | 'html' | 'json' | 'c' | 'txt';

const BY_NAME: Record<string, Lang> = {
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', javascript: 'js', typescript: 'js',
  py: 'py', python: 'py', rb: 'py', ruby: 'py',
  sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', powershell: 'sh', ps1: 'sh', yml: 'sh', yaml: 'sh', toml: 'sh',
  css: 'css', scss: 'css', less: 'css',
  html: 'html', xml: 'html', svg: 'html', vue: 'html', svelte: 'html',
  json: 'json', jsonc: 'json',
  c: 'c', h: 'c', cpp: 'c', cs: 'c', java: 'c', kt: 'c', go: 'c', rs: 'c', rust: 'c', php: 'c', swift: 'c', dart: 'c',
};

const words = (list: string) => new Set(list.split(' '));
const KEYS: Partial<Record<Lang, Set<string>>> = {
  js: words('as async await break case catch class const continue default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of return static super switch this throw true try type typeof undefined var void while yield'),
  py: words('and as assert async await begin break class continue def del do elif else end except False finally for from global if import in is lambda module None nonlocal not or pass raise return self True try unless while with yield'),
  sh: words('case do done echo elif else esac exit export false fi for function if in param return then true while'),
  json: words('true false null'),
  c: words('abstract async await bool break case catch char class const continue default defer do double else enum extends false final finally float fn for func go if impl implements import int interface let long match mut namespace new nil null override package private protected pub public return self static string struct super switch this throw throws true try type use using var void while'),
};

const STRING = String.raw`"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?`;
const NUMBER = String.raw`\b\d[\w.]*`;
const WORD = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const rule = (note: string, str: string, word = WORD) => new RegExp(`(?<note>${note})|(?<str>${str})|(?<num>${NUMBER})|(?<word>${word})`, 'gu');
const SLASH = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const RULES: Record<Exclude<Lang, 'txt'>, RegExp> = {
  js: rule(SLASH, `${STRING}|${String.raw`${'`'}(?:\\.|[^${'`'}\\])*${'`'}?`}`),
  c: rule(SLASH, STRING),
  json: rule(SLASH, STRING),
  py: rule(String.raw`#[^\n]*`, STRING),
  sh: rule(String.raw`(?<![^\s])#[^\n]*`, STRING),
  css: rule(String.raw`\/\*[\s\S]*?(?:\*\/|$)`, STRING, String.raw`[-\p{L}_][-\p{L}\p{N}_]*`),
  html: rule(String.raw`<!--[\s\S]*?(?:-->|$)`, STRING, String.raw`(?<=<\/?)[\w-]+`),
};

/** The colouring rules for a language name or a file path. */
export function langOf(nameOrPath: string): string {
  return BY_NAME[nameOrPath.toLowerCase().split(/[./\\]/).pop() ?? ''] ?? 'txt';
}

export function highlight(code: string, lang: string): Token[] {
  const pattern = RULES[lang as Exclude<Lang, 'txt'>];
  // Colouring a huge block would slow the page down more than it helps.
  if (!pattern || code.length > 60_000) return [{ text: code }];
  const out: Token[] = [];
  const add = (text: string, kind?: TokenKind) => {
    const last = out.at(-1);
    if (last && last.kind === kind) last.text += text;
    else out.push(kind ? { text, kind } : { text });
  };
  let end = 0;
  for (const match of code.matchAll(pattern)) {
    const g = match.groups!;
    const text = match[0];
    if (match.index > end) add(code.slice(end, match.index));
    end = match.index + text.length;
    if (g.note) add(text, 'note');
    else if (g.str) add(text, 'str');
    else if (g.num) add(text, 'num');
    else if (lang === 'html' || KEYS[lang as Lang]?.has(text)) add(text, 'key');
    else if (code[end] === '(') add(text, 'fn');
    else add(text);
  }
  if (end < code.length) add(code.slice(end));
  return out;
}
