import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Scrolling down to within this distance of the end starts following again. */
const NEAR = 80;

/** Keeps the newest text in view while a reply arrives, until the user scrolls up to read. */
export function useFollowScroll(box: RefObject<HTMLElement | null>, content: unknown, threadId: string | null, count: number) {
  const follow = useRef(true);
  const lastTop = useRef(0);

  /** Reads the user's intent from where the log is now, compared with where it was last seen. */
  const notice = (el: HTMLElement) => {
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap <= 1) follow.current = true;
    else if (el.scrollTop < lastTop.current - 1) follow.current = false;
    else if (el.scrollTop > lastTop.current + 1 && gap < NEAR) follow.current = true;
    lastTop.current = el.scrollTop;
  };
  const toEnd = (el: HTMLElement) => {
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onScroll = () => notice(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    // Cards that open above the composer make the log shorter; the end must stay in view.
    const resized = new ResizeObserver(() => {
      if (follow.current) toEnd(el);
    });
    resized.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      resized.disconnect();
    };
  }, [box]);

  // Opening another chat or sending a message always goes to the end.
  const seen = useRef({ threadId, count });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (seen.current.threadId !== threadId || seen.current.count !== count) {
      seen.current = { threadId, count };
      follow.current = true;
    } else if (el.scrollTop < lastTop.current - 1) {
      // New text can arrive before the browser reports a scroll the user just made.
      follow.current = false;
      lastTop.current = el.scrollTop;
    }
    if (follow.current) toEnd(el);
  }, [box, content, threadId, count]);
}
