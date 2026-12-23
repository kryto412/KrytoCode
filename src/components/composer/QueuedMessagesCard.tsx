import { useState } from 'react';
import type { Attachment } from '../../types';
import Icon from '../Icon';
import { tr } from '../../lib/i18n';

export interface QueuedItem {
  id: number;
  threadId: string;
  text: string;
  attachments?: Attachment[];
}

interface Props {
  items: QueuedItem[];
  paused: boolean;
  onSendNow: (id: number) => void;
  onEdit: (id: number) => void;
  onDelete: (id: number) => void;
}

export default function QueuedMessagesCard({ items, paused, onSendNow, onEdit, onDelete }: Props) {
  const [collapsed, setCollapsed] = useState(false);

  if (!items.length) return null;

  return (
    <section
      aria-label={tr('Queued Messages')}
      className="animate-pop mb-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-surface shadow-lg"
    >
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-medium text-ink">{tr('Queued Messages')}</span>
          <span className="grid min-w-5 place-items-center rounded-full bg-raised px-1.5 py-0.5 text-[11px] font-medium text-ink">
            {items.length}
          </span>
          <span className="truncate text-xs text-muted">
            {paused ? tr('Paused — click Send now or edit') : tr('Sends after agent finishes working')}
          </span>
        </div>
        <button
          type="button"
          className="icon-btn size-7"
          aria-label={collapsed ? tr('Expand queued messages') : tr('Collapse queued messages')}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <span className={`transition-transform duration-150 ${collapsed ? '-rotate-90' : ''}`}>
            <Icon name="chevron" size={14} />
          </span>
        </button>
      </header>

      {!collapsed && (
        <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
          {items.map((item) => (
            <li key={item.id} className="group flex items-center justify-between gap-2 px-3 py-2 hover:bg-raised/40">
              <p className="line-clamp-2 min-w-0 flex-1 text-xs leading-relaxed text-ink">{item.text}</p>
              <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                <button
                  type="button"
                  className="icon-btn size-7"
                  aria-label={tr('Send now')}
                  title={tr('Send now')}
                  onClick={() => onSendNow(item.id)}
                >
                  <Icon name="arrowRight" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn size-7"
                  aria-label={tr('Edit queued message')}
                  title={tr('Edit')}
                  onClick={() => onEdit(item.id)}
                >
                  <Icon name="pencil" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn size-7 hover:text-bad"
                  aria-label={tr('Delete queued message')}
                  title={tr('Delete')}
                  onClick={() => onDelete(item.id)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
