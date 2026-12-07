// MCP servers in the agent loop: a stdio server and an HTTP server, with the approval rules.
// Run after `tsc -p tsconfig.electron.json`: node test/mcp-tools.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { McpManager, exposedName, parseCommand } from '../dist-electron/electron/backend/mcp.js';
import { mcpArguments, mcpToolSpecs } from '../dist-electron/electron/backend/agent.js';
import { Orchestrator } from '../dist-electron/electron/backend/orchestrator.js';
import { makeServer } from './fixtures/mcp-server.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'mcp-server.mjs');
const ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'kc-mcp-')));

// Command parsing.
assert.deepEqual(parseCommand(`A=1 B="x y" npx -y "my server" 'q'`), { command: 'npx', args: ['-y', 'my server', 'q'], env: { A: '1', B: 'x y' } });
assert.throws(() => parseCommand('npx "open'), /unclosed quote/);
assert.equal(exposedName('My Server!', 'get.thing'), 'mcp__My_Server__get_thing');
assert.ok(exposedName('s'.repeat(80), 't').length <= 63);

// An HTTP server (stateless Streamable HTTP).
const http = createServer(async (req, res) => {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => void transport.close());
  await makeServer().connect(transport);
  await transport.handleRequest(req, res);
});
await new Promise((r) => http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${http.address().port}/mcp`;

const mcp = new McpManager();
const servers = [
  { name: 'local', command: `KC_TEST_VAR=hi "${process.execPath}" "${fixture}"` },
  { name: 'remote', command: url },
  { name: 'broken', command: `"${process.execPath}" -e "process.exit(3)"` },
];
const { tools, errors } = await mcp.prepare(servers, ws);
assert.deepEqual(tools.map((t) => t.name).sort(), ['mcp__local__add', 'mcp__local__echo', 'mcp__local__fail', 'mcp__remote__add', 'mcp__remote__echo', 'mcp__remote__fail']);
assert.equal(errors.length, 1);
assert.equal(errors[0].name, 'broken');
assert.equal(tools.find((t) => t.name === 'mcp__local__echo').readOnly, true);
assert.equal(tools.find((t) => t.name === 'mcp__local__add').readOnly, false);

// Native function calling: specs carry the schema, and stringified native arguments are read back as JSON.
const spec = mcpToolSpecs(tools).find((t) => t.name === 'mcp__local__add');
assert.deepEqual(spec.parameters.required, ['a', 'b']);
assert.match(spec.description, /from the local MCP server/);
assert.deepEqual(mcpArguments(tools.find((t) => t.name === 'mcp__local__add'), { a: '2', b: '3' }), { a: 2, b: 3 });
assert.deepEqual(mcpArguments(tools.find((t) => t.name === 'mcp__local__echo'), { text: '42' }), { text: '42' });

// Connections are reused.
const again = await mcp.prepare(servers.slice(0, 2), ws);
assert.equal(again.tools.find((t) => t.name === 'mcp__local__echo'), tools.find((t) => t.name === 'mcp__local__echo'));

// The agent loop: tags in, tool results back, approval only for tools that are not read-only.
const script = [
  'Echo first.\n<tool_call name="mcp__local__echo">\n<arguments>\n{"text": "ping"}\n</arguments>\n</tool_call>',
  '<tool_call name="mcp__remote__add">\n<a>\n2\n</a>\n<b>\n40\n</b>\n</tool_call>',
  '<tool_call name="mcp__local__fail">\n<arguments>\n{}\n</arguments>\n</tool_call>',
  'All done.',
];
let turn = 0;
const prompts = [];
const systems = [];
const fakeComplete = async ({ prompt, system, onDelta }) => {
  prompts.push(prompt);
  systems.push(system);
  const text = script[turn++];
  for (let i = 0; i < text.length; i += 5) onDelta?.(text.slice(i, i + 5));
  return { text, usage: { input: 1, output: 1 } };
};
const orchestrator = new Orchestrator(
  { data: { baseUrls: {}, agents: {}, routing: {}, skills: { enabled: false, dirs: [], pinned: [] } } },
  { get: () => null, has: () => false },
  { exhausted: () => false, record() {} },
  { of: () => [], ollamaRunning: false },
  fakeComplete,
);
const asked = [];
let streamed = '';
await orchestrator.agentChat(
  { provider: 'opencode', modelId: 'fake', system: 'test', messages: [{ role: 'user', content: 'use the tools' }] },
  { workspaceDir: ws, permission: 'edit', mcpTools: again.tools, approve: async (r) => (asked.push(r), true), beforeWrite() {} },
  (t) => (streamed += t),
);
assert.equal(turn, script.length);
assert.match(systems[0], /mcp__local__echo: Repeats the text back\./);
assert.match(systems[0], /text \(string, required\): What to repeat/);
assert.match(prompts[1], /echo: ping/);
assert.ok(prompts[1].includes(`cwd ${ws}`), 'stdio servers run in the project folder');
assert.match(prompts[1], /env hi/);
assert.match(prompts[2], /sum: 42/);
assert.match(prompts[3], /error="true"[\s\S]*it broke/);
assert.deepEqual(asked.map((r) => [r.tool, r.title]), [['mcp', 'Use remote · add'], ['mcp', 'Use local · fail']]);
assert.match(asked[0].detail, /"a": 2/);
assert.ok(!streamed.includes('<tool_call'));
assert.match(streamed, /<tool>local · echo · echo: ping/);

// Read-only mode: read-only tools still run, others are refused without asking.
turn = 0;
script.splice(0, script.length, '<tool_call name="mcp__local__echo">\n<arguments>\n{"text":"x"}\n</arguments>\n</tool_call>\n<tool_call name="mcp__local__add">\n<arguments>\n{"a":1,"b":1}\n</arguments>\n</tool_call>', 'ok');
asked.length = 0;
prompts.length = 0;
await orchestrator.agentChat(
  { provider: 'opencode', modelId: 'fake', system: 't', messages: [{ role: 'user', content: 'x' }] },
  { workspaceDir: ws, permission: 'read', mcpTools: again.tools, approve: async (r) => (asked.push(r), true), beforeWrite() {} },
  () => {},
);
assert.equal(asked.length, 0);
assert.match(prompts[1], /echo: x/);
assert.match(prompts[1], /Refused: read-only mode/);

// Native function calling: MCP tools are offered as specs and called with structured input.
{
  const script = [
    { text: '', toolUses: [{ id: 'n1', name: 'mcp__remote__add', input: { a: 5, b: 6 } }] },
    { text: 'Native done.' },
  ];
  const seen = [];
  let t = 0;
  const complete = async (req) => (seen.push(req), { usage: { input: 1, output: 1 }, ...script[t++] });
  const nativeOrch = new Orchestrator(
    { data: { baseUrls: {}, agents: {}, routing: {}, skills: { enabled: false, dirs: [], pinned: [] } } },
    { get: () => 'key', has: () => true },
    { exhausted: () => false, record() {} },
    { of: () => [], ollamaRunning: false },
    complete,
  );
  const nativeAsked = [];
  await nativeOrch.agentChat(
    { provider: 'anthropic', modelId: 'claude-test', system: 's', messages: [{ role: 'user', content: 'add' }] },
    { workspaceDir: ws, permission: 'ask', mcpTools: again.tools, approve: async (r) => (nativeAsked.push(r.title), true), beforeWrite() {} },
    () => {},
  );
  assert.equal(t, 2);
  assert.ok(seen[0].tools.some((x) => x.name === 'mcp__remote__add' && x.parameters.required.includes('a')));
  assert.equal(seen[1].toolResults[0].content, 'sum: 11');
  assert.deepEqual(nativeAsked, ['Use remote · add']);
}

// Check (the Test button) lists tools; a server that dropped is reconnected next time.
const checked = await mcp.check(servers[0], ws);
assert.deepEqual(checked.tools.map((t) => t.name), ['echo', 'add', 'fail']);

await mcp.closeAll();
await assert.rejects(() => again.tools[0].call({ text: 'late' }), /stopped|closed|Not connected/i);
const reopened = await mcp.prepare(servers.slice(0, 1), ws);
assert.equal(reopened.tools.length, 3);
await mcp.closeAll();
http.close();
console.log('mcp tools: all assertions passed');
