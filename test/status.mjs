// What the mark beside a task says, when it was last worked on, and the move to the quiet look. Offline.
// Run: node test/status.mjs
import assert from 'node:assert/strict';
import { adoptNewLook } from '../src/lib/look.ts';
import { ageText } from '../src/lib/schedule.ts';
import { taskState } from '../src/lib/status.ts';

const ask = (id, text = 'Fix it') => ({ id, from: 'user', text });
const reply = (id, checkpoint, text = 'Done.') => ({ id, from: 'agent', text, ...(checkpoint && { checkpoint: { workspaceDir: 'C:/shop', filesCount: 1, ...checkpoint } }) });
const state = (messages, status = 'done', now = {}) => taskState({ id: 't', folder: 'Chats', title: 'Task', status }, messages, now);

assert.equal(state([ask(1), reply(2, { kept: true }), ask(3), reply(4, {})], 'review'), 'turn');
assert.equal(state([ask(1), reply(2, { kept: true }), ask(3), reply(4, { reverted: true })]), 'quiet', 'the last change was undone');
assert.equal(state([ask(1), reply(2)]), 'quiet');
assert.equal(state([ask(1), reply(2, undefined, '')], 'working', { workingId: 't' }), 'working');
assert.equal(state([ask(1), reply(2, undefined, '')], 'working', { workingId: 't', needsYouId: 't' }), 'turn', 'a task that asks something is your turn');
assert.equal(state([reply(2, { kept: true }), ask(3), reply(4)]), 'kept', 'a question after a kept change does not hide it');
assert.equal(state([ask(1), { ...reply(2), error: true, text: 'HTTP 500' }]), 'bad');
assert.equal(state([ask(1), { ...reply(2), error: true, text: 'Stopped.' }]), 'quiet', 'you stopped it yourself');
assert.equal(state(undefined), 'quiet');

// How long ago, short enough to sit beside a task's name.
const MIN = 60_000;
assert.deepEqual([-5, 0, 1, 59, 60, 23 * 60, 24 * 60, 6 * 1440, 7 * 1440, 30 * 1440].map((m) => ageText(0, m * MIN)), ['now', 'now', '1m', '59m', '1h', '23h', '1d', '6d', '1w', '4w']);

// Old defaults move to the quiet look once; a theme picked by hand, also later, stays.
const store = (theme, look) => {
  const data = { ...(theme && { 'kryto.prefs': JSON.stringify({ theme, accent: '' }) }), ...(look && { 'kryto.look': look }) };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) };
};
const after = (s) => (adoptNewLook(s), JSON.parse(s.data['kryto.prefs'] ?? '{}').theme);
assert.equal(after(store('obsidian')), 'quiet');
assert.equal(after(store('samarkand', '2')), 'quiet');
assert.equal(after(store('samarkand-light', '2')), 'quiet-light');
assert.equal(after(store('obsidian', '2')), 'obsidian', 'chosen by hand after the last change of look');
assert.equal(after(store('nord')), 'nord');
assert.equal(after(store()), undefined);
const again = store('obsidian');
after(again);
again.setItem('kryto.prefs', JSON.stringify({ theme: 'obsidian' }));
assert.equal(after(again), 'obsidian', 'going back is respected');
const broken = store();
broken.data['kryto.prefs'] = '{ broken';
adoptNewLook(broken);
console.log('status: all assertions passed');
