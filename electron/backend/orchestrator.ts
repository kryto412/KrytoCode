// Runs a routed plan step by step.
import type { ChatRequest, ProviderId, RunOptions, Trace, TraceStep, Usage } from '../../src/types/ipc.js';
import type { Config } from './config.js';
import { isFreeModel, type ModelRegistry } from './models.js';
import { isToolsUnsupported, supportsNativeTools, type ChatTurn, type ToolResult } from '../../src/lib/llm.js';
import { fromToolUse, MAX_STEPS, mcpToolSpecs, mcpToolsPrompt, projectFiles, NATIVE_TOOLS_PROMPT, parseToolCalls, runTool, TOOL_SPECS, ToolTagFilter, TOOLS_PROMPT, type ToolCall, type ToolContext } from './agent.js';
import type { Complete } from './providers.js';
import type { QuotaTracker } from './quota.js';
import { runOrchestrated } from './orchestrate.js';
import { orchestratePrompt, type ConnectedProvider } from './router.js';
import { matchSkills, scanSkills, skillContext, type Skill } from './skills.js';
import type { Vault } from './vault.js';

/** Adds one reply's tokens (and reported cost) to a running total. */
export function addUsage(total: Usage, more: Usage): void {
  total.input += more.input;
  total.output += more.output;
  if (typeof more.cost === 'number') total.cost = (total.cost ?? 0) + more.cost;
  // The last model that answered is the one the reply shows.
  if (more.modelId) total.modelId = more.modelId;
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

  /** The Orchestrator: plan, advisor check, work (with tools when `ctx` is set), final advisor check. */
  async orchestrate(request: ChatRequest, ctx: ToolContext | null, signal: AbortSignal, onDelta: (text: string) => void, usage: Usage): Promise<void> {
    const plan = request.orchestrate!;
    await runOrchestrated(
      { messages: request.messages, system: request.system, plan, primary: { provider: request.provider, modelId: request.modelId }, signal, onDelta },
      {
        ask: async (ref, system, prompt, history, onText) => {
          const free = this.isFree(ref.provider, ref.modelId);
          if (!free && this.quota.exhausted(ref.provider)) throw new Error(`Monthly budget for ${ref.provider} is used up`);
          const reply = await this.complete({ ...ref, system, prompt, history, strict: true, key: this.vault.get(ref.provider), baseUrl: this.baseUrl(ref.provider), signal, onDelta: onText });
          this.quota.record(ref.provider, reply.usage, free, reply.rateLimit);
          addUsage(usage, reply.usage);
          return reply.text;
        },
        work: async (ref, system, onText) => {
          const step: ChatRequest = { ...request, ...ref, system, strict: true, orchestrate: undefined };
          if (ctx) await this.agentChat(step, ctx, onText, usage);
          else await this.chat(step, signal, onText, usage);
        },
      },
    );
  }

  /** Models that refused a request with tools; they use the text-tag protocol from then on. */
  private readonly textToolModels = new Set<string>();

  /**
   * Chat with tools: the model may read, search, edit and run commands in the workspace.
   * Providers with function calling get the tools natively; local servers, OpenCode, and any model
   * that rejects tools use `<tool_call>` text tags instead. Each round streams the prose, runs the
   * requested tools, shows one `<tool>` line per call, and feeds the results back until the model stops asking.
   */
  async agentChat(request: ChatRequest, ctx: ToolContext, onDelta: (text: string) => void, usage?: Usage): Promise<void> {
    const { provider, modelId } = request;
    const free = this.isFree(provider, modelId);
    if (!free && this.quota.exhausted(provider)) throw new Error(`Monthly budget for ${provider} is used up`);
    const key = `${provider}:${modelId}`;
    if (supportsNativeTools(provider) && !this.textToolModels.has(key)) {
      const fellBack = await this.nativeAgentLoop(request, ctx, onDelta, free, usage);
      if (!fellBack) return;
      this.textToolModels.add(key);
    }
    await this.textAgentLoop(request, ctx, onDelta, free, usage);
  }

  private modeNote(ctx: ToolContext): string {
    return ctx.permission === 'read'
      ? 'You are in read-only mode: you may read and search, but edit_file, write_file and run_command will be refused.'
      : ctx.permission === 'ask'
        ? 'The user approves each edit and command before it runs.'
        : 'Edits apply without asking; commands still need the user to approve them.';
  }

  /** Runs one tool call, shows its line in the chat, and returns what goes back to the model. */
  private async runShown(call: ToolCall, ctx: ToolContext, onDelta: (text: string) => void): Promise<{ result: string; isError: boolean }> {
    try {
      const { result, summary } = await runTool(call, ctx);
      onDelta(`\n\n<tool>${summary}</tool>\n\n`);
      return { result, isError: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      onDelta(`\n\n<tool>${call.name} failed: ${message}</tool>\n\n`);
      return { result: message, isError: true };
    }
  }

  /** Native function calling. Resolves true when the model does not take tools, before anything was shown. */
  private async nativeAgentLoop(request: ChatRequest, ctx: ToolContext, onDelta: (text: string) => void, free: boolean, usage?: Usage): Promise<boolean> {
    const { provider, modelId, system, messages, effort, strict } = request;
    const convo: ChatTurn[] = messages.slice(0, -1);
    let prompt = messages.at(-1)!.content;
    let toolResults: ToolResult[] | undefined;
    for (let step = 0; step < MAX_STEPS; step++) {
      let shown = false;
      let reply;
      try {
        reply = await this.complete({
          provider,
          modelId,
          system: `${system}\n${NATIVE_TOOLS_PROMPT}\n${this.modeNote(ctx)}`,
          prompt,
          history: [...convo],
          toolResults,
          tools: [...TOOL_SPECS, ...mcpToolSpecs(ctx.mcpTools)],
          effort,
          strict,
          key: this.vault.get(provider),
          baseUrl: this.baseUrl(provider),
          signal: ctx.signal,
          onDelta: (text) => {
            shown = true;
            onDelta(text);
          },
        });
      } catch (error) {
        if (step === 0 && !shown && !ctx.signal?.aborted && isToolsUnsupported(error)) return true;
        throw error;
      }
      this.quota.record(provider, reply.usage, free, reply.rateLimit);
      if (usage) addUsage(usage, reply.usage);
      const uses = reply.toolUses ?? [];
      if (!uses.length || ctx.signal?.aborted) return false;

      convo.push({ role: 'user', content: prompt, ...(toolResults ? { toolResults } : {}) });
      const answer = reply.text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
      convo.push({ role: 'assistant', content: answer, toolUses: uses, native: reply.native });
      toolResults = [];
      for (const use of uses) {
        if (ctx.signal?.aborted) return false;
        if (use.error) {
          onDelta(`\n\n<tool>${use.name} failed: ${use.error}</tool>\n\n`);
          toolResults.push({ id: use.id, name: use.name, content: use.error, isError: true });
          continue;
        }
        const { result, isError } = await this.runShown(fromToolUse(use), ctx, onDelta);
        toolResults.push({ id: use.id, name: use.name, content: result, isError });
      }
      prompt = '';
    }
    onDelta(`\n\nStopped after ${MAX_STEPS} tool rounds. Send "continue" to keep going.`);
    return false;
  }

  /** Text-tag protocol for models without function calling: tool_call blocks are parsed from the reply. */
  private async textAgentLoop(request: ChatRequest, ctx: ToolContext, onDelta: (text: string) => void, free: boolean, usage?: Usage): Promise<void> {
    const { provider, modelId, system, messages, effort, strict } = request;
    const convo = [...messages];
    const files = projectFiles(ctx.workspaceDir);
    for (let step = 0; step < MAX_STEPS; step++) {
      const filter = new ToolTagFilter(onDelta);
      const reply = await this.complete({
        provider,
        modelId,
        system: `${system}\n${TOOLS_PROMPT}${mcpToolsPrompt(ctx.mcpTools)}\n${this.modeNote(ctx)}${files}`,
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
        const { result, isError } = await this.runShown(call, ctx, onDelta);
        results.push(`<tool_result name="${call.name}"${isError ? ' error="true"' : ''}>\n${result}\n</tool_result>`);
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
