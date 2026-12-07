// Runs a routed plan step by step.
import type { ChatRequest, ProviderId, RunOptions, Trace, TraceStep, Usage } from '../../src/types/ipc.js';
import type { Config } from './config.js';
import { isFreeModel, type ModelRegistry } from './models.js';
import { MAX_STEPS, parseToolCalls, runTool, ToolTagFilter, TOOLS_PROMPT, type ToolContext } from './agent.js';
import type { Complete } from './providers.js';
import type { QuotaTracker } from './quota.js';
import { orchestratePrompt, type ConnectedProvider } from './router.js';
import { matchSkills, scanSkills, skillContext, type Skill } from './skills.js';
import type { Vault } from './vault.js';

/** Adds one reply's tokens (and reported cost) to a running total. */
export function addUsage(total: Usage, more: Usage): void {
  total.input += more.input;
  total.output += more.output;
  if (typeof more.cost === 'number') total.cost = (total.cost ?? 0) + more.cost;
}

export class Orchestrator {
  constructor(
    private readonly config: Config,
    private readonly vault: Vault,
    private readonly quota: QuotaTracker,
    private readonly registry: ModelRegistry,
    private readonly complete: Complete,
  ) {}

  /** Keyed providers, a configured custom endpoint, and Ollama only while it is running. */
  connected(): ConnectedProvider[] {
    const isConnected = (p: ProviderId) =>
      p === 'ollama' ? this.registry.ollamaRunning
      : p === 'lmstudio' ? this.registry.of('lmstudio').length > 0
      : p === 'llamacpp' ? this.registry.of('llamacpp').length > 0
      : p === 'opencode' ? this.registry.of('opencode').length > 0
      : p === 'custom' ? Boolean(this.config.data.baseUrls.custom)
      : this.vault.has(p);
    return this.config.providerIds().filter(isConnected).map((provider) => ({ provider, models: this.registry.of(provider) }));
  }

  private baseUrl(provider: ProviderId): string | undefined {
    return this.config.data.baseUrls[provider] ?? (provider === 'lmstudio' ? this.registry.lmstudioUrl : undefined);
  }

  private isFree(provider: ProviderId, modelId: string): boolean {
    return isFreeModel(provider, modelId) || this.registry.of(provider).some((m) => m.id === modelId && m.free);
  }

  /** One streamed reply for the chat view. `usage` collects the tokens the provider reported. */
  async chat(
    { provider, modelId, system, messages, effort, strict }: ChatRequest,
    signal: AbortSignal,
    onDelta: (text: string) => void,
    usage?: Usage,
  ): Promise<void> {
    const free = this.isFree(provider, modelId);
    if (!free && this.quota.exhausted(provider)) throw new Error(`Monthly budget for ${provider} is used up`);
    const reply = await this.complete({
      provider,
      modelId,
      system,
      prompt: messages.at(-1)!.content,
      history: messages.slice(0, -1),
      effort,
      strict,
      key: this.vault.get(provider),
      baseUrl: this.baseUrl(provider),
      signal,
      onDelta,
    });
    this.quota.record(provider, reply.usage, free, reply.rateLimit);
    if (usage) addUsage(usage, reply.usage);
  }

