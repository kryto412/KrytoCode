import { useEffect, useRef, useState } from 'react';
import { brandOf, cleanName } from '../lib/brand';
import type { Message } from '../types';
import { BrandMark } from './Brand';

const WORDS = ['Thinking', 'Pondering', 'Reading', 'Connecting the dots', 'Brewing', 'Working it out', 'Drafting', 'Tinkering'];

/**
 * The waiting line under a chat: the answering model's mark, a word that keeps changing, and the seconds so far.
 * When a model fails and another takes over, the old mark slides out and the new one slides in.
 */
export default function Thinking({ reply }: { reply?: Message }) {
  const [seconds, setSeconds] = useState(0);
  const [handoff, setHandoff] = useState<{ from: Message; key: number } | null>(null);
  const last = useRef<Message | undefined>(reply);

  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  // A different model on the same reply means failover just happened.
  // Keyed on the model, not the reply: the reply changes with every streamed word, and a re-run would cancel the timer.
  useEffect(() => {
    const prev = last.current;
    if (prev?.modelId && reply?.modelId && prev.modelId !== reply.modelId) {
      setHandoff({ from: prev, key: Date.now() });
      const done = setTimeout(() => setHandoff(null), 2600);
      last.current = reply;
      return () => clearTimeout(done);
    }
    last.current = reply;
  }, [reply?.modelId]);

  const word = WORDS[Math.floor(seconds / 3) % WORDS.length];
  const brand = reply?.provider ? brandOf(reply.provider, reply.modelId) : null;
  const old = handoff?.from.provider ? brandOf(handoff.from.provider, handoff.from.modelId) : null;

  return (
    <div role="status" aria-label="Working" className="thinking">
      <span className="thinking-marks">
        {old && (
          <span key={`out-${handoff!.key}`} className={`thinking-mark mark-out brand-${old.id}`}>
            <BrandMark brand={old.mark} size={16} />
          </span>
        )}
        <span key={`in-${reply?.modelId ?? 'none'}`} className={`thinking-mark ${old ? 'mark-in' : ''} ${brand ? `brand-${brand.id}` : ''}`}>
          {brand ? (
            <BrandMark brand={brand.mark} size={16} />
          ) : (
            <svg className="thinking-spark" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 1.5c.8 6.2 4.3 9.7 10.5 10.5-6.2.8-9.7 4.3-10.5 10.5C11.2 16.3 7.7 12.8 1.5 12 7.7 11.2 11.2 7.7 12 1.5z" fill="currentColor" />
            </svg>
          )}
        </span>
      </span>
      {handoff && reply?.modelName ? (
        <span key={`h-${handoff.key}`} className="thinking-handoff">
          {cleanName(handoff.from.modelName ?? 'Model')} failed · handed to <b>{cleanName(reply.modelName)}</b>
        </span>
      ) : (
        // A new key per word replays the fade-in.
        <span key={word} aria-hidden="true" className="thinking-word">
          {word}…
        </span>
      )}
      {seconds >= 3 && (
        <span aria-hidden="true" className="thinking-time">
          {seconds}s
        </span>
      )}
    </div>
  );
}
