import { useEffect, useRef, useState } from 'react';
import { THREADS } from '../data';
import { createChatSaver, initialChats, type ChatMap } from '../lib/chatStore';
import { useStored } from '../storage';
import type { Message, Thread } from '../types';

/** Saved threads and their messages, the open thread, and helpers to update them. */
export function useConversations() {
  const [threads, setThreads] = useStored<Thread[]>('kryto.threads', THREADS);
  // Messages are saved as files by the desktop app (lib/chatStore), not in localStorage.
  const [messagesByThread, setMessagesByThread] = useState<ChatMap>(initialChats);
  const saver = useRef<ReturnType<typeof createChatSaver>>(null);
  saver.current ??= createChatSaver(messagesByThread);
  useEffect(() => saver.current?.schedule(messagesByThread), [messagesByThread]);
  useEffect(() => {
    const flush = () => saver.current?.flush();
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);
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
