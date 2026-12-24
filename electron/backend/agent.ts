// Agent tool loop: the model asks for tools in plain text tags, so it works with every provider,
// including free and local models without native function calling.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ToolSpec, ToolUse } from '../../src/lib/llm.js';
import type { AgentPermission, ApprovalRequest, AskQuestion } from '../../src/types/ipc.js';
import type { McpTool } from './mcp.js';
import { buildHunks } from './hunks.js';
import { killTree, OWN_GROUP } from './killTree.js';
import { atomicWriteFileSync } from './store.js';

export const MAX_STEPS = 15;
const MAX_READ_LINES = 400;
const MAX_OUTPUT = 8_000;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-electron', 'build', 'release', 'release-next', 'out', 'coverage', '.krytocode', '__pycache__', '.venv', 'venv', '.next']);

export interface ToolCall {
  name: string;
  args: Record<string, string>;
}

export interface ToolContext {
  workspaceDir: string;
  permission: AgentPermission;
  signal?: AbortSignal;
  /** Resolves true when the user allows the action. */
  approve(request: Omit<ApprovalRequest, 'id' | 'requestId'>): Promise<boolean>;
  /** True when the user chose "Always allow" for this command in this project. */
  commandAllowed?(command: string): boolean;
  /** Called once per file before its first change, so the checkpoint can restore it. */
  beforeWrite(relPath: string): void | Promise<void>;
  /** Shows the user a multiple-choice card; resolves to the picked answers per question, or null if skipped. */
  ask?(questions: AskQuestion[]): Promise<string[][] | null>;
  /** Tools from the user's MCP servers, already connected. */
  mcpTools?: McpTool[];
}

/** Reads the <questions> JSON the model wrote; throws a message the model can act on. */
export function parseQuestions(raw: string | undefined): AskQuestion[] {
  let data: unknown;
  try {
    data = JSON.parse((raw ?? '').trim());
  } catch {
    throw new Error('<questions> must be a JSON array');
  }
  if (!Array.isArray(data) || !data.length) throw new Error('<questions> must be a non-empty JSON array');
  return data.slice(0, 4).map((q: Record<string, unknown>, i) => {
    const question = typeof q?.question === 'string' ? q.question.trim() : '';
    const options = (Array.isArray(q?.options) ? q.options : [])
      .map((o: unknown) => (typeof o === 'string' ? { label: o } : (o as { label?: unknown; description?: unknown })))
      .filter((o) => typeof o?.label === 'string' && o.label.trim())
      .slice(0, 4)
      .map((o) => ({ label: String(o.label).trim(), description: typeof o.description === 'string' ? o.description.trim() : undefined }));
    if (!question || options.length < 2) throw new Error(`Question ${i + 1} needs "question" and at least 2 "options"`);
    const header = typeof q.header === 'string' && q.header.trim() ? q.header.trim().slice(0, 14) : `Q${i + 1}`;
    return { question, header, multiSelect: q.multiSelect === true, options };
  });
}

export const TOOLS_PROMPT = `
You can work directly in the user's project. To use a tool, write a block like this and then stop and wait for the result:

<tool_call name="search">
<pattern>text to look for</pattern>
</tool_call>

Tools (paths are relative to the project root):
- read_file: <path>, optional <start_line> and <end_line>. Returns numbered lines (at most ${MAX_READ_LINES}).
- list_files: optional <path> (default "."). Lists files and folders two levels deep.
- search: <pattern> (plain text, case-insensitive), optional <path>. Returns matching lines as file:line.
- edit_file: <path>, <old> (exact text that appears once in the file), <new>. Replaces old with new.
- write_file: <path>, <content>. Creates or overwrites the whole file.
- run_command: <command>. Runs a shell command in the project root (2 minute limit) and returns its output.
- ask_user: <questions>, a JSON array of up to 4 questions: [{"question":"Which library?","header":"Library","multiSelect":false,"options":[{"label":"A (Recommended)","description":"why"},{"label":"B","description":"why"}]}]. Each has 2-4 options; the user can also type their own answer. Use it when a decision is genuinely the user's to make; put your recommendation first. Returns the answers.

Rules:
- Find what you need yourself with these tools. Never ask the user for a file or a path.
- Read a file before editing it. Prefer edit_file over write_file for existing files.
- Put tag values on their own lines exactly as they should appear; do not escape them.
- After the tool results arrive, continue. When the task is done, reply normally with no tool_call block and summarise what you changed.
- Say that tests pass only if you ran them and saw them pass. Otherwise say they were not run.`;

