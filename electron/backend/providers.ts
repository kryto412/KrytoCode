import { streamChat, type RateLimitReading } from '../../src/lib/llm.js';
import type { EffortLevel, ProviderId, Usage } from '../../src/types/ipc.js';

export interface Completion {
  text: string;
  usage: Usage;
  rateLimit?: RateLimitReading;
}

export interface CompletionRequest {
  provider: ProviderId;
  modelId: string;
  system: string;
  prompt: string;
  /** Earlier turns, oldest first. */
  history?: { role: 'user' | 'assistant'; content: string }[];
  effort?: EffortLevel;
  /** Try only `modelId`; never hop to another model. */
  strict?: boolean;
  key: string | null;
  baseUrl?: string;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export type Complete = (request: CompletionRequest) => Promise<Completion>;

export const complete: Complete = ({ prompt, history = [], ...request }) =>
  streamChat({ ...request, messages: [...history, { role: 'user', content: prompt }] });
