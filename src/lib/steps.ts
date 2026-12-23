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
  if (failed) return { icon: 'close', title: COULD_NOT[failed[1]] ? tr(COULD_NOT[failed[1]]) : tr('{tool} did not work', { tool: failed[1] }), detail: failed[2], more, bad: true };

  switch (name) {
    case 'list_files':
      return { icon: 'folder', title: arg === '.' ? tr('Looked through the project') : tr('Looked through {folder}', { folder: arg }) };
    case 'search':
      return { icon: 'search', title: tr('Searched for {text}', { text: arg }), detail: /^0 /.test(tail) ? tr('Nothing found') : /^\d+ matches$/.test(tail) ? trn(Number(tail.split(' ')[0]), '{n} match', '{n} matches') : tail };
    case 'edit_file':
    case 'write_file':
      if (tail === 'declined') return { icon: 'close', title: tr('You did not allow the change to {file}', { file: arg }) };
      return { icon: 'pencil', title: name === 'edit_file' ? tr('Changed {file}', { file: arg }) : tr('Wrote {file}', { file: arg }) };
    case 'run_command': {
      if (tail === 'declined') return { icon: 'close', title: tr('You did not allow a command') };
      const code = /^exit code (\S+)$/.exec(tail)?.[1];
      if (code === 'killed') return { icon: 'stop', title: tr('A command was stopped'), detail: arg };
      if (code === undefined) return { icon: 'close', title: tr('Could not run a command'), detail: tail ? `${arg}: ${tail}` : arg, bad: true };
      const ok = code === '0';
      if (TESTS.test(arg)) return { icon: ok ? 'check' : 'close', title: ok ? tr('Ran the tests: they pass') : tr('Ran the tests: they do not pass'), detail: arg, bad: !ok };
      return ok ? { icon: 'terminal', title: tr('Ran a command'), detail: arg } : { icon: 'close', title: tr('A command failed'), detail: `${arg} (${tr('exit code {code}', { code })})`, bad: true };
    }
  }
  return { icon: 'bolt', title: line, more };
}

/** Steps for a run of tool lines. Files read one after another become a single step. */
export function describeSteps(raws: string[]): Step[] {
  const steps: Step[] = [];
  let files: string[] = [];
  const flush = () => {
    if (!files.length) return;
    const names = [...new Set(files)];
    steps.push(names.length > 3 ? { icon: 'file', title: trn(names.length, 'Read {n} file', 'Read {n} files'), detail: names.join(', ') } : { icon: 'file', title: names.length === 1 ? tr('Read {file}', { file: names[0] }) : tr('Read {files}', { files: joined(names) }) });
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
