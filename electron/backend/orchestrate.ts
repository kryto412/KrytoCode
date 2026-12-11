// The Orchestrator, as in the Orchestra skill: a planner plans, the advisor (strongest model) checks the plan,
// a worker does the job (a fast reader for read-only questions), and the advisor checks the result.
// The advisor also takes over when the work fails twice. Pure: models are reached only through `deps`.
import type { ModelRef, OrchestratePlan } from '../../src/types/ipc.js';

type Turn = { role: 'user' | 'assistant'; content: string };

export interface OrchestrateInput {
  messages: Turn[];
  system: string;
  plan: OrchestratePlan;
  /** The model in the picker: the worker unless the request only needs reading. */
  primary: ModelRef;
  signal?: AbortSignal;
  onDelta: (text: string) => void;
}

export interface OrchestrateDeps {
  /** One plain call, no tools. */
  ask(ref: ModelRef, system: string, prompt: string, history: Turn[], onDelta?: (text: string) => void): Promise<string>;
  /** The full reply on the conversation, with tools when a project is open. */
  work(ref: ModelRef, system: string, onDelta: (text: string) => void): Promise<void>;
}

export const PLANNER_SYSTEM =
  'You are the planner in a team of AI models. Do not answer or do the request yourself. ' +
  'First line exactly "KIND: read" if the request only needs reading, explaining or answering without changing anything, otherwise "KIND: work". ' +
  'Then a numbered plan of at most 6 short steps for the model that will do the work. No other text.';
export const ADVISOR_PLAN_SYSTEM =
  'You are the advisor in a team of AI models: the most careful reviewer. You see a request and the plan for it. ' +
  'Reply with exactly OK if the plan is sound. Otherwise list at most 5 concrete corrections, one per line. No code.';
export const ADVISOR_REVIEW_SYSTEM =
  'You are the advisor in a team of AI models: the most careful reviewer. You see a request and the answer another model gave. ' +
  'Reply with exactly OK if the answer fully and correctly does what was asked. Otherwise list the problems in at most 6 short lines. No code, no rewrite.';

const same = (a: ModelRef, b: ModelRef) => a.provider === b.provider && a.modelId === b.modelId;
const short = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim().slice(0, 160);
const stripBlocks = (text: string) => text.replace(/<(think|thinking|tool)>[\s\S]*?(<\/\1>|$)/g, '').trim();
const isOk = (text: string) => /^\s*ok\b/i.test(text) && text.trim().length < 40;

/** Tries each model in turn; one that fails after showing text is kept, since the text cannot be taken back. */
async function firstThatAnswers(refs: ModelRef[], run: (ref: ModelRef, onShown: () => void) => Promise<string>): Promise<{ ref: ModelRef; text: string } | null> {
  for (const ref of refs) {
    let shown = false;
    try {
      return { ref, text: await run(ref, () => (shown = true)) };
    } catch {
      if (shown) return null;
    }
  }
  return null;
}

export async function runOrchestrated(input: OrchestrateInput, deps: OrchestrateDeps): Promise<void> {
  const { messages, plan, primary, signal, onDelta } = input;
  const stopped = () => signal?.aborted === true;
  const request = messages.at(-1)?.content ?? '';
  const history = messages.slice(0, -1).slice(-6);
  const advisor = plan.advisor[0];

  onDelta(`<tool>Orchestrator: planner ${plan.planner[0]?.modelId ?? 'none'}, advisor ${advisor?.modelId ?? 'none'}, worker ${primary.modelId}</tool>\n\n`);

  // 1. Plan, shown inside the collapsible thinking block.
  onDelta('<think>');
  const planned = await firstThatAnswers(plan.planner, (ref, onShown) => {
    let label = false;
    return deps.ask(ref, PLANNER_SYSTEM, request, history, (d) => {
      if (!label) onDelta(`Plan (${ref.modelId}):\n`);
      label = true;
      onShown();
      onDelta(d);
    });
  });
  if (stopped()) return onDelta('</think>');
  const planText = planned ? stripBlocks(planned.text) : '';
  if (!planText) onDelta('Planner unavailable; working without a plan.');
  const kind = /^KIND:\s*read/im.test(planText) ? 'read' : 'work';
  const steps = planText.replace(/^KIND:.*$/im, '').trim();

  // 2. The advisor checks the plan.
  let corrections = '';
  if (steps) {
    const checked = await firstThatAnswers(plan.advisor, (ref, onShown) => {
      let label = false;
      return deps.ask(ref, ADVISOR_PLAN_SYSTEM, `Request:\n${request}\n\nPlan:\n${steps}`, [], (d) => {
        if (!label) onDelta(`\n\nAdvisor (${ref.modelId}):\n`);
        label = true;
        onShown();
        onDelta(d);
      });
    });
    if (!checked) onDelta('\n\nAdvisor unavailable.');
    else if (!isOk(stripBlocks(checked.text))) corrections = stripBlocks(checked.text);
  }
  onDelta('</think>\n\n');
  if (stopped()) return;

  // 3. The work, with the advisor as the last resort after two failures.
  const system = `${input.system}${steps ? `\n\nPlan from the planner:\n${steps}` : ''}${corrections ? `\n\nAdvisor corrections to apply:\n${corrections}` : ''}`;
  const candidates = kind === 'read' ? [...plan.reader, primary] : [primary, ...plan.workers];
  const queue = candidates.filter((ref, i) => candidates.findIndex((r) => same(r, ref)) === i);
  const failures: string[] = [];
  let answer = '';
  let executor: ModelRef | null = null;
  let advisorTried = false;
  while (!executor) {
    if (advisor && !advisorTried && failures.length && (failures.length >= 2 || !queue.length)) {
      onDelta(`<tool>${failures.length >= 2 ? 'Work failed twice' : 'No other worker'}; the advisor (${advisor.modelId}) takes over</tool>\n\n`);
      const at = queue.findIndex((r) => same(r, advisor));
      if (at >= 0) queue.splice(at, 1);
      queue.unshift(advisor);
    }
    const ref = queue.shift();
    if (!ref) break;
    if (advisor && same(ref, advisor)) advisorTried = true;
    let shown = false;
    try {
      await deps.work(ref, system, (d) => {
        shown = true;
        answer += d;
        onDelta(d);
      });
      executor = ref;
    } catch (error) {
      if (shown || stopped()) throw error;
      failures.push(`${ref.modelId}: ${short(error)}`);
      onDelta(`<tool>${ref.modelId} failed: ${short(error)}</tool>\n\n`);
    }
  }
  if (!executor) throw new Error(`Every model failed.\n\n${failures.map((f) => `- ${f}`).join('\n')}`);
  if (stopped()) return;

  // 4. The advisor checks the result of real work.
  const result = stripBlocks(answer);
  if (kind !== 'work' || !result || (advisor && same(executor, advisor))) return;
  let reviewError = '';
  for (const ref of plan.advisor) {
    if (same(ref, executor)) continue;
    try {
      const review = stripBlocks(await deps.ask(ref, ADVISOR_REVIEW_SYSTEM, `Request:\n${request}\n\nAnswer:\n${result.slice(0, 12_000)}`, []));
      if (stopped()) return;
      if (!review) throw new Error('Empty reply');
      onDelta(isOk(review) ? `\n\n<tool>Advisor (${ref.modelId}) checked the answer: no problems found</tool>` : `\n\n**Advisor review** (${ref.modelId}):\n${review}`);
      return;
    } catch (error) {
      if (stopped()) return;
      reviewError = short(error);
    }
  }
  if (reviewError) onDelta(`\n\n<tool>Advisor check skipped: ${reviewError}</tool>`);
}
