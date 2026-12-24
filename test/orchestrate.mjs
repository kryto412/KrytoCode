// The Orchestrator pipeline with fake models: plan, advisor check, work, final check, and the fallbacks. Offline.
// Run after `tsc -p tsconfig.electron.json`: node test/orchestrate.mjs
import assert from 'node:assert/strict';
import { ADVISOR_PLAN_SYSTEM, ADVISOR_REVIEW_SYSTEM, PLANNER_SYSTEM, runOrchestrated } from '../dist-electron/electron/backend/orchestrate.js';
import { roleCandidates, rolePlan, strength } from '../src/lib/orchestratorRoles.ts';
import { onThisComputer } from '../src/lib/roles.ts';

const ref = (modelId) => ({ provider: 'openrouter', modelId });
const plan = { planner: [ref('p1'), ref('p2')], advisor: [ref('adv')], reader: [ref('fast')], workers: [ref('w2')] };

/** Fake models: `script` maps a model id to what it does for each kind of call. */
function setup(script) {
  const calls = [];
  const deps = {
    ask: async (r, system, prompt, history, onDelta) => {
      const kind = system === PLANNER_SYSTEM ? 'plan' : system === ADVISOR_PLAN_SYSTEM ? 'check' : system === ADVISOR_REVIEW_SYSTEM ? 'review' : 'other';
      calls.push(`${kind}:${r.modelId}`);
      const out = script[`${kind}:${r.modelId}`];
      if (out instanceof Error) throw out;
      if (out === undefined) throw new Error(`no script for ${kind}:${r.modelId}`);
      onDelta?.(out);
      return out;
    },
    work: async (r, system, onDelta) => {
      calls.push(`work:${r.modelId}`);
      const out = script[`work:${r.modelId}`];
      if (out instanceof Error) throw out;
      if (out === undefined) throw new Error(`no script for work:${r.modelId}`);
      deps.lastSystem = system;
      onDelta(out);
    },
  };
  return { calls, deps };
}

const run = async (script, extra = {}) => {
  const { calls, deps } = setup(script);
  let text = '';
  let error;
  try {
    await runOrchestrated({ messages: [{ role: 'user', content: 'Add a login page' }], system: 'base', plan, primary: ref('main'), onDelta: (d) => (text += d), ...extra }, deps);
  } catch (e) {
    error = e;
  }
  return { calls, text, error, system: deps.lastSystem };
};

// 1. Normal work: plan, advisor check, worker, final review.
{
  const r = await run({ 'plan:p1': 'KIND: work\n1. Make the form', 'check:adv': 'Also validate the email.', 'work:main': 'Here is the page.', 'review:adv': 'OK' });
  assert.deepEqual(r.calls, ['plan:p1', 'check:adv', 'work:main', 'review:adv']);
  assert.match(r.text, /^<tool>Orchestrator: planner p1, advisor adv, worker main<\/tool>/);
  assert.match(r.text, /<think>Plan \(p1\):\nKIND: work\n1\. Make the form\n\nAdvisor \(adv\):\nAlso validate the email\.<\/think>/);
  assert.match(r.system, /Plan from the planner:\n1\. Make the form/);
  assert.match(r.system, /Advisor corrections to apply:\nAlso validate the email\./);
  assert.match(r.text, /Advisor \(adv\) checked the answer: no problems found/);
}

// 2. Read-only: the reader answers and there is no final review.
{
  const r = await run({ 'plan:p1': 'KIND: read\n1. Explain', 'check:adv': 'OK', 'work:fast': 'It works like this.' });
  assert.deepEqual(r.calls, ['plan:p1', 'check:adv', 'work:fast']);
  assert.doesNotMatch(r.system, /Advisor corrections/);
}

// 3. A failing planner falls through to the next; review notes are shown.
{
  const r = await run({ 'plan:p1': new Error('HTTP 429'), 'plan:p2': 'KIND: work\n1. Do it', 'check:adv': 'OK', 'work:main': 'Done.', 'review:adv': 'The email check is missing.' });
  assert.deepEqual(r.calls, ['plan:p1', 'plan:p2', 'check:adv', 'work:main', 'review:adv']);
  assert.match(r.text, /\*\*Advisor review\*\* \(adv\):\nThe email check is missing\./);
}

