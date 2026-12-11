// Connects the MCP servers saved in Settings > Plugins and offers their tools to the agent.
// A server is either a command (stdio, e.g. `npx -y @playwright/mcp`) or an http(s) URL
// (Streamable HTTP, falling back to the older SSE transport).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpServerSpec } from '../../src/types/ipc.js';

/** First start can download a package with npx, so allow a while. */
const CONNECT_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_MS = 120_000;
const MAX_TOOLS_PER_SERVER = 60;
const MAX_RESULT = 20_000;

export interface McpTool {
  /** Name the model uses: mcp__<server>__<tool>, at most 63 characters of [A-Za-z0-9_-] (Gemini's limit). */
  name: string;
  server: string;
  /** The tool's own name on its server. */
  tool: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The server says the tool only reads, so it runs without asking. */
  readOnly: boolean;
  call(args: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
}

interface Connection {
  key: string;
  name: string;
  client: Client;
  tools: McpTool[];
  stderr: string[];
  closed: boolean;
}

const safe = (text: string) => text.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'x';

export function exposedName(server: string, tool: string): string {
  const name = `mcp__${safe(server)}__${safe(tool)}`;
  return name.slice(0, 63); // Gemini allows 63; OpenAI and Anthropic 64
}

/**
 * Splits a command line into words, honouring "double" and 'single' quotes.
 * Leading NAME=value words become environment variables for the server.
 */
export function parseCommand(line: string): { command: string; args: string[]; env: Record<string, string> } {
  const words: string[] = [];
  let word = '';
  let quote: string | null = null;
  let started = false;
  for (const ch of line.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || word) words.push(word);
      word = '';
      started = false;
    } else {
      word += ch;
      started = true;
    }
  }
  if (quote) throw new Error('The command has an unclosed quote');
  if (started || word) words.push(word);
  const env: Record<string, string> = {};
  while (words.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
    const [k, ...v] = words.shift()!.split('=');
    env[k] = v.join('=');
  }
  if (!words.length) throw new Error('The command is empty');
  return { command: words[0], args: words.slice(1), env };
}

export const isUrl = (command: string) => /^https?:\/\//i.test(command.trim());

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} seconds`)), ms);
    }),
  ]);
}

/** Turns a tools/call result into text for the model. */
export function resultText(result: { content?: unknown; structuredContent?: unknown; isError?: boolean }): string {
  const parts: string[] = [];
  for (const item of Array.isArray(result.content) ? result.content : []) {
    const c = item as Record<string, unknown>;
    if (c.type === 'text' && typeof c.text === 'string') parts.push(c.text);
    else if (c.type === 'image' || c.type === 'audio') parts.push(`[${c.type} ${String(c.mimeType ?? '')}]`);
    else if (c.type === 'resource' && c.resource && typeof c.resource === 'object') {
      const r = c.resource as Record<string, unknown>;
      parts.push(typeof r.text === 'string' ? r.text : `[resource ${String(r.uri ?? '')}]`);
    } else if (c.type === 'resource_link') parts.push(`[resource ${String(c.uri ?? '')}]`);
  }
  if (!parts.length && result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent, null, 2));
  const text = parts.join('\n').trim() || '(no output)';
  return text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n… (${text.length - MAX_RESULT} more characters cut)` : text;
}

export class McpManager {
  private readonly connections = new Map<string, Promise<Connection>>();

  /**
   * Connects every server (reusing live connections) and returns their tools.
   * Servers no longer in the list are closed. A server that fails is reported, not thrown.
   */
  async prepare(specs: McpServerSpec[], cwd: string): Promise<{ tools: McpTool[]; errors: { name: string; message: string }[] }> {
    const wanted = new Map(specs.map((s) => [this.keyOf(s, cwd), s]));
    for (const key of [...this.connections.keys()]) if (!wanted.has(key)) void this.drop(key);
    const settled = await Promise.allSettled([...wanted].map(([key, spec]) => this.connect(key, spec, cwd)));
    const tools: McpTool[] = [];
    const errors: { name: string; message: string }[] = [];
    const taken = new Set<string>();
    settled.forEach((s, i) => {
      const spec = [...wanted.values()][i];
      if (s.status === 'rejected') return errors.push({ name: spec.name, message: s.reason instanceof Error ? s.reason.message : String(s.reason) });
      for (const tool of s.value.tools) {
        if (taken.has(tool.name)) continue; // two servers that clean to the same name: first wins
        taken.add(tool.name);
        tools.push(tool);
      }
    });
    return { tools, errors };
  }

