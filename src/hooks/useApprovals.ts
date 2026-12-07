import { useEffect, useState } from 'react';
import type { ApprovalRequest } from '../types/ipc';

/** Tool-use approvals the agent is waiting on, oldest first. */
export function useApprovals() {
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  useEffect(() => {
    const api = window.krytocode?.agent;
    if (!api) return;
    const offAsk = api.onApproval((request) => setApprovals((all) => [...all, request]));
    const offClosed = api.onApprovalClosed((id) => setApprovals((all) => all.filter((a) => a.id !== id)));
    return () => {
      offAsk();
      offClosed();
    };
  }, []);
  /** `always` also lets this command run without asking in the project from now on. */
  const answerApproval = (id: string, approved: boolean, always = false) => {
    setApprovals((all) => all.filter((a) => a.id !== id));
    void window.krytocode?.agent.respond(id, approved, always);
  };
  return { approvals, answerApproval };
}
