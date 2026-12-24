import { countChanges } from '../lib/reply';
import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { QueuedItem } from '../components/composer/QueuedMessagesCard';
import { folderSkills } from '../components/settings/catalog';
import { projectRules } from '../lib/rules';
import { failReason, fallbackOrder, retellIdentity, shouldFailover } from '../lib/failover';
import { effectivePermission } from '../lib/orchestratorRoles';
import { platform, PROVIDER_NAMES, type Request } from '../lib/platform';
import { workspaceOf } from '../lib/workspace';
import type { Agent, Message, Model, Prefs, Thread } from '../types';
import type { ToastState } from './useToast';
import { projectCheckStatus } from './useCheckpoints';

export type PendingReply = { threadId: string; replyId: number; text: string; request: Request | null };

type Deps = {
  pending: PendingReply | null;
  setPending: Dispatch<SetStateAction<PendingReply | null>>;
  threads: Thread[];
  workspaceDir: string | null;
  prefs: Prefs;
  models: Model[];
  /** The local model that was in use is not running. */
  localMissing: boolean;
  agent: Agent;
  setStatus: (threadId: string, status: Thread['status']) => void;
  patch: (threadId: string, messageId: number, change: (m: Message) => Message) => void;
  setToast: Dispatch<SetStateAction<ToastState | null>>;
  setQueue: Dispatch<SetStateAction<QueuedItem[]>>;
  verifyRef: MutableRefObject<boolean>;
  verifyAttempts: MutableRefObject<number>;
  nextId: MutableRefObject<number>;
};

/**
 * Streams the pending reply: checkpoints the workspace, adds folder skills, fails over between
 * free models, then runs the optional verify loop. Runs only when `pending` changes, so a reply
 * keeps the model and agent chosen when it was sent.
 */
