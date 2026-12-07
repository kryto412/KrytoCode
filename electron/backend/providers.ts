import { streamChat, type ChatTurn, type RateLimitReading, type ToolResult, type ToolSpec, type ToolUse } from '../../src/lib/llm.js';
import type { EffortLevel, ProviderId, Usage } from '../../src/types/ipc.js';

export interface Completion {
  text: string;
  usage: Usage;
  rateLimit?: RateLimitReading;
  /** Native tool calls the model made (only when `tools` was sent). */
  toolUses?: ToolUse[];
  /** Provider data to keep on the assistant turn when it goes back as history. */
  native?: unknown;
}

export interface CompletionRequest {
  provider: ProviderId;
  modelId: string;
  system: string;
  prompt: string;
  /** Earlier turns, oldest first. */
  history?: ChatTurn[];
  /** Results of the last assistant turn's native tool calls; sent with `prompt` as the new user turn. */
  toolResults?: ToolResult[];
  /** Native function calling. Providers that keep the text-tag protocol ignore it. */
  tools?: ToolSpec[];
  effort?: EffortLevel;
  /** Try only `modelId`; never hop to another model. */
  strict?: boolean;
  key: string | null;
  baseUrl?: string;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export type Complete = (request: CompletionRequest) => Promise<Completion>;

export const complete: Complete = ({ prompt, history = [], toolResults, ...request }) =>
  streamChat({ ...request, messages: [...history, { role: 'user', content: prompt, ...(toolResults?.length ? { toolResults } : {}) }] });
