import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { brandOf, cleanName } from '../../lib/brand';
import { BrandMark } from '../Brand';
import Icon from '../Icon';
import type { Agent, Model } from '../../types';
import { tr } from '../../lib/i18n';

interface Props {
  agent: Agent;
  /** Where the right-click happened. */
  x: number;
  y: number;
  models: Model[];
  onModel: (agentId: string, modelId: string) => void;
  onClose: () => void;
}

/** Right-click menu on an agent row: pick which model this agent uses, without switching to it. */
export default function AgentContextMenu({ agent, x, y, models, onModel, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const pad = 8;
    setPos({
      left: Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad)),
      top: Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad)),
    });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const choose = (modelId: string) => {
    onModel(agent.id, modelId);
    onClose();
  };
  const auto = !agent.modelId || !models.some((m) => m.id === agent.modelId);

  return createPortal(
    // data-model-context-menu keeps the agent dropdown open while this menu is used.
    <div
      ref={ref}
      data-model-context-menu="true"
      role="menu"
      aria-label={tr('Options for {name}', { name: agent.name })}
      style={{ left: pos.left, top: pos.top }}
      className="animate-pop fixed z-50 flex max-h-[70vh] w-64 flex-col rounded-2xl border border-line-strong bg-surface p-1.5 shadow-2xl"
    >
      <p className="truncate px-2 py-1 text-[11px] font-medium text-muted">{tr('Model for {agent}', { agent: agent.name })}</p>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <button type="button" role="menuitemradio" aria-checked={auto} className="menu-item justify-between text-xs" onClick={() => choose('')}>
          <span>{tr('Auto (best available)')}</span>
          {auto && <Icon name="check" size={14} />}
        </button>
        {models.map((m) => (
          <button
            key={m.id}
            type="button"
            role="menuitemradio"
            aria-checked={m.id === agent.modelId}
            className={`menu-item brand-row justify-between text-xs brand-${brandOf(m.provider, m.modelId).id}`}
            onClick={() => choose(m.id)}
          >
            <span className="brand-tile">
              <BrandMark brand={brandOf(m.provider, m.modelId).mark} size={14} />
            </span>
            <span className="min-w-0 flex-1 truncate" title={m.name}>
              {cleanName(m.name)}
            </span>
            {m.id === agent.modelId && <Icon name="check" size={14} />}
          </button>
        ))}
        {!models.length && <p className="px-2 py-1 text-xs text-muted">{tr('No models yet.')}</p>}
      </div>
    </div>,
    document.body,
  );
}
