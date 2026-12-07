// Native tool calling: the agent loop with a scripted model, the text-tag fallback, and each provider's
// request and stream format (Anthropic, OpenAI-compatible, Gemini) through a fake fetch.
// Run after `tsc -p tsconfig.electron.json`: node test/agent-native.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Orchestrator } from '../dist-electron/electron/backend/orchestrator.js';
import { TOOL_SPECS } from '../dist-electron/electron/backend/agent.js';
import { streamChat, claudeThinkingStyle, claudeEffortLevels } from '../dist-electron/src/lib/llm.js';

const ws = mkdtempSync(path.join(tmpdir(), 'kc-native-'));
writeFileSync(path.join(ws, 'hello.txt'), 'hello world\nsecond line\n');

const makeOrchestrator = (complete) =>
  new Orchestrator(
    { data: { baseUrls: {}, agents: {}, routing: {}, skills: { enabled: false, dirs: [], pinned: [] } } },
    { get: () => 'key', has: () => true },
    { exhausted: () => false, record() {} },
    { of: () => [], ollamaRunning: false },
    complete,
  );

// 1. Native loop: tool calls arrive as data, results go back by id, approvals still apply.
{
  const script = [
    { text: 'Reading first.', toolUses: [{ id: 't1', name: 'read_file', input: { path: 'hello.txt', start_line: 1 } }], native: ['raw-1'] },
    {
      text: '',
      toolUses: [
        { id: 't2', name: 'edit_file', input: { path: 'hello.txt', old: 'hello world', new: 'hello KrytoCode' } },
        { id: 't3', name: 'run_command', input: { command: 'node -e "console.log(6*7)"' } },
        { id: 't4', name: 'write_file', input: {}, error: 'The tool arguments were cut off' },
      ],
    },
    { text: 'Done: changed hello.txt.' },
  ];
  const seen = [];
  let turn = 0;
  const complete = async (req) => {
    seen.push(req);
    const r = script[turn++];
    if (r.text) req.onDelta?.(r.text);
    return { usage: { input: 1, output: 1 }, ...r };
  };
  let streamed = '';
  const approvals = [];
  await makeOrchestrator(complete).agentChat(
    { provider: 'anthropic', modelId: 'claude-test', system: 'sys', messages: [{ role: 'user', content: 'Change hello' }] },
    { workspaceDir: ws, permission: 'ask', approve: async (r) => (approvals.push(r.title), true), beforeWrite: () => {} },
    (t) => (streamed += t),
  );
  assert.equal(turn, 3);
  assert.equal(readFileSync(path.join(ws, 'hello.txt'), 'utf8'), 'hello KrytoCode\nsecond line\n');
  assert.deepEqual(approvals, ['Edit hello.txt', 'Run a command']);
  assert.equal(seen[0].tools.length, TOOL_SPECS.length);
  assert.ok(!seen[0].system.includes('<tool_call'), 'native mode must not teach the tag protocol');
  assert.equal(seen[1].prompt, '');
  assert.deepEqual(seen[1].toolResults.map((r) => r.id), ['t1']);
  assert.match(seen[1].toolResults[0].content, /1\thello world/);
  assert.deepEqual(seen[1].history.at(-1).native, ['raw-1'], 'provider data goes back unchanged');
  assert.deepEqual(seen[2].toolResults.map((r) => [r.id, Boolean(r.isError)]), [['t2', false], ['t3', false], ['t4', true]]);
  assert.match(seen[2].toolResults[1].content, /42/);
  assert.match(streamed, /<tool>read_file hello\.txt:1-3<\/tool>/);
  assert.match(streamed, /<tool>write_file failed: The tool arguments were cut off<\/tool>/);
  assert.match(streamed, /Done: changed hello\.txt\./);
}