const str = (description: string) => ({ type: 'string', description });
const int = (description: string) => ({ type: 'integer', description });
const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required });

/** The same tools as TOOLS_PROMPT, for models with native function calling. */
export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'read_file',
    description: `Read a file. Returns numbered lines (at most ${MAX_READ_LINES} per call).`,
    parameters: schema({ path: str('Path relative to the project root'), start_line: int('First line, from 1'), end_line: int('Last line') }, ['path']),
  },
  {
    name: 'list_files',
    description: 'List files and folders two levels deep.',
    parameters: schema({ path: str('Folder relative to the project root; default "."') }, []),
  },
  {
    name: 'search',
    description: 'Search file contents for plain text (case-insensitive). Returns matching lines as file:line.',
    parameters: schema({ pattern: str('Text to find'), path: str('Folder to search; default "."') }, ['pattern']),
  },
  {
    name: 'edit_file',
    description: 'Replace exact text that appears once in a file. Read the file first.',
    parameters: schema({ path: str('File path'), old: str('Exact existing text, appearing once'), new: str('Replacement text') }, ['path', 'old', 'new']),
  },
  {
    name: 'write_file',
    description: 'Create a file or overwrite a whole file. Prefer edit_file for existing files.',
    parameters: schema({ path: str('File path'), content: str('The whole file content') }, ['path', 'content']),
  },
  {
    name: 'run_command',
    description: 'Run one shell command on one line in the project root (2 minute limit) and return its output.',
    parameters: schema({ command: str('The command') }, ['command']),
  },
  {
    name: 'ask_user',
    description:
      'Ask the user up to 4 multiple-choice questions when a decision is genuinely theirs. Put your recommendation first. The user can also type their own answer. Returns the answers.',
    parameters: schema(
      {
        questions: {
          type: 'array',
          description: 'One to four questions',
          items: schema(
            {
              question: str('The question'),
              header: str('Short label, at most 14 characters'),
              multiSelect: { type: 'boolean', description: 'Allow more than one answer' },
              options: {
                type: 'array',
                description: 'Two to four options',
                items: schema({ label: str('Option text'), description: str('Why pick it') }, ['label']),
              },
            },
            ['question', 'options'],
          ),
        },
      },
      ['questions'],
    ),
  },
];

export const NATIVE_TOOLS_PROMPT = `
You can work directly in the user's project with the tools provided (paths are relative to the project root).
Read a file before editing it, and prefer edit_file over write_file for existing files.
When the task is done, reply normally without calling a tool and summarise what you changed.
Say that tests pass only if you ran them and saw them pass. Otherwise say they were not run.`;

