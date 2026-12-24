import type { IconName } from '../components/Icon';
import { msg, tr, trn } from './i18n.ts';

export interface Step {
  icon: IconName;
  /** One plain sentence. */
  title: string;
  detail?: string;
  /** Longer text, shown when the step is opened. */
  more?: string;
  /** The step did not work. */
  bad?: boolean;
  /** What it did, for the one-line summary. 'not' is a step that was refused, stopped or failed. */
  kind: 'read' | 'look' | 'edit' | 'run' | 'not' | 'other';
  files?: string[];
}

const TESTS = /(?:^|[\s:/\\-])(?:test|tests|vitest|jest|pytest)(?=$|[\s:])/i;
const COULD_NOT: Record<string, string> = {
  read_file: msg('Could not read a file'),
  list_files: msg('Could not look through a folder'),
  search: msg('Could not search'),
  edit_file: msg('Could not make an edit'),
  write_file: msg('Could not write a file'),
  run_command: msg('Could not run a command'),
  ask_user: msg('Could not ask you a question'),
};

const joined = (names: string[]) => (names.length < 2 ? names.join('') : tr('{names} and {last}', { names: names.slice(0, -1).join(', '), last: names.at(-1) }));

/** Turns one tool line from the backend (electron/backend/agent.ts, `summary`) into a sentence. */
function describe(raw: string): Step {
  const [line, ...rest] = raw.trim().split('\n');
  const more = rest.join('\n').trim() || undefined;
  const cut = line.lastIndexOf(' · ');
  const head = cut < 0 ? line : line.slice(0, cut);
  const tail = cut < 0 ? '' : line.slice(cut + 3);
  const [, name = '', arg = ''] = /^(\w+)(?: ([\s\S]*))?$/.exec(head) ?? [];
  const failed = /^(\w+) failed: ([\s\S]*)$/.exec(line);
  if (failed) return { kind: 'not', icon: 'close', title: COULD_NOT[failed[1]] ? tr(COULD_NOT[failed[1]]) : tr('{tool} did not work', { tool: failed[1] }), detail: failed[2], more, bad: true };

  switch (name) {
    case 'list_files':
      return { kind: 'look', icon: 'folder', title: arg === '.' ? tr('Looked through the project') : tr('Looked through {folder}', { folder: arg }) };
    case 'search':
      return { kind: 'look', icon: 'search', title: tr('Searched for {text}', { text: arg }), detail: /^0 /.test(tail) ? tr('Nothing found') : /^\d+ matches$/.test(tail) ? trn(Number(tail.split(' ')[0]), '{n} match', '{n} matches') : tail };
    case 'edit_file':
    case 'write_file':
      if (tail === 'declined') return { kind: 'not', icon: 'close', title: tr('You did not allow the change to {file}', { file: arg }) };
      return { kind: 'edit', files: [arg], icon: 'pencil', title: name === 'edit_file' ? tr('Changed {file}', { file: arg }) : tr('Wrote {file}', { file: arg }) };
    case 'run_command': {
      if (tail === 'declined') return { kind: 'not', icon: 'close', title: tr('You did not allow a command') };
      const code = /^exit code (\S+)$/.exec(tail)?.[1];
      if (code === 'killed') return { kind: 'not', icon: 'stop', title: tr('A command was stopped'), detail: arg };
      if (code === undefined) return { kind: 'not', icon: 'close', title: tr('Could not run a command'), detail: tail ? `${arg}: ${tail}` : arg, bad: true };
      const ok = code === '0';
      if (TESTS.test(arg)) return { kind: ok ? 'run' : 'not', icon: ok ? 'check' : 'close', title: ok ? tr('Ran the tests: they pass') : tr('Ran the tests: they do not pass'), detail: arg, bad: !ok };
      return ok ? { kind: 'run', icon: 'terminal', title: tr('Ran a command'), detail: arg } : { kind: 'not', icon: 'close', title: tr('A command failed'), detail: `${arg} (${tr('exit code {code}', { code })})`, bad: true };
    }
  }
  return { kind: 'other', icon: 'bolt', title: line, more };
}

/** Steps for a run of tool lines. Files read one after another become a single step. */
export function describeSteps(raws: string[]): Step[] {
  const steps: Step[] = [];
  let files: string[] = [];
  const flush = () => {
    if (!files.length) return;
    const names = [...new Set(files)];
    steps.push(names.length > 3 ? { kind: 'read', files: names, icon: 'file', title: trn(names.length, 'Read {n} file', 'Read {n} files'), detail: names.join(', ') } : { kind: 'read', files: names, icon: 'file', title: names.length === 1 ? tr('Read {file}', { file: names[0] }) : tr('Read {files}', { files: joined(names) }) });
    files = [];
  };
  for (const raw of raws) {
    const read = /^read_file (.+):\d+-\d+$/.exec(raw.trim());
    if (read) {
      files.push(read[1]);
      continue;
    }
    flush();
    steps.push(describe(raw));
  }
  flush();
  return steps;
}

/** Several steps in one line: "Read 2 files, changed 1 file". A step that did not happen is always counted. */
export function stepsSummary(steps: Step[]): string {
  const of = (kind: Step['kind']) => steps.filter((s) => s.kind === kind);
  const files = (kind: Step['kind']) => new Set(of(kind).flatMap((s) => s.files ?? [])).size;
  const [read, edited, ran, not, other] = [files('read'), files('edit'), of('run').length, of('not').length, of('other').length];
  const line = [
    of('look').length > 0 && tr('searched the project'),
    read > 0 && trn(read, 'read {n} file', 'read {n} files'),
    edited > 0 && trn(edited, 'changed {n} file', 'changed {n} files'),
    ran > 0 && trn(ran, 'ran {n} command', 'ran {n} commands'),
    other > 0 && trn(other, '{n} other step', '{n} other steps'),
    not > 0 && trn(not, '{n} step did not work out', '{n} steps did not work out'),
  ].filter(Boolean).join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}