// 2. A model that rejects tools falls back to text tags, and stays there.
{
  writeFileSync(path.join(ws, 'c.txt'), 'c\n');
  const calls = [];
  const complete = async (req) => {
    calls.push(Boolean(req.tools));
    if (req.tools) throw new Error('OpenRouter returned HTTP 404. No endpoints found that support tool use.');
    const text = calls.filter((t) => !t).length === 1 ? '<tool_call name="read_file">\n<path>\nc.txt\n</path>\n</tool_call>' : 'ok';
    req.onDelta?.(text);
    return { text, usage: { input: 1, output: 1 } };
  };
  const orch = makeOrchestrator(complete);
  const ctx = { workspaceDir: ws, permission: 'read', approve: async () => true, beforeWrite: () => {} };
  const req = { provider: 'openrouter', modelId: 'm:free', system: 's', messages: [{ role: 'user', content: 'x' }] };
  let out = '';
  await orch.agentChat(req, ctx, (t) => (out += t));
  assert.deepEqual(calls, [true, false, false]);
  assert.match(out, /<tool>read_file c\.txt/);
  await orch.agentChat(req, ctx, () => {});
  assert.equal(calls.filter(Boolean).length, 1, 'tools are not retried on the same model');
}

// 3. Local providers keep the text protocol.
{
  let sawTools;
  const complete = async (req) => ((sawTools = req.tools), req.onDelta?.('hi'), { text: 'hi', usage: { input: 0, output: 0 } });
  await makeOrchestrator(complete).agentChat(
    { provider: 'ollama', modelId: 'qwen', system: 's', messages: [{ role: 'user', content: 'x' }] },
    { workspaceDir: ws, permission: 'read', approve: async () => true, beforeWrite: () => {} },
    () => {},
  );
  assert.equal(sawTools, undefined);
}

// 4. Wire formats through a fake fetch.
const sse = (events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const capture = (events) => {
  const bodies = [];
  return { bodies, fetch: async (_url, init) => (bodies.push(JSON.parse(init.body)), sse(events)) };
};
const tools = TOOL_SPECS;
const history = [
  { role: 'user', content: 'go' },
  { role: 'assistant', content: 'Reading.', toolUses: [{ id: 'call_1', name: 'read_file', input: { path: 'a.ts' } }] },
  { role: 'user', content: '', toolResults: [{ id: 'call_1', name: 'read_file', content: '1\tx', isError: false }] },
];

// Anthropic: thinking + text + tool_use blocks; input_json_delta is assembled; blocks go back as native.
{
  const f = capture([
    { type: 'message_start', message: { usage: { input_tokens: 10 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Editing.' } },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'edit_file', input: {} } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":"a.ts","old":"x",' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"new":"y"}' } },
    { type: 'message_delta', usage: { output_tokens: 5 } },
  ]);
  let shown = '';
  const r = await streamChat({ provider: 'anthropic', key: 'k', fetch: f.fetch, modelId: 'claude', system: 's', messages: history, tools, onDelta: (t) => (shown += t) });
  assert.equal(shown, 'Editing.');
  assert.deepEqual(r.toolUses, [{ id: 'toolu_1', name: 'edit_file', input: { path: 'a.ts', old: 'x', new: 'y' } }]);
  assert.deepEqual(r.native.map((b) => b.type), ['thinking', 'text', 'tool_use']);
  assert.equal(r.native[0].signature, 'sig');
  assert.deepEqual(r.native[2].input, { path: 'a.ts', old: 'x', new: 'y' });
  const body = f.bodies[0];
  assert.equal(body.tools[0].name, 'read_file');
  assert.ok(body.tools[0].input_schema.properties.path);
  assert.deepEqual(body.messages[1].content.map((b) => b.type), ['text', 'tool_use']);
  assert.deepEqual(body.messages[2].content, [{ type: 'tool_result', tool_use_id: 'call_1', content: '1\tx' }]);
}

// OpenAI-compatible: streamed tool_calls by index; tool results as role "tool".
{
  const f = capture([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_9', function: { name: 'search', arguments: '{"pat' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'tern":"foo"}' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_10', function: { name: 'list_files', arguments: '' } }] } }] },
    { choices: [], usage: { prompt_tokens: 3, completion_tokens: 4 } },
  ]);
  const r = await streamChat({ provider: 'openai', key: 'k', fetch: f.fetch, modelId: 'gpt', system: 's', messages: history, tools });
  assert.equal(r.text, '');
  assert.deepEqual(r.toolUses, [
    { id: 'call_9', name: 'search', input: { pattern: 'foo' } },
    { id: 'call_10', name: 'list_files', input: {} },
  ]);
  const msgs = f.bodies[0].messages;
  assert.equal(f.bodies[0].tools[0].type, 'function');
  assert.equal(msgs[0].role, 'system');
  assert.equal(msgs[2].tool_calls[0].function.arguments, '{"path":"a.ts"}');
  assert.deepEqual(msgs[3], { role: 'tool', tool_call_id: 'call_1', content: '1\tx' });
  assert.equal(msgs.length, 4, 'no empty user message after tool results');
}

