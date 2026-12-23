import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { QueuedItem } from '../components/composer/QueuedMessagesCard';
import type { Attachment } from '../types';

type Deps = {
  activeId: string | null;
  setDraft: Dispatch<SetStateAction<string>>;
  setAttached: Dispatch<SetStateAction<Attachment[]>>;
  input: RefObject<HTMLTextAreaElement | null>;
};

/** Messages waiting to be sent while a reply is in flight. */
export function useQueue({ activeId, setDraft, setAttached, input }: Deps) {
  const [queue, setQueue] = useState<QueuedItem[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const threadQueue = activeId ? queue.filter((q) => q.threadId === activeId) : [];

  const editQueued = (id: number) => {
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    setQueue((q) => q.filter((x) => x.id !== id));
    setDraft(item.text);
    setAttached(item.attachments ?? []);
    input.current?.focus();
  };

  const deleteQueued = (id: number) => {
    setQueue((q) => q.filter((x) => x.id !== id));
  };

  return { queue, setQueue, queuePaused, setQueuePaused, threadQueue, editQueued, deleteQueued };
}

type DrainDeps = {
  pending: unknown;
  queuePaused: boolean;
  queue: QueuedItem[];
  setQueue: Dispatch<SetStateAction<QueuedItem[]>>;
  dispatch: (threadId: string, text: string, attachments?: Attachment[]) => void;
};

/** Sends the next queued message once nothing is in flight and the queue is not paused. */
export function useQueueDrain({ pending, queuePaused, queue, setQueue, dispatch }: DrainDeps) {
  useEffect(() => {
    if (pending || queuePaused || !queue.length) return;
    const next = queue[0];
    setQueue((q) => q.slice(1));
    dispatch(next.threadId, next.text, next.attachments);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, queuePaused, queue]);
}
