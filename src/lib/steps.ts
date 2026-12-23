import type { IconName } from '../components/Icon';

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
  read_file: 'Could not read a file',
  list_files: 'Could not look through a folder',
  search: 'Could not search',
  edit_file: 'Could not make an edit',
  write_file: 'Could not write a file',
  run_command: 'Could not run a command',
  ask_user: 'Could not ask you a question',
};

const joined = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** Turns one tool line from the backend (electron/backend/agent.ts, `summary`) into a sentence. */
function describe(raw: string): Step {
  const [line, ...rest] = raw.trim().split('\n');
  const more = rest.join('\n').trim() || undefined;
  const cut = line.lastIndexOf(' · ');
  const head = cut < 0 ? line : line.slice(0, cut);
  const tail = cut < 0 ? '' : line.slice(cut + 3);
  const [, name = '', arg = ''] = /^(\w+)(?: ([\s\S]*))?$/.exec(head) ?? [];
  const failed = /^(\w+) failed: ([\s\S]*)$/.exec(line);
  if (failed) return { icon: 'close', title: COULD_NOT[failed[1]] ?? `${failed[1]} did not work`, detail: failed[2], more, bad: true };

  switch (name) {
    case 'list_files':
      return { icon: 'folder', title: `Looked through ${arg === '.' ? 'the project' : arg}` };
    case 'search':
      return { icon: 'search', title: `Searched for ${arg}`, detail: /^0 /.test(tail) ? 'Nothing found' : tail.replace(/^1 matches$/, '1 match') };
    case 'edit_file':
    case 'write_file':
      if (tail === 'declined') return { icon: 'close', title: `You did not allow the change to ${arg}` };
      return { icon: 'pencil', title: `${name === 'edit_file' ? 'Changed' : 'Wrote'} ${arg}` };
    case 'run_command': {
      if (tail === 'declined') return { icon: 'close', title: 'You did not allow a command' };
      const code = /^exit code (\S+)$/.exec(tail)?.[1];
      if (code === 'killed') return { icon: 'stop', title: 'A command was stopped', detail: arg };
      if (code === undefined) return { icon: 'close', title: 'Could not run a command', detail: tail ? `${arg}: ${tail}` : arg, bad: true };
      const ok = code === '0';
      if (TESTS.test(arg)) return { icon: ok ? 'check' : 'close', title: ok ? 'Ran the tests: they pass' : 'Ran the tests: they do not pass', detail: arg, bad: !ok };
      return ok ? { icon: 'terminal', title: 'Ran a command', detail: arg } : { icon: 'close', title: 'A command failed', detail: `${arg} (exit code ${code})`, bad: true };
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
    steps.push(names.length > 3 ? { icon: 'file', title: `Read ${names.length} files`, detail: names.join(', ') } : { icon: 'file', title: `Read ${joined(names)}` });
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
