import { useEffect, useState } from 'react';

const WORDS = ['Thinking', 'Pondering', 'Reading', 'Connecting the dots', 'Brewing', 'Working it out', 'Drafting', 'Tinkering'];

/** The waiting line under a chat: a turning spark, a word that keeps changing, and the seconds so far. */
export default function Thinking() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const word = WORDS[Math.floor(seconds / 3) % WORDS.length];

  return (
    <div role="status" aria-label="Working" className="thinking">
      <svg className="thinking-spark" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 1.5c.8 6.2 4.3 9.7 10.5 10.5-6.2.8-9.7 4.3-10.5 10.5C11.2 16.3 7.7 12.8 1.5 12 7.7 11.2 11.2 7.7 12 1.5z" fill="currentColor" />
      </svg>
      {/* A new key per word replays the fade-in. */}
      <span key={word} aria-hidden="true" className="thinking-word">
        {word}…
      </span>
      {seconds >= 3 && (
        <span aria-hidden="true" className="thinking-time">
          {seconds}s
        </span>
      )}
    </div>
  );
}