/** A native tool call in the shape runTool takes: every argument as text, as the tag protocol gives them. */
export function fromToolUse(use: ToolUse): ToolCall {
  const args: Record<string, string> = {};
  for (const [key, value] of Object.entries(use.input)) {
    if (value === undefined || value === null) continue;
    args[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return { name: use.name, args };
}

/** One-line summary of a JSON schema's properties, e.g. `query (string, required), limit (number)`. */
function schemaSummary(schema: Record<string, unknown>): string {
  const props = (schema.properties ?? {}) as Record<string, { type?: unknown; description?: unknown; enum?: unknown }>;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const parts = Object.entries(props).map(([key, p]) => {
    const type = Array.isArray(p?.enum) ? p.enum.map((v) => JSON.stringify(v)).join('|') : Array.isArray(p?.type) ? p.type.join('|') : String(p?.type ?? 'any');
    const about = typeof p?.description === 'string' && p.description.trim() ? `: ${p.description.trim().replace(/\s+/g, ' ').slice(0, 100)}` : '';
    return `${key} (${type}${required.has(key) ? ', required' : ''})${about}`;
  });
  return parts.length ? parts.join('; ') : 'no arguments';
}

/** Describes the MCP tools for the text-tag protocol; empty when there are none. */
export function mcpToolsPrompt(tools: McpTool[] | undefined): string {
  if (!tools?.length) return '';
  const lines = tools.map((t) => {
    const about = t.description.replace(/\s+/g, ' ').slice(0, 300);
    return `- ${t.name}: ${about || '(no description)'}\n  Arguments: ${schemaSummary(t.inputSchema).slice(0, 1200)}`;
  });
  return `
MCP tools from the user's connected servers. Call them the same way, with the arguments as one JSON object in <arguments>:

<tool_call name="${tools[0].name}">
<arguments>
{"example": "value"}
</arguments>
</tool_call>

${lines.join('\n')}`;
}

/** MCP tools as native function-calling specs (name, description, JSON schema parameters). */
export function mcpToolSpecs(tools: McpTool[] | undefined): { name: string; description: string; parameters: Record<string, unknown> }[] {
  return (tools ?? []).map((t) => ({
    name: t.name,
    description: `${t.description || 'MCP tool'} (from the ${t.server} MCP server)`.slice(0, 1000),
    parameters: { type: 'object', properties: {}, ...t.inputSchema },
  }));
}

/**
 * Builds an MCP tool's arguments from a call: a JSON object in <arguments>, or one tag per argument
 * (values that are not strings in the schema are read as JSON when they parse).
 */
export function mcpArguments(tool: McpTool, args: Record<string, string>): Record<string, unknown> {
  if (typeof args.arguments === 'string' && Object.keys(args).length === 1) {
    const raw = args.arguments.trim();
    if (!raw) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('<arguments> must be one JSON object');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('<arguments> must be one JSON object');
    return parsed as Record<string, unknown>;
  }
  const props = (tool.inputSchema.properties ?? {}) as Record<string, { type?: unknown }>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (props[key]?.type === 'string') out[key] = value;
    else {
      try {
        out[key] = JSON.parse(value);
      } catch {
        out[key] = value;
      }
    }
  }
  return out;
}

/** Tools whose own name small models use as the tag. `search` is left out: it is also an HTML element. */
const BARE_TOOLS = ['read_file', 'list_files', 'edit_file', 'write_file', 'run_command', 'ask_user'];
const CALL = new RegExp(`<(?:tool_call\\s+name="([A-Za-z0-9_-]+)"\\s*|(${BARE_TOOLS.join('|')}))>([\\s\\S]*?)</(?:tool_call|\\2)>`, 'g');

/** Parses every complete tool_call block in a reply. */
export function parseToolCalls(text: string): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const m of text.matchAll(CALL)) {
    const args: Record<string, string> = {};
    for (const a of m[3].matchAll(/<([a-z_]+)>([\s\S]*?)<\/\1>/g)) {
      // One leading and one trailing newline belong to the tag layout, not the value.
      args[a[1]] = a[2].replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    }
    calls.push({ name: m[1] ?? m[2], args });
  }
  return calls;
}

/** Hides tool_call blocks from the streamed text while passing everything else through promptly. */
export class ToolTagFilter {
  private buffer = '';
  /** The tag that opened the block being hidden. */
  private inside = '';
  private thinking = false;
  private static readonly OPEN = ['<tool_call', ...BARE_TOOLS.map((name) => `<${name}>`)];
  private static readonly CLOSE = '</tool_call>';

  constructor(private readonly emit: (text: string) => void) {}

  push(chunk: string): void {
    this.buffer += chunk;
    for (;;) {
      if (this.inside) {
        const close = first(this.buffer, [ToolTagFilter.CLOSE, this.inside.replace('<', '</')]);
        if (!close) return;
        this.buffer = this.buffer.slice(close.at + close.tag.length);
        this.inside = '';
        continue;
      }
      if (this.thinking) {
        // Reasoning passes through untouched: a tool tag mentioned there must not swallow the answer.
        const close = this.buffer.indexOf('</think>');
        const upTo = close < 0 ? this.buffer.length - tailOf(this.buffer, '</think>') : close + '</think>'.length;
        if (upTo) this.emit(this.buffer.slice(0, upTo));
        this.buffer = this.buffer.slice(upTo);
        if (close < 0) return;
        this.thinking = false;
        continue;
      }
      const open = first(this.buffer, ToolTagFilter.OPEN);
      const start = open?.at ?? -1;
      const think = this.buffer.indexOf('<think>');
      if (think >= 0 && (start < 0 || think < start)) {
        const upTo = think + '<think>'.length;
        this.emit(this.buffer.slice(0, upTo));
        this.buffer = this.buffer.slice(upTo);
        this.thinking = true;
        continue;
      }
      if (open) {
        if (start) this.emit(this.buffer.slice(0, start));
        this.buffer = this.buffer.slice(start);
        this.inside = open.tag;
        continue;
      }
      // Keep back a tail that could be the start of either tag.
      const keep = Math.max(...ToolTagFilter.OPEN.map((tag) => tailOf(this.buffer, tag)), tailOf(this.buffer, '<think>'));
      const out = this.buffer.slice(0, this.buffer.length - keep);
      if (out) this.emit(out);
      this.buffer = this.buffer.slice(this.buffer.length - keep);
      return;
    }
  }

