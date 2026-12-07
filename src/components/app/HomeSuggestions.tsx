type Suggestion = { title: string; prompt: string };

/** Starter prompts under the empty composer; collapses once the conversation starts. */
export default function HomeSuggestions({ docked, suggestions, onPick }: { docked: boolean; suggestions: Suggestion[]; onPick: (prompt: string) => void }) {
  return (
    <div inert={docked} className={`min-h-0 basis-0 overflow-hidden transition-[flex-grow,opacity] duration-[180ms] ease-out ${docked ? 'grow-0 opacity-0' : 'grow opacity-100'}`}>
      <ul className="mx-auto grid max-w-2xl gap-2 sm:grid-cols-3">
        {suggestions.map((s) => (
          <li key={s.title}>
            <button
              type="button"
              className="flex h-full w-full flex-col justify-start rounded-xl border border-line p-3 text-left hover:bg-surface active:scale-[0.97]"
              onClick={() => onPick(s.prompt)}
            >
              <span className="block font-medium">{s.title}</span>
              <span className="block text-muted">{s.prompt.replace(/[: ]+$/, '')}…</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
