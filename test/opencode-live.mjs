// Live proof: starts nothing itself; talks to a running `opencode serve` and streams one reply.
// Usage: node test/opencode-live.mjs <port> <password> [modelId]
const [port = '4096', password = '', wanted] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}`;
const headers = { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` };
const json = async (path, init) => {
  const res = await fetch(base + path, { headers, ...init });
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).data;
};

const models = (await json('/api/model?providerID=opencode')).filter((m) => m.enabled !== false && /-free$/.test(m.id));
console.log('free models:', models.map((m) => m.id).join(', '));
const candidates = wanted ? models.filter((m) => m.id === wanted) : models;

for (const model of candidates) {
  const session = await json('/api/session', { method: 'POST', body: JSON.stringify({ model: { id: model.id, providerID: 'opencode' } }) });
  const controller = new AbortController();
  const events = await fetch(`${base}/api/event`, { headers, signal: controller.signal });
  const reader = events.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let outcome = '';
  const done = (async () => {
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) return;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) continue;
        let ev;
        try { ev = JSON.parse(data); } catch { continue; }
        if (ev.data?.sessionID !== session.id) continue;
        if (ev.type === 'session.text.delta') text += ev.data.delta;
        else if (ev.type === 'session.execution.succeeded') return (outcome = 'ok');
        else if (ev.type === 'session.execution.failed' || ev.type === 'session.step.failed') return (outcome = `failed ${JSON.stringify(ev.data).slice(0, 300)}`);
      }
    }
  })();
  await new Promise((r) => setTimeout(r, 300));
  await json(`/api/session/${session.id}/prompt`, { method: 'POST', body: JSON.stringify({ text: 'Reply with just: KrytoCode backend is live!' }) });
  await Promise.race([done, new Promise((r) => setTimeout(() => ((outcome ||= 'timeout'), r()), 60_000))]);
  controller.abort();
  console.log(`[${model.id}] ${outcome} -> ${JSON.stringify(text)}`);
  if (outcome === 'ok' && text.trim()) process.exit(0);
}
process.exit(1);
