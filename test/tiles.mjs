// The tile wall: which changes become tiles, what a task's star shows, and the new default look. Offline.
// Run: node test/tiles.mjs
import assert from 'node:assert/strict';
import { adoptNewLook } from '../src/lib/look.ts';
import { crossPath, seedOf, starPath, taskStar, visibleTiles, wallTiles } from '../src/lib/tiles.ts';

const ask = (id, text = 'Fix it') => ({ id, from: 'user', text });
const reply = (id, checkpoint, text = 'Done.') => ({ id, from: 'agent', text, ...(checkpoint && { checkpoint: { workspaceDir: 'C:/shop', filesCount: 1, ...checkpoint } }) });
const task = (id, status, more = {}) => ({ id, folder: 'Chats', title: `Task ${id}`, status, ...more });

const threads = [task('b', 'review'), task('a', 'done'), task('w', 'working'), task('talk', 'done')];
const messages = {
  a: [ask(1), reply(2, { kept: true }), ask(5), reply(6, { kept: true }), ask(9), reply(10, { reverted: true })],
  b: [ask(3), reply(4, { kept: true }), ask(7), reply(8, {})],
  w: [ask(11), reply(12, undefined, '')],
  talk: [ask(13), reply(14)],
};
const brief = (tiles) => tiles.map((t) => `${t.state}:${t.threadId}:${t.messageId}`);
assert.deepEqual(brief(wallTiles(threads, messages, { workingId: 'w' })), ['kept:a:2', 'kept:b:4', 'kept:a:6', 'turn:b:8', 'working:w:12'], 'kept in the order they were made, then what waits, then what is running');
assert.deepEqual(brief(wallTiles(threads, messages, { workingId: 'w', needsYouId: 'w' })).at(-1), 'turn:w:12', 'a task that asks something is your turn');
assert.deepEqual(brief(wallTiles(threads, messages, {})).length, 4, 'nothing runs');
assert.deepEqual(wallTiles([], {}, {}), []);
// Copying a chat copies its replies; the change was still made once.
const copied = [...threads, task('fork', 'done', { forkedFrom: { id: 'a', title: 'Task a' } })];
const withCopy = { ...messages, fork: [ask(20), reply(21, { kept: true }), ask(22), reply(23, { kept: true }, 'Something new.')] };
assert.deepEqual(brief(wallTiles(copied, withCopy, {})).filter((t) => t.includes('fork')), ['kept:fork:23']);

const star = (id, now = {}) => taskStar(threads.find((t) => t.id === id) ?? task(id), messages[id], now).state;
assert.equal(star('b'), 'turn');
assert.equal(star('a'), 'quiet', 'the last change was undone');
assert.equal(star('talk'), 'quiet');
assert.equal(star('w', { workingId: 'w' }), 'working');
assert.equal(star('w', { workingId: 'w', needsYouId: 'w' }), 'turn');
assert.equal(taskStar(task('k', 'done'), [reply(2, { kept: true }), ask(3), reply(4)], {}).state, 'kept', 'a question after a kept change does not hide it');
assert.equal(taskStar(task('e', 'done'), [ask(1), { ...reply(2), error: true, text: 'HTTP 500' }], {}).state, 'bad');
assert.equal(taskStar(task('s', 'done'), [ask(1), { ...reply(2), error: true, text: 'Stopped.' }], {}).state, 'quiet', 'you stopped it yourself');
assert.equal(taskStar(task('n'), undefined, {}).state, 'quiet');
assert.equal(taskStar(task('k', 'done'), [reply(2, { kept: true })], {}).seed, seedOf(2), 'the same tile everywhere');

// A full wall drops whole rows of the oldest tiles, so the others keep their column.
const many = Array.from({ length: 30 }, (_, i) => i);
assert.deepEqual(visibleTiles(many, 12, 4), many.slice(20));
assert.deepEqual(visibleTiles(many.slice(0, 12), 12, 4), many.slice(0, 12));
assert.deepEqual(visibleTiles(many, 0, 4), []);

const near = new Set(Array.from({ length: 15 }, (_, i) => seedOf(1766500000000 + i * 2)));
assert.ok(near.size > 5, 'changes made one after another get different tiles');
assert.equal(starPath(10, 10, 8).split('L').length, 16);
assert.equal(crossPath(0, 0, 80).split('L').length, 20);
assert.ok(!/NaN/.test(starPath(1, 1, 1) + crossPath(1, 1, 80)));

// Someone on the old default gets the new look once; a theme picked by hand, also later, stays.
const store = (theme) => {
  const data = theme === undefined ? {} : { 'kryto.prefs': JSON.stringify({ theme, accent: '' }) };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) };
};
const themeOf = (s) => JSON.parse(s.data['kryto.prefs'] ?? '{}').theme;
const old = store('obsidian');
adoptNewLook(old);
assert.equal(themeOf(old), 'samarkand');
old.setItem('kryto.prefs', JSON.stringify({ theme: 'obsidian' }));
adoptNewLook(old);
assert.equal(themeOf(old), 'obsidian', 'going back to Kryto Studio is respected');
const nord = store('nord');
adoptNewLook(nord);
assert.equal(themeOf(nord), 'nord');
const fresh = store();
adoptNewLook(fresh);
assert.equal(fresh.data['kryto.prefs'], undefined);
const broken = store();
broken.data['kryto.prefs'] = '{ broken';
adoptNewLook(broken);
console.log('tiles: all assertions passed');