  /** Connects one server on its own, for the Test button. */
  async check(spec: McpServerSpec, cwd: string): Promise<{ tools: { name: string; description: string }[] }> {
    const key = this.keyOf(spec, cwd);
    const connection = await this.connect(key, spec, cwd);
    return { tools: connection.tools.map((t) => ({ name: t.tool, description: t.description })) };
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled([...this.connections.keys()].map((key) => this.drop(key)));
  }

  private keyOf(spec: McpServerSpec, cwd: string): string {
    return JSON.stringify([spec.name, spec.command.trim(), isUrl(spec.command) ? '' : cwd]);
  }

  private async drop(key: string): Promise<void> {
    const pending = this.connections.get(key);
    this.connections.delete(key);
    try {
      const c = await pending;
      c && (c.closed = true);
      await c?.client.close();
    } catch {
      // It never connected, or is already gone.
    }
  }

  private connect(key: string, spec: McpServerSpec, cwd: string): Promise<Connection> {
    const existing = this.connections.get(key);
    if (existing) return existing;
    const pending = this.open(key, spec, cwd);
    this.connections.set(key, pending);
    // A failed connection is retried on the next message instead of being cached.
    pending.catch(() => {
      if (this.connections.get(key) === pending) this.connections.delete(key);
    });
    return pending;
  }

  private async open(key: string, spec: McpServerSpec, cwd: string): Promise<Connection> {
    const stderr: string[] = [];
    const client = new Client({ name: 'KrytoCode', version: '1.0.0' });
    const attempt = async (transport: Transport) => {
      try {
        await withTimeout(client.connect(transport), CONNECT_TIMEOUT_MS, `Starting ${spec.name}`);
      } catch (error) {
        await transport.close().catch(() => {});
        throw error;
      }
    };
    try {
      if (isUrl(spec.command)) {
        const url = new URL(spec.command.trim());
        try {
          await attempt(new StreamableHTTPClientTransport(url));
        } catch (error) {
          // Older servers only speak SSE; if that also fails, report the first error.
          try {
            await attempt(new SSEClientTransport(url));
          } catch {
            throw error;
          }
        }
      } else {
        const { command, args, env } = parseCommand(spec.command);
        const transport = new StdioClientTransport({ command, args, env, cwd, stderr: 'pipe' });
        transport.stderr?.on('data', (chunk: Buffer) => {
          stderr.push(...chunk.toString('utf8').split(/\r?\n/).filter(Boolean));
          stderr.splice(0, Math.max(0, stderr.length - 20));
        });
        await attempt(transport);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const tail = stderr.slice(-3).join(' / ');
      throw new Error(tail ? `${message} (${tail.slice(0, 400)})` : message);
    }

    const connection: Connection = { key, name: spec.name, client, tools: [], stderr, closed: false };
    client.onclose = () => {
      connection.closed = true;
      if (this.connections.has(key)) void this.connections.get(key)!.then((c) => c === connection && this.connections.delete(key));
    };
    const listed: { name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: { readOnlyHint?: boolean } }[] = [];
    let cursor: string | undefined;
    try {
      do {
        const page = await withTimeout(client.listTools(cursor ? { cursor } : undefined), CONNECT_TIMEOUT_MS, `Listing ${spec.name} tools`);
        listed.push(...(page.tools as typeof listed));
        cursor = page.nextCursor;
      } while (cursor && listed.length < MAX_TOOLS_PER_SERVER);
    } catch (error) {
      // The connection is not cached on failure, so close it here or the server process is left running.
      connection.closed = true;
      await client.close().catch(() => {});
      throw error;
    }

    connection.tools = listed.slice(0, MAX_TOOLS_PER_SERVER).map((t) => ({
      name: exposedName(spec.name, t.name),
      server: spec.name,
      tool: t.name,
      description: (t.description ?? '').trim(),
      inputSchema: t.inputSchema ?? { type: 'object' },
      readOnly: t.annotations?.readOnlyHint === true,
      call: async (args, signal) => {
        if (connection.closed) throw new Error(`${spec.name} stopped. Send your message again to restart it.`);
        const result = await client.callTool({ name: t.name, arguments: args }, undefined, { signal, timeout: CALL_TIMEOUT_MS });
        const text = resultText(result as Parameters<typeof resultText>[0]);
        if (result.isError) throw new Error(text);
        return text;
      },
    }));
    return connection;
  }
}