// Gemini: functionCall parts with thoughtSignature come back as native parts.
{
  const f = capture([
    { candidates: [{ content: { parts: [{ text: 'Let me ' }] } }] },
    { candidates: [{ content: { parts: [{ text: 'look.' }] } }] },
    { candidates: [{ content: { parts: [{ functionCall: { name: 'read_file', args: { path: 'b.ts' } }, thoughtSignature: 'ts' }] } }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 } },
  ]);
  const r = await streamChat({ provider: 'google', key: 'k', fetch: f.fetch, modelId: 'gemini', system: 's', messages: history, tools });
  assert.equal(r.text, 'Let me look.');
  assert.equal(r.toolUses[0].name, 'read_file');
  assert.deepEqual(r.toolUses[0].input, { path: 'b.ts' });
  assert.deepEqual(r.native, [{ text: 'Let me look.' }, { functionCall: { name: 'read_file', args: { path: 'b.ts' } }, thoughtSignature: 'ts' }]);
  const body = f.bodies[0];
  assert.equal(body.tools[0].functionDeclarations.length, TOOL_SPECS.length);
  assert.deepEqual(body.contents[1].parts[1], { functionCall: { name: 'read_file', args: { path: 'a.ts' } } });
  assert.deepEqual(body.contents[2].parts, [{ functionResponse: { id: 'call_1', name: 'read_file', response: { result: '1\tx' } } }]);
}

// Claude effort: budget_tokens only for Claude 4.5 and older; 4.6+ (and Claude 5, Fable) get adaptive thinking + output_config.effort.
{
  for (const id of ['claude-3-7-sonnet-20250219', 'claude-sonnet-4-20250514', 'claude-opus-4-1', 'claude-opus-4-5-20251101', 'claude-haiku-4-5', 'anthropic/claude-sonnet-4.5']) {
    assert.equal(claudeThinkingStyle(id), 'budget', id);
  }
  for (const id of ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'anthropic/claude-opus-4.8', 'claude-next']) {
    assert.equal(claudeThinkingStyle(id), 'adaptive', id);
  }
  assert.ok(!claudeEffortLevels('claude-sonnet-4-6').includes('xhigh'));
  assert.ok(claudeEffortLevels('claude-opus-5-5').includes('xhigh'));
  const bodyFor = async (modelId, effort, withTools = false) => {
    const f = capture([
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
    ]);
    await streamChat({ provider: 'anthropic', key: 'k', fetch: f.fetch, modelId, system: 's', messages: [{ role: 'user', content: 'hi' }], effort, ...(withTools ? { tools } : {}) });
    return f.bodies[0];
  };
  let b = await bodyFor('claude-opus-5-5', 'high');
  assert.deepEqual(b.thinking, { type: 'adaptive' });
  assert.deepEqual(b.output_config, { effort: 'high' });
  assert.equal(b.max_tokens, 32000);
  b = await bodyFor('claude-opus-5-5', 'max');
  assert.equal(b.max_tokens, 64000);
  b = await bodyFor('claude-opus-5-5', 'auto');
  assert.equal(b.thinking, undefined);
  assert.equal(b.output_config, undefined);
  assert.ok(b.max_tokens >= 32000, 'Claude 5 thinks by default, so it needs room');
  b = await bodyFor('claude-sonnet-4-6', 'xhigh');
  assert.deepEqual(b.output_config, { effort: 'max' }, 'xhigh falls back to max where the model lacks it');
  b = await bodyFor('claude-haiku-4-5', 'medium', true);
  assert.deepEqual(b.thinking, { type: 'enabled', budget_tokens: 8192 });
  assert.equal(b.output_config, undefined);
  assert.equal(b.max_tokens, 32000);
  b = await bodyFor('claude-opus-4-5', undefined);
  assert.equal(b.thinking, undefined);
  assert.equal(b.max_tokens, 4096);
}

console.log('agent native tools: all assertions passed');