// 4. Two failed workers: the advisor takes over and does not review itself.
{
  const r = await run({ 'plan:p1': 'KIND: work\n1. Do it', 'check:adv': 'OK', 'work:main': new Error('HTTP 503'), 'work:w2': new Error('timeout'), 'work:adv': 'Done by the advisor.' });
  assert.deepEqual(r.calls, ['plan:p1', 'check:adv', 'work:main', 'work:w2', 'work:adv']);
  assert.match(r.text, /Work failed twice; the advisor \(adv\) takes over/);
  assert.match(r.text, /Done by the advisor\.$/);
}

// 5. No planner works: no plan and no plan check, but the work still runs.
{
  const r = await run({ 'plan:p1': new Error('down'), 'plan:p2': new Error('down'), 'work:main': 'Done.', 'review:adv': 'OK' });
  assert.deepEqual(r.calls, ['plan:p1', 'plan:p2', 'work:main', 'review:adv']);
  assert.match(r.text, /Planner unavailable; working without a plan\./);
}

// 6. Everything fails: one error listing each model.
{
  const r = await run({ 'plan:p1': 'KIND: work\n1. x', 'check:adv': 'OK', 'work:main': new Error('a'), 'work:w2': new Error('b'), 'work:adv': new Error('c') });
  assert.match(r.error?.message ?? '', /Every model failed\.[\s\S]*main: a[\s\S]*w2: b[\s\S]*adv: c/);
}

// 7. A stop during planning ends quietly before any work.
{
  const controller = new AbortController();
  const { calls, deps } = setup({ 'work:main': 'never' });
  deps.ask = async () => {
    controller.abort();
    throw new Error('aborted');
  };
  let text = '';
  await runOrchestrated({ messages: [{ role: 'user', content: 'x' }], system: '', plan, primary: ref('main'), signal: controller.signal, onDelta: (d) => (text += d) }, deps);
  assert.ok(!calls.includes('work:main'));
}

// Roles: Auto skips resting and paid models; the pinned model leads; the advisor avoids the worker.
{
  const m = (id, tier = 'free', status) => ({ id: `x:${id}`, modelId: id, tier, health: status ? { status } : undefined });
  const models = [m('gemini-flash-lite'), m('deepseek-r1'), m('claude-opus-5', 'paid'), m('qwen3-235b', 'free', 'down'), m('llama-3.3-70b')];
  assert.ok(strength('deepseek-r1') > strength('llama-3.3-70b') && strength('llama-3.3-70b') > strength('gemini-flash-lite'));
  assert.deepEqual(roleCandidates('advisor', models, { allowPaid: false }).map((x) => x.modelId), ['deepseek-r1', 'llama-3.3-70b', 'gemini-flash-lite']);
  assert.equal(roleCandidates('advisor', models, { allowPaid: true })[0].modelId, 'claude-opus-5');
  assert.equal(roleCandidates('advisor', models, { allowPaid: false, avoid: 'x:deepseek-r1' })[0].modelId, 'llama-3.3-70b');
  assert.equal(roleCandidates('reader', models, { allowPaid: false })[0].modelId, 'gemini-flash-lite');
  assert.equal(roleCandidates('planner', models, { allowPaid: false, pinned: 'x:qwen3-235b' })[0].modelId, 'qwen3-235b');
}

// Beside a worker on this computer, Auto never picks an online model for any role; only the user's own pick goes online.
{
  const local = { id: 'lmstudio:small', modelId: 'small', tier: 'local' };
  const cloud = { id: 'ollama:big:cloud', modelId: 'big:cloud', tier: 'local' };
  const online = { id: 'kilo:opus', modelId: 'opus', tier: 'free' };
  const all = [online, cloud, local];
  const here = (m) => onThisComputer(m);
  const auto = rolePlan(all, local, { roles: {}, allowPaid: true, onThisComputer: here });
  assert.deepEqual(auto, { planner: [local], advisor: [local], reader: [local], workers: [] });
  const picked = rolePlan(all, local, { roles: { advisor: online.id }, allowPaid: false, onThisComputer: here });
  assert.deepEqual(picked.advisor, [online, local]);
  assert.deepEqual([...picked.planner, ...picked.reader], [local, local], 'a pick for one role does not open the others');
  assert.equal(rolePlan(all, online, { roles: {}, allowPaid: false, onThisComputer: here }).planner[0], online);
}

console.log('orchestrate: all assertions passed');
