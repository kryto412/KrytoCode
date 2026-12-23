// Files added to a message. Their text travels with the message, so the model can read it.
import type { Attachment, Message } from '../types';

/** Room for all files of one message; the desktop app refuses messages over 200,000 characters. */
export const MAX_ATTACHED_CHARS = 120_000;
const MAX_FILES = 40;
const SKIP = /(^|\/)(node_modules|\.git|dist|dist-electron|build|release|out|coverage|\.next|\.venv|venv|__pycache__)\//;

/** Images, PDFs and other binary files hold bytes that do not read as text. */
function looksBinary(text: string): boolean {
  if (text.includes('\u0000')) return true;
  const bad = text.split('\uFFFD').length - 1;
  return bad > 4 && bad / text.length > 0.01;
}

/** Reads the chosen files. `problems` says, in words for the user, what was left out and why. */
export async function readAttachments(files: File[], room = MAX_ATTACHED_CHARS): Promise<{ attachments: Attachment[]; problems: string[] }> {
  const attachments: Attachment[] = [];
  const problems: string[] = [];
  const wanted = files.map((file) => ({ file, name: file.webkitRelativePath || file.name })).filter(({ name }) => !SKIP.test(name));
  if (wanted.length > MAX_FILES) problems.push(`Only the first ${MAX_FILES} of ${wanted.length} files were added.`);
  let left = room;
  for (const { file, name } of wanted.slice(0, MAX_FILES)) {
    if (left <= 0) {
      problems.push(`${name} was left out: the message is full.`);
      continue;
    }
    let text: string;
    try {
      // A character takes at most 4 bytes, so this reads enough without loading a huge file.
      text = await file.slice(0, left * 4).text();
    } catch {
      problems.push(`${name} could not be read.`);
      continue;
    }
    if (looksBinary(text)) {
      problems.push(`${name} is not a text file, so the model can't read it.`);
      continue;
    }
    if (text.length > left || file.size > left * 4) {
      text = `${text.slice(0, left)}\n[… cut to fit]`;
      problems.push(`${name} was too long, so only the start was added.`);
    }
    left -= text.length;
    attachments.push({ name, text });
  }
  return { attachments, problems };
}

/** The message as the model receives it. */
export function withAttachments(text: string, attachments: Attachment[] | undefined): string {
  if (!attachments?.length) return text;
  return `${text}\n\n${attachments.map((a) => `<attached_file name="${a.name}">\n${a.text}\n</attached_file>`).join('\n\n')}`;
}

export const messageContent = (m: Pick<Message, 'text' | 'attachments'>): string => withAttachments(m.text, m.attachments);