  flush(): void {
    // A cut-off call stays hidden; a tool name that never closes was only text.
    if (this.inside !== '<tool_call' && this.buffer) this.emit(this.buffer);
    this.buffer = '';
    this.inside = '';
    this.thinking = false;
  }
}

/** The earliest of `tags` in `text`. */
function first(text: string, tags: string[]): { at: number; tag: string } | undefined {
  let found: { at: number; tag: string } | undefined;
  for (const tag of tags) {
    const at = text.indexOf(tag);
    if (at >= 0 && (!found || at < found.at)) found = { at, tag };
  }
  return found;
}

/** Length of the longest tail of `text` that could be the start of `tag`. */
function tailOf(text: string, tag: string): number {
  for (let k = Math.min(tag.length - 1, text.length); k > 0; k--) if (text.endsWith(tag.slice(0, k))) return k;
  return 0;
}

/** The real location of `full`: the nearest folder or file that exists, with symlinks resolved, plus the rest of the path. */
function realLocation(full: string): string {
  let existing = full;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) return full;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  try {
    return path.join(realpathSync.native(existing), ...rest);
  } catch {
    return full;
  }
}

// Windows and macOS folders ignore case, so `.GIT` is the same folder as `.git`.
const isGitPath = (relPath: string) => /^\.git(\/|$)/i.test(relPath);
const within = (root: string, full: string) => full === root || full.startsWith(`${root}${path.sep}`);

function resolveIn(root: string, rel: string | undefined): { full: string; rel: string } {
  if (!rel?.trim()) throw new Error('Missing <path>');
  const full = path.resolve(root, rel.trim());
  if (!within(root, full)) throw new Error(`Path is outside the project: ${rel}`);
  const relPath = path.relative(root, full).replace(/\\/g, '/') || '.';
  if (isGitPath(relPath)) throw new Error('The .git folder is off limits');
  // A symlink inside the project must not lead the model to files outside it.
  const realRoot = realLocation(root);
  const real = realLocation(full);
  if (!within(realRoot, real)) throw new Error(`Path is outside the project (it goes through a link): ${rel}`);
  if (isGitPath(path.relative(realRoot, real).replace(/\\/g, '/'))) throw new Error('The .git folder is off limits');
  return { full, rel: relPath };
}

