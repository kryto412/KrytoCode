// Plain-sentence steps, reply splitting, code colours and the home list. Run: node test/design.mjs
import assert from 'node:assert/strict';
import { highlight, langOf } from '../src/lib/highlight.ts';
import { closingWords, countChanges, outcome, replyParts } from '../src/lib/reply.ts';
import { describeSteps, stepsSummary } from '../src/lib/steps.ts';

let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n      ${String(error.message).split('\n').slice(0, 8).join('\n      ')}`);
  }
};
const titles = (...raw) => describeSteps(raw).map((s) => s.title);

test('steps read as plain sentences', () => {
  assert.deepEqual(titles('list_files . · 12 entries'), ['Looked through the project']);
  assert.deepEqual(titles('list_files src · 3 entries'), ['Looked through src']);
  assert.deepEqual(titles('edit_file src/cart.mjs'), ['Changed src/cart.mjs']);
  assert.deepEqual(titles('write_file notes.md'), ['Wrote notes.md']);
  assert.deepEqual(titles('search "total" · 0 matches'), ['Searched for "total"']);
  assert.equal(describeSteps(['search "total" · 0 matches'])[0].detail, 'Nothing found');
});

test('neighbouring reads become one step', () => {
  const [step, next] = describeSteps(['read_file cart.mjs:1-24', 'read_file cart.test.mjs:1-30', 'read_file cart.mjs:5-9', 'edit_file cart.mjs']);
  assert.equal(step.title, 'Read cart.mjs and cart.test.mjs');
  assert.equal(next.title, 'Changed cart.mjs');
  const many = describeSteps(['a', 'b', 'c', 'd'].map((n) => `read_file ${n}.ts:1-2`))[0];
  assert.equal(many.title, 'Read 4 files');
  assert.equal(many.detail, 'a.ts, b.ts, c.ts, d.ts');
});

test('a refused, failed or stopped step never reads as done', () => {
  const [edit, command, failedRun, killed, broken] = describeSteps([
    'edit_file cart.mjs · declined',
    'run_command · declined',
    'run_command npm run build · exit code 2',
    'run_command npm run dev · exit code killed',
    'edit_file failed: <old> was not found in cart.mjs',
  ]);
  assert.match(edit.title, /did not allow/);
  assert.match(command.title, /did not allow/);
  assert.equal(failedRun.title, 'A command failed');
  assert.match(failedRun.detail, /npm run build/);
  assert.equal(killed.title, 'A command was stopped');
  assert.equal(broken.title, 'Could not make an edit');
  assert.ok([failedRun, broken].every((s) => s.bad));
});

test('test runs say whether the tests passed', () => {
  assert.deepEqual(titles('run_command node --test cart.test.mjs · exit code 0'), ['Ran the tests: they pass']);
  assert.deepEqual(titles('run_command npm test · exit code 1'), ['Ran the tests: they do not pass']);
  assert.deepEqual(titles('run_command git show latest · exit code 0'), ['Ran a command']);
});

test('several steps fold into one line that never hides a problem', () => {
  const line = (...raw) => stepsSummary(describeSteps(raw));
  assert.equal(line('read_file a.mjs:1-2', 'read_file b.mjs:1-2', 'edit_file a.mjs', 'edit_file a.mjs', 'run_command npm test · exit code 0'), 'Read 2 files, changed 1 file, ran 1 command');
  assert.equal(line('list_files . · 3 entries', 'search "total" · 2 matches', 'write_file n.md'), 'Searched the project, changed 1 file');
  assert.equal(line('read_file a.mjs:1-2', 'edit_file a.mjs · declined', 'run_command npm test · exit code 1'), 'Read 1 file, 2 steps did not work out');
  assert.equal(line('You answered · Colour: Blue', 'search "x" · 1 matches'), 'Searched the project, 1 other step');
});

test('added and removed lines are counted for each file', () => {
  const lines = ['ctx', 'del', 'add', 'add'].map((type) => ({ type, text: 'x' }));
  assert.deepEqual(countChanges([{ path: 'a.mjs', hunks: [{ lines }, { lines: lines.slice(0, 2) }] }]), [{ path: 'a.mjs', add: 2, del: 2 }]);
});

test('a line it does not know is shown as it is', () => {
  const [step] = describeSteps(['You answered · Colour: Blue\nWhich colour?\n→ Blue']);
  assert.equal(step.title, 'You answered · Colour: Blue');
  assert.equal(step.more, 'Which colour?\n→ Blue');
});

const REPLY = 'First.\n\n<tool>read_file a.js:1-2</tool>\n\n<tool>edit_file a.js</tool>\n\nThe total is **right** now.\n\n```js\nx\n```\n';
test('a reply splits into text, steps and code', () => {
  assert.deepEqual(replyParts(REPLY).map((p) => p.kind), ['text', 'tool', 'tool', 'text', 'code']);
  assert.deepEqual(replyParts('a <think>still going').map((p) => p.kind), ['text', 'think']);
});

test('the closing words are what the AI said after its last step', () => {
  assert.equal(closingWords(`${REPLY}<next_steps>[]</next_steps>`), 'The total is **right** now.');
  assert.equal(closingWords('Before.\n<tool>edit_file a.js</tool>'), '');
});

test('code is coloured without changing a character', () => {
  const line = "  const total = sum(items, 10); // don't 'stop'";
  const parts = highlight(line, 'js');
  assert.equal(parts.map((p) => p.text).join(''), line);
  const kind = (text) => parts.find((p) => p.text === text)?.kind;
  assert.equal(kind('const'), 'key');
  assert.equal(kind('sum'), 'fn');
  assert.equal(kind('10'), 'num');
  assert.equal(parts.at(-1).kind, 'note');
  assert.equal(highlight('# note', 'py')[0].kind, 'note');
  assert.notEqual(highlight('#main { }', 'css')[0].kind, 'note');
  assert.deepEqual(highlight('const x', 'txt'), [{ text: 'const x' }]);
  assert.equal(langOf('src/App.tsx'), 'js');
  assert.equal(langOf('notes.txt'), 'txt');
});

const agent = (more) => ({ id: 2, from: 'agent', text: 'Done.', ...more });
const cp = (more) => ({ workspaceDir: 'C:/x', filesCount: 1, check: { state: 'passed' }, ...more });
test('the home list tells the truth about each task', () => {
  assert.equal(outcome([agent({ checkpoint: cp() })]).text, '1 file changed, project check passed, waiting for your review');
  assert.ok(outcome([agent({ checkpoint: cp() })]).review);
  assert.equal(outcome([agent({ checkpoint: cp({ kept: true, check: { state: 'failed' } }) })]).text, '1 file changed, project check failed, kept');
  assert.equal(outcome([agent({ checkpoint: cp({ reverted: true }) })]).text, 'The change was undone');
  assert.ok(!outcome([agent({ checkpoint: cp({ kept: true }) })]).review);
  // A reply cut off when the app closed did not finish, so the list must not say that it did.
  assert.equal(outcome([agent({ text: '' })]).text, 'Stopped before it answered');
  assert.equal(outcome([agent({ text: '<tool>read_file cart.mjs</tool>' })]).text, 'Ended without a closing message');
  // Changes accepted before this version have no `kept` mark, only the task's status.
  assert.equal(outcome([agent({ checkpoint: cp() })], 'done').text, '1 file changed, project check passed');
  assert.ok(!outcome([agent({ checkpoint: cp() })], 'done').review);
  assert.equal(outcome([agent({ error: true, text: 'HTTP 500' })]).text, 'Stopped with an error');
  assert.equal(outcome([agent({ text: '<tool>read_file a:1-2</tool>\n\nIt **works** like this.' })]).text, 'It works like this.');
});

console.log(failed ? `design: ${failed} failed` : 'design: ok');
process.exit(failed ? 1 : 0);
