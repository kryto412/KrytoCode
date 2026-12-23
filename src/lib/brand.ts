// How each model vendor looks. The colours and shapes live in index.css under `.brand-<id>`;
// this file decides which vendor a model belongs to and what to call it.
import type { LlmProvider } from './llm';
import type { Tier } from '../types';
import { msg } from './i18n.ts';

export type BrandId =
  | 'google' | 'anthropic' | 'openai' | 'openrouter' | 'groq' | 'mistral' | 'nvidia' | 'deepseek' | 'xai'
  | 'local' | 'opencode' | 'custom';

export interface Brand {
  id: BrandId;
  /** Shown in the reply header next to the model's own name. */
  name: string;
  /** Which hand-drawn mark to use (see Brand.tsx). */
  mark: BrandId;
}

const BRANDS: Record<BrandId, string> = {
  google: 'Google',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  mistral: 'Mistral',
  nvidia: 'NVIDIA',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  local: 'On this PC',
  opencode: 'OpenCode',
  custom: 'Custom',
};

/** Vendor prefixes seen in model ids, e.g. `google/gemini-flash` from OpenRouter or OpenCode. */
const VENDOR_PREFIX: Record<string, BrandId> = {
  google: 'google',
  anthropic: 'anthropic',
  openai: 'openai',
  mistralai: 'mistral',
  mistral: 'mistral',
  nvidia: 'nvidia',
  deepseek: 'deepseek',
  'deepseek-ai': 'deepseek',
  'x-ai': 'xai',
  xai: 'xai',
};

const BY_PROVIDER: Record<LlmProvider, BrandId> = {
  google: 'google',
  anthropic: 'anthropic',
  openai: 'openai',
  openrouter: 'openrouter',
  groq: 'groq',
  mistral: 'mistral',
  nvidia: 'nvidia',
  deepseek: 'deepseek',
  xai: 'xai',
  ollama: 'local',
  lmstudio: 'local',
  opencode: 'opencode',
  custom: 'custom',
  kilo: 'opencode',
  llamacpp: 'local',
  ovh: 'custom',
  pollinations: 'custom',
};

/** Models reached through a gateway take the look of the vendor that made them. */
const GATEWAYS = new Set<LlmProvider>(['openrouter', 'opencode', 'custom', 'kilo', 'ovh', 'pollinations']);

export function brandOf(provider: LlmProvider, modelId = ''): Brand {
  let id = BY_PROVIDER[provider] ?? 'custom';
  if (GATEWAYS.has(provider)) {
    const vendor = VENDOR_PREFIX[modelId.split('/')[0].toLowerCase()];
    if (vendor) id = vendor;
    else if (/^gemini|^gemma/i.test(modelId)) id = 'google';
    else if (/^claude/i.test(modelId)) id = 'anthropic';
  }
  return { id, name: BRANDS[id], mark: id };
}

/** A model's name without the " · google" account suffix: the mark already says who made it. */
export const cleanName = (name: string): string => name.replace(/\s+·\s+\S+$/, '').trim();

/** The word on the small tag beside a model: what it costs you, in the plainest terms. */
export const TIER_LABEL: Record<Tier, string> = { free: msg('Free'), local: msg('On-device'), paid: msg('Paid') };