const cap = (text: string, max = MAX_OUTPUT) => (text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters cut)` : text);

function listFiles(root: string, dir: string, depth: number, out: string[]): void {
  if (out.length >= 300) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  for (const e of entries) {
    if (out.length >= 300) return;
    if (e.isDirectory() && SKIP_DIRS.has(e.name)) continue;
    const rel = path.relative(root, path.join(dir, e.name)).replace(/\\/g, '/');
    out.push(e.isDirectory() ? `${rel}/` : rel);
    if (e.isDirectory() && depth > 1) listFiles(root, path.join(dir, e.name), depth - 1, out);
  }
}

const MAX_TREE_CHARS = 4_000;

/** The project's files for the system prompt, so a small model does not guess paths. */
export function projectFiles(root: string): string {
  const files: string[] = [];
  listFiles(root, root, 2, files);
  if (!files.length) return '\nThe project folder is empty.';
  let text = '';
  for (const file of files) {
    if (text.length + file.length > MAX_TREE_CHARS) return `\nFiles in this project:${text}\n(and more; use list_files)`;
    text += `\n${file}`;
  }
  return `\nFiles in this project:${text}${files.length >= 300 ? '\n(and more; use list_files)' : ''}`;
}

function searchFiles(root: string, dir: string, needle: string, out: string[], seen = { files: 0 }): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= 60 || seen.files > 4000) return;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) searchFiles(root, full, needle, out, seen);
      continue;
    }
    if (!e.isFile()) continue;
    seen.files++;
    let text: string;
    try {
      if (statSync(full).size > 1_000_000) continue;
      text = readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue; // binary
    const rel = path.relative(root, full).replace(/\\/g, '/');
    text.split(/\r?\n/).forEach((line, i) => {
      if (out.length < 60 && line.toLowerCase().includes(needle)) out.push(`${rel}:${i + 1}: ${line.trim().slice(0, 200)}`);
    });
  }
}

function runShell(command: string, cwd: string, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return Promise.resolve('Stopped before it started.');
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true, ...OWN_GROUP });
    let output = '';
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > 200_000) output = output.slice(-100_000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const kill = () => killTree(child);
    signal?.addEventListener('abort', kill, { once: true });
    const timer = setTimeout(kill, 120_000);
    child.on('error', (error) => resolve(`Failed to start: ${error.message}`));
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      const tail = output.length > MAX_OUTPUT ? `… (earlier output cut)\n${output.slice(-MAX_OUTPUT)}` : output;
      resolve(`exit code ${code ?? 'killed'}\n${tail.trim()}`);
    });
  });
}

async function runMcpTool(tool: McpTool, call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = mcpArguments(tool, call.args);
  const label = `${tool.server} · ${tool.tool}`;
  if (!tool.readOnly) {
    if (ctx.permission === 'read') return { result: 'Refused: read-only mode allows only MCP tools that the server marks read-only.', summary: `${label} · refused (read-only)` };
    const ok = await ctx.approve({ tool: 'mcp', title: `Use ${label}`, detail: cap(JSON.stringify(args, null, 2), 4000) });
    if (!ok) return { result: 'The user declined this tool call.', summary: `${label} · declined` };
  }
  const result = await tool.call(args, ctx.signal);
  return { result, summary: `${label} · ${result.split('\n')[0].slice(0, 80)}` };
}

// Shell syntax that could chain a second command, substitute one, redirect output or expand a variable.
// A command with any of it is never remembered and never runs without asking.
const SHELL_SYNTAX = /[;&|`$<>()^%\r\n]/;

/** The rule "Always allow" would save for this command, or null when it is not safe to remember. */
export function commandPattern(command: string): string | null {
  const clean = command.trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > 200 || SHELL_SYNTAX.test(clean)) return null;
  return clean;
}

/** A command matches a saved pattern exactly, or the pattern followed by more arguments. */
export function matchesAllowed(patterns: readonly string[], command: string): boolean {
  const clean = commandPattern(command);
  return clean !== null && patterns.some((p) => clean === p || clean.startsWith(`${p} `));
}

/** Asks the user unless the permission level already allows the action. */
async function allowed(ctx: ToolContext, kind: 'edit' | 'command', title: string, detail: string): Promise<boolean> {
  if (ctx.permission === 'read') return false;
  if (ctx.permission === 'edit' && kind === 'edit') return true;
  if (kind === 'command' && ctx.commandAllowed?.(detail)) return true;
  const pattern = kind === 'command' ? commandPattern(detail) : null;
  return ctx.approve({ tool: kind === 'edit' ? 'edit' : 'command', title, detail: cap(detail, 4000), ...(pattern ? { pattern } : {}) });
}

export interface ToolOutcome {
  /** Fed back to the model. */
  result: string;
  /** One line for the chat transcript. */
  summary: string;
}

/** What an edit really changes, for the permission card: `- ` and `+ ` lines with a few unchanged ones around them. */
const changedLines = (before: string, after: string): string =>
  buildHunks(before, after)
    .map((h) => h.lines.map((l) => `${l.type === 'del' ? '-' : l.type === 'add' ? '+' : ' '} ${l.text}`).join('\n'))
    .join('\n  ⋯\n');