  /**
   * Chat with tools: the model may read, search, edit and run commands in the workspace.
   * Each round streams its prose (tool_call blocks are hidden), runs the requested tools,
   * shows one `<tool>` line per call, and feeds the results back until the model stops asking.
   */
  async agentChat(request: ChatRequest, ctx: ToolContext, onDelta: (text: string) => void, usage?: Usage): Promise<void> {
    const { provider, modelId, system, messages, effort, strict } = request;
    const free = this.isFree(provider, modelId);
    if (!free && this.quota.exhausted(provider)) throw new Error(`Monthly budget for ${provider} is used up`);
    const mode =
      ctx.permission === 'read'
        ? 'You are in read-only mode: you may read and search, but edit_file, write_file and run_command will be refused.'
        : ctx.permission === 'ask'
          ? 'The user approves each edit and command before it runs.'
          : 'Edits apply without asking; commands still need the user to approve them.';
    const convo = [...messages];
    for (let step = 0; step < MAX_STEPS; step++) {
      const filter = new ToolTagFilter(onDelta);
      const reply = await this.complete({
        provider,
        modelId,
        system: `${system}\n${TOOLS_PROMPT}\n${mode}`,
        prompt: convo.at(-1)!.content,
        history: convo.slice(0, -1),
        effort,
        strict,
        key: this.vault.get(provider),
        baseUrl: this.baseUrl(provider),
        signal: ctx.signal,
        onDelta: (text) => filter.push(text),
      });
      filter.flush();
      this.quota.record(provider, reply.usage, free, reply.rateLimit);
      if (usage) addUsage(usage, reply.usage);
      // Reasoning may draft tool calls it never meant to run, and would fill a small context if sent back.
      const answer = reply.text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
      const calls = parseToolCalls(answer);
      if (!calls.length || ctx.signal?.aborted) return;

      const results: string[] = [];
      for (const call of calls) {
        if (ctx.signal?.aborted) return;
        try {
          const { result, summary } = await runTool(call, ctx);
          onDelta(`\n\n<tool>${summary}</tool>\n\n`);
          results.push(`<tool_result name="${call.name}">\n${result}\n</tool_result>`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          onDelta(`\n\n<tool>${call.name} failed: ${message}</tool>\n\n`);
          results.push(`<tool_result name="${call.name}" error="true">\n${message}\n</tool_result>`);
        }
      }
      convo.push({ role: 'assistant', content: answer }, { role: 'user', content: results.join('\n\n') });
    }
    onDelta(`\n\nStopped after ${MAX_STEPS} tool rounds. Send "continue" to keep going.`);
  }

  /** Routing only: no model is called. */
  plan(prompt: string, options: RunOptions = {}): Trace {
    const steps = orchestratePrompt(prompt, this.connected(), {
      ...options,
      agents: this.config.data.agents,
      localFirst: this.config.data.routing.localFirst,
    });
    return { steps: steps.map((s) => ({ ...s, skills: [], status: 'planned', result: '', seconds: 0, usage: { input: 0, output: 0 } })) };
  }

  async run(prompt: string, options: RunOptions = {}): Promise<Trace> {
    const { steps } = this.plan(prompt, options);
    const { enabled, dirs, pinned } = this.config.data.skills;
    const library = enabled ? scanSkills(dirs) : [];
    let previous = '';

    for (const step of steps) {
      await this.runStep(step, prompt, previous, matchSkills(library, step.task, pinned));
      if (step.status === 'error') break; // later steps depend on this one
      previous = step.result.slice(0, 8_000);
    }
    return { steps };
  }

  private async runStep(step: TraceStep, prompt: string, previous: string, skills: Skill[]): Promise<void> {
    const started = Date.now();
    try {
      const free = this.isFree(step.provider, step.modelId);
      if (!free && this.quota.exhausted(step.provider)) throw new Error(`Monthly budget for ${step.provider} is used up`);
      step.skills = skills.map((s) => s.name);
      const agent = this.config.agent(step.agentId);
      const access = step.permission === 'edit' ? 'You may propose file edits.' : 'You are read-only: do not propose applying edits.';
      const reply = await this.complete({
        provider: step.provider,
        modelId: step.modelId,
        system: `You are the ${agent.name} agent. ${agent.about} ${access}${skillContext(skills)}`,
        prompt: previous ? `Request: ${prompt}\n\nYour part: ${step.task}\n\nEarlier result:\n${previous}` : step.task,
        key: this.vault.get(step.provider),
        baseUrl: this.baseUrl(step.provider),
      });
      this.quota.record(step.provider, reply.usage, free, reply.rateLimit);
      Object.assign(step, { status: 'done', result: reply.text, usage: reply.usage });
    } catch (error) {
      step.status = 'error';
      step.result = error instanceof Error ? error.message : String(error);
    }
    step.seconds = Math.round((Date.now() - started) / 1000);
  }
}
