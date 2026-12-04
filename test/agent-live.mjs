// Live agent run against a real free OpenCode model in a throwaway workspace.
// Run after `tsc -p tsconfig.electron.json`: node test/agent-live.mjs
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OpenCodeBackend } from '../dist-electron/electron/backend/opencode.js';
import { Orchestrator } from '../dist-electron/electron/backend/orchestrator.js';

const ws = mkdtempSync(path.join(tmpdir(), 'kc-agent-live-'));
writeFileSync(path.join(ws, 'greet.js'), "export const greet = (name) => 'Hi ' + name;\n");
const backend = new OpenCodeBackend(path.join(tmpdir(), 'krytocode-opencode-test'));
let code = 1;
try {
  const [model] = await backend.models();
  const orchestrator = new Orchestrator(
    { data: { baseUrls: {}, agents: {}, routing: {}, skills: { enabled: false, dirs: [], pinned: [] } } },
    { get: () => null, has: () => false },
    { exhausted: () => false, record() {} },
    { of: () => [], ollamaRunning: false },
    (req) => backend.complete(req),
  );
  let streamed = '';
  await orchestrator.agentChat(
    {
      provider: 'opencode',
      modelId: model.id,
      system: 'You are a careful coding agent.',
      messages: [{ role: 'user', content: "In greet.js change the greeting from 'Hi ' to 'Hello, '. Use the tools." }],
    },
    { workspaceDir: ws, permission: 'edit', approve: async () => true, beforeWrite: () => {} },
    (t) => (streamed += t),
  );
  const after = readFileSync(path.join(ws, 'greet.js'), 'utf8');
  console.log('--- streamed ---\n' + streamed + '\n--- greet.js ---\n' + after);
  code = after.includes('Hello, ') ? 0 : 1;
} catch (error) {
  console.log('LIVE RUN FAILED:', error.message);
} finally {
  backend.stop();
}
process.exit(code);
