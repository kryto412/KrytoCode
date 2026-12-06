// Smoke test of the packaged app over Chrome DevTools Protocol.
// Usage: start `release/win-unpacked/KrytoCode.exe --remote-debugging-port=9333`, then node test/exe-smoke.mjs
const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
const page = targets.find((t) => t.type === 'page' && !/quickAsk=1/.test(t.url));
if (!page) throw new Error('main window not found');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg.result);
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;

await send('Runtime.enable');
const body = await evaluate(`({ text: document.body.innerText.slice(0, 400), nodes: document.querySelectorAll('*').length, bg: getComputedStyle(document.body).backgroundColor })`);
console.log('RENDER:', JSON.stringify(body));

// Same IPC path the composer uses: window.krytocode.chat.send streams deltas back over chat:delta.
const chat = await evaluate(`(async () => {
  const models = await window.krytocode.models.list();
  const free = models.models.opencode ?? [];
  if (!free.length) return { error: 'no opencode models synced', errors: models.errors };
  let streamed = '';
  const off = window.krytocode.chat.onDelta((rid, t) => { if (rid === 'smoke') streamed += t; });
  try {
    await window.krytocode.chat.send('smoke', { provider: 'opencode', modelId: free[0].id, system: 'You are concise.', messages: [{ role: 'user', content: 'Reply with just: KrytoCode backend is live!' }] });
    return { model: free[0].id, streamed };
  } catch (e) {
    return { model: free[0].id, error: e.message, streamed };
  } finally { off(); }
})()`);
console.log('CHAT:', JSON.stringify(chat));
console.log('CONSOLE ERRORS:', JSON.stringify(errors));
ws.close();
