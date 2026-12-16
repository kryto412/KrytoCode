import type { Dispatch, SetStateAction } from 'react';
import type { DiffModalState } from '../../hooks/useCheckpoints';
import type { AppModal } from '../../hooks/useGlobalShortcuts';
import type { ToastState } from '../../hooks/useToast';
import type { Catalog } from '../../lib/platform';
import type { Agent, Model, Playbook, Prefs, Thread } from '../../types';
import CommandPaletteModal from '../CommandPaletteModal';
import DiffModal from '../DiffModal';
import NewAgentModal from '../NewAgentModal';
import NewPlaybookModal from '../NewPlaybookModal';
import SettingsModal from '../settings/SettingsModal';
import TaskBoard from '../tasks/TaskBoard';

type Props = {
  modal: AppModal;
  setModal: Dispatch<SetStateAction<AppModal>>;
  prefs: Prefs;
  setPrefs: Dispatch<SetStateAction<Prefs>>;
  catalog: Catalog;
  setCatalog: (catalog: Catalog) => void;
  settingsTab: string | undefined;
  setSettingsTab: Dispatch<SetStateAction<string | undefined>>;
  agents: Agent[];
  setAgents: Dispatch<SetStateAction<Agent[]>>;
  agentId: string;
  setAgentId: (id: string) => void;
  agentAbout: string;
  models: Model[];
  model: Model | undefined;
  playbooks: Playbook[];
  projectKey: string;
  setPlaybooksByProject: Dispatch<SetStateAction<Record<string, Playbook[]>>>;
  sidebar: boolean;
  setSidebar: Dispatch<SetStateAction<boolean>>;
  zen: boolean;
  setZen: Dispatch<SetStateAction<boolean>>;
  workspaceDir: string | null;
  newChat: () => void;
  newWorktree: () => Promise<void>;
  runPlaybook: (pb: Playbook) => void;
  diffModal: DiffModalState | null;
  setDiffModal: Dispatch<SetStateAction<DiffModalState | null>>;
  revertCheckpoint: (cpWorkspace: string, messageId: number, threadId: string | null) => Promise<void>;
  invalidateCheck: (threadId: string, messageId: number) => void;
  setStatus: (threadId: string, status: Thread['status']) => void;
  setToast: Dispatch<SetStateAction<ToastState | null>>;
};

/** Settings, custom agent, command palette, playbook and checkpoint diff dialogs. */
export default function AppModals({
  modal,
  setModal,
  prefs,
  setPrefs,
  catalog,
  setCatalog,
  settingsTab,
  setSettingsTab,
  agents,
  setAgents,
  agentId,
  setAgentId,
  agentAbout,
  models,
  model,
  playbooks,
  projectKey,
  setPlaybooksByProject,
  sidebar,
  setSidebar,
  zen,
  setZen,
  workspaceDir,
  newChat,
  newWorktree,
  runPlaybook,
  diffModal,
  setDiffModal,
  revertCheckpoint,
  invalidateCheck,
  setStatus,
  setToast,
}: Props) {
  return (
    <>
      {modal === 'settings' && (
        <SettingsModal
          prefs={prefs}
          onPrefs={setPrefs}
          catalog={catalog}
          onCatalog={setCatalog}
          initialTab={settingsTab}
          onClose={() => {
            setModal(null);
            setSettingsTab(undefined);
          }}
        />
      )}
      {modal === 'agent' && (
        <NewAgentModal
          agents={agents}
          models={models}
          onClose={() => setModal(null)}
          onCreate={(created) => {
            setAgents([...agents, created]);
            setAgentId(created.id);
            setModal(null);
          }}
        />
      )}
      {modal === 'palette' && (
        <CommandPaletteModal
          agents={agents}
          playbooks={playbooks}
          activeAgentId={agentId}
          activeTheme={prefs.theme}
          sidebarOpen={sidebar}
          zenMode={zen}
          onNewChat={newChat}
          onNewWorktree={workspaceDir && window.krytocode?.worktrees ? () => void newWorktree() : undefined}
          onOpenTasks={window.krytocode?.tasks ? () => setModal('tasks') : undefined}
          onToggleSidebar={() => setSidebar((open) => !open)}
          onToggleZen={() => setZen((z) => !z)}
          onRunPlaybook={runPlaybook}
          onOpenSettings={() => setModal('settings')}
          onSelectTheme={(theme) => setPrefs({ ...prefs, theme })}
          onSelectAgent={setAgentId}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'tasks' && <TaskBoard workspaceDir={workspaceDir} model={model} agentAbout={agentAbout} onClose={() => setModal(null)} />}
      {modal === 'playbook' && (
        <NewPlaybookModal
          agents={agents}
          onClose={() => setModal(null)}
          onCreate={(created) => {
            setPlaybooksByProject((all) => ({
              ...all,
              [projectKey]: [...(Array.isArray(all[projectKey]) ? all[projectKey] : []), created],
            }));
            setModal(null);
            setToast({ text: `Saved playbook "${created.name}"` });
          }}
        />
      )}
      {diffModal && (
        <DiffModal
          diff={diffModal.diff}
          hunks={diffModal.hunks}
          workspaceDir={diffModal.workspaceDir}
          onApplied={(n) => {
            setDiffModal(null);
            if (diffModal.threadId) {
              if (n) invalidateCheck(diffModal.threadId, diffModal.diff.messageId);
              setStatus(diffModal.threadId, 'done');
            }
            setToast({ text: n ? `Reverted ${n} rejected hunk${n === 1 ? '' : 's'}` : 'All changes accepted' });
          }}
          onRevert={() => void revertCheckpoint(diffModal.workspaceDir, diffModal.diff.messageId, diffModal.threadId)}
          onClose={() => setDiffModal(null)}
        />
      )}
    </>
  );
}
