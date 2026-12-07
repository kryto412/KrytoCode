// A tiny MCP server for tests. Run directly, it speaks stdio; import makeServer() to serve it over HTTP.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { pathToFileURL } from 'node:url';

export function makeServer() {
  const server = new Server({ name: 'kc-test', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'echo',
        description: 'Repeats the text back.',
        inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'What to repeat' } }, required: ['text'] },
        annotations: { readOnlyHint: true },
      },
      {
        name: 'add',
        description: 'Adds two numbers.',
        inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] },
      },
      { name: 'fail', description: 'Always fails.', inputSchema: { type: 'object', properties: {} } },
    ],
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const a = params.arguments ?? {};
    if (params.name === 'echo') return { content: [{ type: 'text', text: `echo: ${a.text} (cwd ${process.cwd()}) (env ${process.env.KC_TEST_VAR ?? '-'})` }] };
    if (params.name === 'add') return { content: [{ type: 'text', text: `sum: ${Number(a.a) + Number(a.b)}` }] };
    return { content: [{ type: 'text', text: 'it broke' }], isError: true };
  });
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await makeServer().connect(new StdioServerTransport());
}
