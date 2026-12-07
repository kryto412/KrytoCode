import type { EffortLevel, ProviderId } from '../types/ipc';
import { claudeEffortLevels } from './llm';

export interface EffortSpec {
  family: 'claude' | 'openai' | 'gemini' | 'thinking' | 'none';
  options: { id: EffortLevel; label: string }[];
}

export function getEffortSpec(provider: ProviderId, modelId: string): EffortSpec {
  const id = modelId.toLowerCase();

  // Claude reasoning models (Anthropic direct or via OpenRouter)
  if (provider === 'anthropic' || /claude-(3[.-]7|[45]|sonnet-[45]|opus-[45]|haiku-[45])|fable|mythos/i.test(id)) {
    const labels: Partial<Record<EffortLevel, string>> = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'xHigh', max: 'Max' };
    return {
      family: 'claude',
      options: claudeEffortLevels(id).map((level) => ({ id: level, label: labels[level] ?? level })),
    };
  }

  // OpenAI reasoning models (o1, o3, o4, gpt-5)
  if (/(^|\/)(o[134](-|$)|gpt-5)/i.test(id)) {
    return {
      family: 'openai',
      options: [
        { id: 'minimal', label: 'Minimal' },
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' },
        { id: 'xhigh', label: 'xHigh' },
      ],
    };
  }

  // Google Gemini thinking-capable models
  if ((provider === 'google' || /gemini/i.test(id)) && /(2\.5|3|thinking|pro|flash)/i.test(id)) {
    return {
      family: 'gemini',
      options: [
        { id: 'off', label: 'Off' },
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' },
      ],
    };
  }

  // DeepSeek / Nemotron / QwQ thinking models
  if (/(deepseek|reasoner|nemotron|qwq|thinking)/i.test(id) && (provider === 'nvidia' || /(r1|v4|reasoner|nemotron.*(ultra|super|think)|qwq|thinking)/i.test(id))) {
    return {
      family: 'thinking',
      options: [
        { id: 'standard', label: 'Standard' },
        { id: 'deep', label: 'Deep Think' },
      ],
    };
  }

  return { family: 'none', options: [] };
}

export function effortLabel(provider: ProviderId, modelId: string, effort?: EffortLevel): string | null {
  if (!effort) return null;
  const spec = getEffortSpec(provider, modelId);
  return spec.options.find((o) => o.id === effort)?.label ?? null;
}