export async function runTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const root = path.resolve(ctx.workspaceDir);
  const a = call.args;
  switch (call.name) {
    case 'read_file': {
      const { full, rel } = resolveIn(root, a.path);
      if (!existsSync(full)) throw new Error(`No such file: ${rel}`);
      const lines = readFileSync(full, 'utf8').split(/\r?\n/);
      const start = Math.max(1, Number(a.start_line) || 1);
      const end = Math.min(lines.length, Number(a.end_line) || lines.length, start + MAX_READ_LINES - 1);
      const body = lines.slice(start - 1, end).map((l, i) => `${start + i}\t${l}`).join('\n');
      const more = end < lines.length ? `\n(${lines.length - end} more lines; ask with start_line=${end + 1})` : '';
      return { result: `${rel} lines ${start}-${end} of ${lines.length}\n${cap(body, 30_000)}${more}`, summary: `read_file ${rel}:${start}-${end}` };
    }
    case 'list_files': {
      const { full, rel } = resolveIn(root, a.path || '.');
      const out: string[] = [];
      listFiles(root, full, 2, out);
      return { result: out.join('\n') || '(empty)', summary: `list_files ${rel} · ${out.length} entries` };
    }
    case 'search': {
      const needle = (a.pattern ?? '').trim().toLowerCase();
      if (!needle) throw new Error('Missing <pattern>');
      const { full } = resolveIn(root, a.path || '.');
      const out: string[] = [];
      searchFiles(root, full, needle, out);
      return { result: out.join('\n') || 'No matches', summary: `search "${a.pattern}" · ${out.length} matches` };
    }
    case 'edit_file': {
      const { full, rel } = resolveIn(root, a.path);
      if (!existsSync(full)) throw new Error(`No such file: ${rel}. Use write_file to create it.`);
      if (!a.old) throw new Error('Missing <old>');
      const text = readFileSync(full, 'utf8');
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const oldText = a.old.replace(/\r?\n/g, eol);
      const newText = (a.new ?? '').replace(/\r?\n/g, eol);
      const count = text.split(oldText).length - 1;
      if (count !== 1) throw new Error(count ? `<old> appears ${count} times in ${rel}; include more surrounding lines` : `<old> was not found in ${rel}; read the file again`);
      if (!(await allowed(ctx, 'edit', `Edit ${rel}`, changedLines(text, text.replace(oldText, () => newText))))) {
        return { result: 'The user declined this edit.', summary: `edit_file ${rel} · declined` };
      }
      await ctx.beforeWrite(rel);
      ctx.signal?.throwIfAborted();
      atomicWriteFileSync(full, text.replace(oldText, () => newText), 0o644);
      return { result: `Edited ${rel}.`, summary: `edit_file ${rel}` };
    }
    case 'write_file': {
      const { full, rel } = resolveIn(root, a.path);
      const content = a.content ?? '';
      const existed = existsSync(full);
      if (!(await allowed(ctx, 'edit', `${existed ? 'Overwrite' : 'Create'} ${rel}`, existed ? changedLines(readFileSync(full, 'utf8'), content) : content))) {
        return { result: 'The user declined this write.', summary: `write_file ${rel} · declined` };
      }
      await ctx.beforeWrite(rel);
      ctx.signal?.throwIfAborted();
      mkdirSync(path.dirname(full), { recursive: true });
      atomicWriteFileSync(full, content, 0o644);
      return { result: `${existed ? 'Overwrote' : 'Created'} ${rel} (${content.split('\n').length} lines).`, summary: `write_file ${rel}` };
    }
    case 'run_command': {
      const command = (a.command ?? '').trim();
      if (!command || /[\r\n]/.test(command)) throw new Error('Give one command on one line in <command>');
      if (!(await allowed(ctx, 'command', 'Run a command', command))) {
        return { result: 'The user declined this command.', summary: `run_command · declined` };
      }
      const output = await runShell(command, root, ctx.signal);
      return { result: output, summary: `run_command ${command.slice(0, 80)} · ${output.split('\n')[0]}` };
    }
    case 'ask_user': {
      const questions = parseQuestions(a.questions);
      const answers = ctx.ask ? await ctx.ask(questions) : null;
      if (!answers) return { result: 'The user skipped the questions. Continue with your best judgement.', summary: 'You skipped the questions' };
      const lines = questions.map((q, i) => `${q.question}\n  → ${answers[i]?.length ? answers[i].join(', ') : '(no answer)'}`);
      // First line is the collapsed label; the rest shows when the block is expanded.
      const shown = questions.map((q, i) => `${q.header}: ${answers[i]?.length ? answers[i].join(', ') : '(no answer)'}`);
      return {
        result: `The user answered:\n${lines.join('\n')}`,
        summary: `You answered · ${shown.join(' · ').slice(0, 90)}\n${questions.map((q, i) => `${q.question}\n→ ${answers[i]?.length ? answers[i].join(', ') : '(no answer)'}`).join('\n\n')}`,
      };
    }
    default: {
      const mcp = ctx.mcpTools?.find((t) => t.name === call.name);
      if (mcp) return runMcpTool(mcp, call, ctx);
      throw new Error(`Unknown tool "${call.name}"`);
    }
  }
}
