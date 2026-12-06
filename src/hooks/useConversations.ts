import { THREADS } from '../data';
import { useStored } from '../storage';
import type { Message, Thread } from '../types';

/** Saved threads and their messages, the open thread, and helpers to update them. */
export function useConversations() {
  const [threads, setThreads] = useStored<Thread[]>('kryto.threads', THREADS);
  const [messagesByThread, setMessagesByThread] = useStored<Record<string, Message[]>>('kryto.messagesByThread', {});
  const [activeId, setActiveId] = useStored<string | null>('kryto.activeThread', null);

  const thread = threads.find((t) => t.id === activeId);
  const rawMessages = activeId && messagesByThread ? messagesByThread[activeId] : undefined;
  const messages = Array.isArray(rawMessages) ? rawMessages : [];

  const setStatus = (threadId: string, status: Thread['status']) =>
    setThreads((all) => all.map((t) => (t.id === threadId && t.status !== status ? { ...t, status } : t)));

  const patch = (threadId: string, messageId: number, change: (m: Message) => Message) =>
    setMessagesByThread((all) => ({
      ...all,
      [threadId]: (all[threadId] ?? []).map((m) => (m.id === messageId ? change(m) : m)),
    }));

  return { threads, setThreads, messagesByThread, setMessagesByThread, activeId, setActiveId, thread, messages, setStatus, patch };
}
