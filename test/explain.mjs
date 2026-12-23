// Plain-words explanations of a change: what is asked, and reading the answer. Offline.
// Run: node test/explain.mjs
import assert from 'node:assert/strict';
import { explainRequest, partKey, readExplanations } from '../src/lib/explain.ts';

const line = (type, text) => ({ type, text });
const parts = [
  { path: 'cart.mjs', lines: [line('ctx', 'getTotal() {'), line('del', 'return total;'), line('add', 'return sum();')] },
  { path: 'big.js', lines: Array.from({ length: 5000 }, () => line('add', 'x'.repeat(80))) },
];
const text = explainRequest(parts);
assert.match(text, /Part 1, cart\.mjs\n {2}getTotal\(\) \{\n- return total;\n\+ return sum\(\);/);
assert.match(text, /Part 2, big\.js/);
assert.match(text, /more lines not shown/);
assert.ok(text.length < 16_000, `${text.length}`);

assert.deepEqual(readExplanations('1: The total is worked out again.\n2: Adds a long list.', 2), ['The total is worked out again.', 'Adds a long list.']);
assert.deepEqual(readExplanations('<think>1: hmm</think>\nSure!\n\n**Part 1:** First.\nIt goes on.\n\n2. Second.', 2), ['First. It goes on.', 'Second.']);
assert.deepEqual(readExplanations('Part 2, big.js: Only the second.', 2), [undefined, 'Only the second.']);
assert.deepEqual(readExplanations('3: Out of range', 2), [undefined, undefined]);
// With one part a model often leaves the number out.
assert.deepEqual(readExplanations('The total is worked out again.', 1), ['The total is worked out again.']);
assert.deepEqual(readExplanations('', 1), [undefined]);

// An explanation belongs to the exact lines it was written for.
assert.equal(partKey(parts[0]), partKey(structuredClone(parts[0])));
assert.notEqual(partKey(parts[0]), partKey({ ...parts[0], lines: parts[0].lines.slice(1) }));
assert.notEqual(partKey(parts[0]), partKey({ ...parts[0], path: 'other.mjs' }));
console.log('explain: ok');
