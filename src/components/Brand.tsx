import type { ReactNode } from 'react';
import { brandOf, TIER_LABEL, type BrandId } from '../lib/brand';
import type { LlmProvider } from '../lib/llm';
import type { Tier } from '../types';
import { tr } from '../lib/i18n';

/** Original 24x24 marks, one per vendor. They take their colour from `--b` of the surrounding `.brand-*`. */
const MARKS: Record<BrandId, ReactNode> = {
  // A four-point spark, one quarter in each of four colours.
  google: (
    <>
      <path d="M12 12V2c.6 5.6 4.4 9.4 10 10z" fill="#EA4335" />
      <path d="M12 12h10c-5.6.6-9.4 4.4-10 10z" fill="#FBBC05" />
      <path d="M12 12v10c-.6-5.6-4.4-9.4-10-10z" fill="#34A853" />
      <path d="M12 12H2c5.6-.6 9.4-4.4 10-10z" fill="#4285F4" />
    </>
  ),
  // Eight rounded rays, like a hand-drawn burst.
  anthropic: (
    <g stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
      <path d="M12 3v5M12 16v5M3 12h5M16 12h5M5.6 5.6l3.5 3.5M14.9 14.9l3.5 3.5M18.4 5.6l-3.5 3.5M9.1 14.9l-3.5 3.5" />
    </g>
  ),
  // A hexagon with an open centre.
  openai: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" />
      <circle cx="12" cy="12" r="2.6" />
    </g>
  ),
  // Two nodes joined by a bending route.
  openrouter: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5.5" cy="17.5" r="2.2" />
      <circle cx="18.5" cy="6.5" r="2.2" />
      <path d="M7.7 17.5h4.8a3 3 0 0 0 3-3v-1.8a3 3 0 0 1 3-3" />
    </g>
  ),
  groq: <path d="M13.4 2.5L5 13.2h5.6l-1 8.3 8.4-10.7h-5.6z" fill="currentColor" />,
  // A 3x3 pixel grid, the way the vendor stacks its colour blocks.
  mistral: (
    <g fill="currentColor">
      <rect x="3" y="3" width="4.6" height="4.6" />
      <rect x="16.4" y="3" width="4.6" height="4.6" />
      <rect x="3" y="9.7" width="4.6" height="4.6" opacity=".7" />
      <rect x="9.7" y="9.7" width="4.6" height="4.6" />
      <rect x="16.4" y="9.7" width="4.6" height="4.6" opacity=".7" />
      <rect x="3" y="16.4" width="4.6" height="4.6" opacity=".45" />
      <rect x="16.4" y="16.4" width="4.6" height="4.6" opacity=".45" />
    </g>
  ),
  // An eye: a lens inside an almond.
  nvidia: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M2.5 12S6.2 5.5 12 5.5 21.5 12 21.5 12 17.8 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </g>
  ),
  // Sonar rings: how deep it goes.
  deepseek: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 9a8 8 0 0 1 16 0" />
      <path d="M7 12.5a5 5 0 0 1 10 0" />
      <path d="M10 16a2 2 0 0 1 4 0" />
      <circle cx="12" cy="20" r=".6" fill="currentColor" />
    </g>
  ),
  xai: <path d="M4 4l16 16M20 4L4 20" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square" fill="none" />,
  // A chip with pins: it runs on this machine.
  local: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <rect x="9.5" y="9.5" width="5" height="5" rx=".8" fill="currentColor" />
      <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
    </g>
  ),
  opencode: (
    <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5" />
    </g>
  ),
  custom: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0z" />
      <path d="M12 17v4" />
    </g>
  ),
};

export function BrandMark({ brand, size = 16 }: { brand: BrandId; size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {MARKS[brand]}
    </svg>
  );
}

/**
 * The small tag beside a model. "Free" is a ticket with a notched edge and a sparkle, so a free model
 * stands out in a long list; the others are quieter.
 */
export function TierTag({ tier, className = '' }: { tier: Tier; className?: string }) {
  return (
    <span className={`tier-tag tier-${tier} ${className}`}>
      {tier === 'free' && (
        <svg width="9" height="9" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 1.5c.8 6.2 4.3 9.7 10.5 10.5-6.2.8-9.7 4.3-10.5 10.5C11.2 16.3 7.7 12.8 1.5 12 7.7 11.2 11.2 7.7 12 1.5z" fill="currentColor" />
        </svg>
      )}
      {tr(TIER_LABEL[tier])}
    </span>
  );
}

/** A model's name with its vendor mark and tag, used in the picker rows and the composer chip. */
export function ModelBadge({ provider, modelId, name, tier, tag = true }: { provider: LlmProvider; modelId: string; name: string; tier?: Tier; tag?: boolean }) {
  const brand = brandOf(provider, modelId);
  return (
    <>
      <span className={`brand-${brand.id} grid shrink-0 place-items-center text-[var(--b)]`}>
        <BrandMark brand={brand.mark} size={15} />
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {tag && tier && <TierTag tier={tier} />}
    </>
  );
}
