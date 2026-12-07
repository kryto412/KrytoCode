// Per-model API prices, used to turn the token counts a provider reports into a cost.
// USD per 1M tokens, standard tier, short prompts. Checked against the providers' price pages on PRICES_CHECKED.
// Order matters: the first entry whose id matches wins, so a specific id comes before a shorter one it starts with.

export const PRICES_CHECKED = '2026-12-07';

export interface Price {
  input: number;
  output: number;
}

export interface TokenUsage {
  input: number;
  output: number;
  /** USD the provider itself reported for the request (OpenRouter does). */
  cost?: number;
}

const p = (input: number, output: number): Price => ({ input, output });

const PRICES: [string, Price][] = [
  // Anthropic
  ['claude-fable-5-2', p(8, 40)],
  ['claude-mythos-5-2', p(8, 40)],
  ['claude-fable-5-1', p(10, 50)],
  ['claude-mythos-5-1', p(10, 50)],
  ['claude-fable-5', p(10, 50)],
  ['claude-mythos-5', p(10, 50)],
  ['claude-opus-5-5', p(4, 20)],
  ['claude-opus-5', p(5, 25)],
  ['claude-opus-4-8', p(5, 25)],
  ['claude-opus-4-7', p(5, 25)],
  ['claude-opus-4-6', p(5, 25)],
  ['claude-opus-4-5', p(5, 25)],
  ['claude-opus-4', p(15, 75)],
  ['claude-3-opus', p(15, 75)],
  ['claude-sonnet-5-5', p(2, 10)],
  ['claude-sonnet-5', p(2, 10)],
  ['claude-sonnet-4', p(3, 15)],
  ['claude-3-7-sonnet', p(3, 15)],
  ['claude-3-5-sonnet', p(3, 15)],
  ['claude-haiku-5-5', p(0.1, 0.5)],
  ['claude-haiku-4-5', p(1, 5)],
  ['claude-3-5-haiku', p(0.8, 4)],
  ['claude-3-haiku', p(0.25, 1.25)],
  // OpenAI
  ['gpt-6.2-astra', p(8, 40)],
  ['gpt-6.2-sol', p(2, 10)],
  ['gpt-6.1-sol', p(2, 10)],
  ['gpt-6.1-terra', p(1, 5)],
  ['gpt-6-astra', p(10, 50)],
  ['gpt-6-sol', p(2, 10)],
  ['gpt-6-luna', p(0.1, 0.5)],
  ['gpt-5.6-sol', p(5, 30)],
  ['gpt-5.6-terra', p(2, 12)],
  ['gpt-5.6-luna', p(0.2, 1.2)],
  ['gpt-5.5-pro', p(30, 180)],
  ['gpt-5.5', p(5, 30)],
  ['gpt-5.4-pro', p(30, 180)],
  ['gpt-5.4-mini', p(0.75, 4.5)],
  ['gpt-5.4-nano', p(0.2, 1.25)],
  ['gpt-5.4', p(2.5, 15)],
  ['gpt-5.2-pro', p(21, 168)],
  ['gpt-5.2', p(1.75, 14)],
  ['gpt-5.1', p(1.25, 10)],
  ['gpt-5-pro', p(15, 120)],
  ['gpt-5-mini', p(0.25, 2)],
  ['gpt-5-nano', p(0.05, 0.4)],
  ['gpt-5', p(1.25, 10)],
  ['gpt-4.1-mini', p(0.4, 1.6)],
  ['gpt-4.1-nano', p(0.1, 0.4)],
  ['gpt-4.1', p(2, 8)],
  ['gpt-4o-mini', p(0.15, 0.6)],
  ['gpt-4o', p(2.5, 10)],
  ['o3-pro', p(20, 80)],
  ['o3-mini', p(1.1, 4.4)],
  ['o4-mini', p(1.1, 4.4)],
  ['o3', p(2, 8)],
  // Google
  ['gemini-4-argon', p(4, 20)],
  ['gemini-3.8-flash-lite', p(0.3, 2.5)],
  ['gemini-3.8-flash', p(0.75, 3.75)],
  ['gemini-3.6-flash', p(0.75, 3.75)],
  ['gemini-3.5-flash-lite', p(0.3, 2.5)],
  ['gemini-3.1-pro', p(2, 12)],
  ['gemini-3.1-flash-lite', p(0.25, 1.5)],
  ['gemini-3-pro', p(2, 12)],
  ['gemini-3-flash', p(0.5, 3)],
  ['gemini-2.5-pro', p(1.25, 10)],
  ['gemini-2.5-flash-lite', p(0.1, 0.4)],
  ['gemini-2.5-flash', p(0.3, 2.5)],
  ['gemini-2.0-flash', p(0.1, 0.4)],
  // DeepSeek (peak-hour rates)
  ['deepseek-v4-pro', p(0.87, 1.74)],
  ['deepseek-v4-flash', p(0.28, 0.56)],
  ['deepseek-chat', p(0.28, 0.56)],
  ['deepseek-reasoner', p(0.28, 0.56)],
  // xAI
  ['grok-4.5', p(2, 6)],
  ['grok-4.3', p(1.25, 2.5)],
  ['grok-4.20', p(1.25, 2.5)],
  ['grok-code-fast', p(0.2, 1.5)],
  ['grok-4-1-fast', p(0.2, 0.5)],
  ['grok-4-fast', p(0.2, 0.5)],
  ['grok-4', p(3, 15)],
  ['grok-3-mini', p(0.3, 0.5)],
  ['grok-3', p(3, 15)],
  // Mistral
  ['mistral-large', p(0.5, 1.5)],
  ['mistral-medium-3.5', p(1.5, 7.5)],
  ['mistral-medium', p(0.4, 2)],
  ['mistral-small', p(0.1, 0.3)],
  ['devstral', p(0.4, 2)],
  ['codestral', p(0.3, 0.9)],
  ['ministral-14b', p(0.2, 0.2)],
  ['ministral-8b', p(0.15, 0.15)],
  ['ministral-3b', p(0.1, 0.1)],
  // Open models as GroqCloud prices them
  ['gpt-oss-120b', p(0.15, 0.6)],
  ['gpt-oss-20b', p(0.075, 0.3)],
  ['llama-4-scout', p(0.11, 0.34)],
  ['llama-3.3-70b', p(0.59, 0.79)],
  ['llama-3.1-8b', p(0.05, 0.08)],
  ['qwen3-32b', p(0.29, 0.59)],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Starts the id or follows a vendor prefix ("anthropic/"), and is not followed by more of a version number.
const MATCHERS = PRICES.map(([key, price]) => [new RegExp(`(?:^|[/:])${escape(key)}(?![0-9.])`, 'i'), price] as const);

/** The list price of a model, or null when it is not in the table. */
export function priceOf(modelId: string): Price | null {
  return MATCHERS.find(([re]) => re.test(modelId))?.[1] ?? null;
}

/** USD for one request: the provider's own figure when it sent one, else tokens times the list price. */
export function costOf(modelId: string, usage: TokenUsage): number | null {
  if (typeof usage.cost === 'number' && usage.cost >= 0) return usage.cost;
  const price = priceOf(modelId);
  return price ? (usage.input * price.input + usage.output * price.output) / 1e6 : null;
}

export function formatUsd(usd: number): string {
  if (usd === 0) return '$0';
  if (usd < 0.0001) return '<$0.0001';
  return `$${usd < 0.01 ? usd.toFixed(4) : usd < 1 ? usd.toFixed(3) : usd.toFixed(2)}`;
}