export function useReplyRunner({
  pending,
  setPending,
  threads,
  workspaceDir,
  prefs,
  models,
  localMissing,
  agent,
  setStatus,
  patch,
  setToast,
  setQueue,
  verifyRef,
  verifyAttempts,
  nextId,
}: Deps) {
  useEffect(() => {
    if (!pending) return;
    const { threadId, replyId, text, request } = pending;
    const controller = new AbortController();
    const ws = workspaceOf(threads.find((t) => t.id === threadId), workspaceDir);
    setStatus(threadId, 'working');

    const runWithFallback = async () => {
      if (!request) {
        throw new Error(
          localMissing
            ? 'No model is ready: your local model is not running. Start it, or choose another model. Nothing was sent.'
            : 'No model is available yet. Open Settings → Models to add a free key or connect Ollama.',
        );
      }
      if (ws && window.krytocode?.checkpoints) {
        await window.krytocode.checkpoints.capture(ws, replyId).catch(() => {});
      }
      const [extra, rules] = await Promise.all([folderSkills(prefs, text), projectRules(ws)]);
      if (controller.signal.aborted) return;
      if (extra.names.length) patch(threadId, replyId, (m) => ({ ...m, skills: [...(m.skills ?? []), ...extra.names] }));
      if (rules.files.length) patch(threadId, replyId, (m) => ({ ...m, rules: rules.files.map((f) => f.name) }));
      const ready: Request = { ...request, system: `${request.system}${rules.text}${extra.text}` };
      // Models resting after recent failures are skipped; they come back on their own once the rest is over.
      const freeFallbacks = fallbackOrder(models.filter((m) => m.health?.status !== 'down'), request);
      const failures: string[] = [];

      // With a workspace attached on desktop, the model can read, search, edit and run commands there.
      let currentReq: Request =
        ws && window.krytocode?.agent ? { ...ready, agent: { workspaceDir: ws, messageId: replyId, permission: effectivePermission(prefs.permission, agent.permission), mcpServers: prefs.customMcps } } : ready;
      for (let attempt = 0; ; attempt++) {
        // Once text or a tool line has arrived, another model must not start over on top of it.
        let streamed = false;
        try {
          const usage = await platform.chat(
            currentReq,
            (delta) => {
              streamed = true;
              patch(threadId, replyId, (m) => ({ ...m, text: m.text + delta }));
            },
            controller.signal,
          );
          // The backend may have handed the reply to another model (OpenCode does on its own); the footer and price follow the one that answered.
          const answered = usage?.modelId && usage.modelId !== currentReq.modelId ? models.find((m) => m.provider === currentReq.provider && m.modelId === usage.modelId) : undefined;
          if (usage?.modelId && usage.modelId !== currentReq.modelId) {
            const modelId = usage.modelId;
            const picked = models.find((m) => m.provider === currentReq.provider && m.modelId === currentReq.modelId);
            const from = { name: picked?.name ?? currentReq.modelId, reason: 'failed inside OpenCode' };
            patch(threadId, replyId, (m) => ({ ...m, modelId, modelName: answered?.name ?? modelId, tier: answered?.tier ?? m.tier, fallbackFrom: m.fallbackFrom ?? from }));
          }
          if (usage && usage.input + usage.output > 0) patch(threadId, replyId, (m) => ({ ...m, usage }));
          return;
        } catch (error) {
          if (controller.signal.aborted) throw error;
          const msg = error instanceof Error ? error.message : String(error);
          const currentIsFree =
            currentReq.modelId === 'openrouter/free' ||
            currentReq.modelId.endsWith(':free') ||
            models.some((m) => m.provider === currentReq.provider && m.modelId === currentReq.modelId && (m.tier === 'free' || m.tier === 'local'));
          failures.push(`${PROVIDER_NAMES[currentReq.provider]} (${currentReq.modelId}): ${msg}`);
          const next = !streamed && prefs.freeFailover && currentIsFree && shouldFailover(msg) ? freeFallbacks[attempt] : undefined;
          if (!next) throw failures.length > 1 ? new Error(`Every model failed.\n\n${failures.map((f) => `- ${f}`).join('\n')}`) : error;
          // Only the first switch is noted: that is the model the user picked.
          const picked = models.find((m) => m.provider === currentReq.provider && m.modelId === currentReq.modelId);
          const from = { name: `${picked?.name ?? currentReq.modelId} (${PROVIDER_NAMES[currentReq.provider]})`, reason: failReason(msg) };
          patch(threadId, replyId, (m) => ({ ...m, text: '', agent: agent.name, tier: next.tier, provider: next.provider, modelId: next.modelId, modelName: next.name, fallbackFrom: m.fallbackFrom ?? from }));
          setToast({ text: `${PROVIDER_NAMES[currentReq.provider]} failed. Switched to ${PROVIDER_NAMES[next.provider]} (${next.modelId})` });
          currentReq = { ...currentReq, provider: next.provider, modelId: next.modelId, system: retellIdentity(currentReq.system, next.name) };
        }
      }
    };

    // Files the agent changed get a review card, also when the reply ends in an error after some edits.
    const finalizeCheckpoint = async (check: 'running' | 'idle'): Promise<boolean> => {
      if (!ws || !window.krytocode?.checkpoints || controller.signal.aborted) return false;
      const res = await window.krytocode.checkpoints.finalize(ws, replyId).catch(() => ({ filesCount: 0 }));
      if (res.filesCount <= 0) return false;
      const files = await window.krytocode.checkpoints.hunks(ws, replyId).then(countChanges, () => undefined);
      patch(threadId, replyId, (m) => ({ ...m, checkpoint: { workspaceDir: ws, filesCount: res.filesCount, files, check: { state: check } } }));
      return true;
    };

    runWithFallback()
      .then(async () => {
        const verifier = verifyRef.current && (agent.id === 'build' || agent.id === 'debugger')
          ? window.krytocode?.verify
          : undefined;
        const review = await finalizeCheckpoint(verifier ? 'running' : 'idle');
        if (controller.signal.aborted) return;
        setStatus(threadId, review ? 'review' : 'done');
        if (verifier && ws) {
          const result = await verifier.run(ws).catch(() => null);
          if (controller.signal.aborted) return;
          if (review) {
            patch(threadId, replyId, (m) => m.checkpoint && !m.checkpoint.reverted
              ? { ...m, checkpoint: { ...m.checkpoint, check: projectCheckStatus(result) } }
              : m);
          }
          if (!result) return;
          if (result.skipped) {
            verifyAttempts.current = 0;
            setToast({ text: 'No check command found for this project. Set one under Verify until green.' });
            return;
          }
          const tries = ++verifyAttempts.current;
          const ran = result.command ? ` (${result.command})` : '';
          if (result.ok) {
            verifyAttempts.current = 0;
            setToast({ text: `Green after ${tries} ${tries === 1 ? 'try' : 'tries'}${ran}` });
          } else if (tries < 3) {
            setQueue((q) => [...q, { id: nextId.current++, threadId, text: `\`${result.command ?? 'The check'}\` failed. Fix these errors:\n${result.errors.join('\n')}` }]);
          } else {
            verifyAttempts.current = 0;
            setToast({ text: `Still failing after 3 tries${ran}` });
          }
        }
      })
      .catch(async (error) => {
        if (controller.signal.aborted) return;
        const review = await finalizeCheckpoint('idle');
        if (controller.signal.aborted) return;
        setStatus(threadId, review ? 'review' : 'done');
        const reason = error instanceof Error ? error.message : String(error);
        const needsSetup = /No model|No API key|Cannot reach|HTTP 401|HTTP 403/i.test(reason);
        patch(threadId, replyId, (m) => ({
          ...m,
          error: true,
          setup: needsSetup,
          text: m.text ? `${m.text}\n\n${reason}` : reason,
        }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(null);
      });
    return () => {
      controller.abort();
      patch(threadId, replyId, (m) => {
        if (m.checkpoint?.check?.state === 'running') {
          return { ...m, checkpoint: { ...m.checkpoint, check: { state: 'unavailable' } } };
        }
        return m.text ? m : { ...m, error: true, text: 'Stopped.' };
      });
    };
  }, [pending]);
}
