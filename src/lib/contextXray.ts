import type { ContextXRay } from '../components/composer/UsagePanel';
import type { Message } from '../types';

/** Rough token breakdown of what the next request will carry (4 characters per token). */
export function contextXray(messages: Message[], agentAbout: string): ContextXRay {
  const systemTokens = Math.ceil((agentAbout.length + 120) / 4);
  let attachedTokens = 0;
  let historyTokens = 0;
  const attachedItems: { messageId: number; label: string; tokens: number }[] = [];
  for (const m of messages) {
    for (const a of m.attachments ?? []) {
      const tokens = Math.max(1, Math.ceil(a.text.length / 4));
      attachedTokens += tokens;
      attachedItems.push({ messageId: m.id, label: a.name, tokens });
    }
    // Older chats stored only the file names, inside the text.
    const idx = m.text.indexOf('\n\nAttached: ');
    if (m.from === 'user' && idx >= 0) {
      const body = m.text.slice(0, idx);
      const att = m.text.slice(idx + 12);
      const attTok = Math.ceil(att.length / 4);
      historyTokens += Math.ceil(body.length / 4);
      attachedTokens += attTok;
      for (const label of att.split(',').map((s) => s.trim()).filter(Boolean)) {
        attachedItems.push({ messageId: m.id, label, tokens: Math.max(1, Math.ceil(attTok / att.split(',').length)) });
      }
    } else {
      historyTokens += Math.ceil(m.text.length / 4);
    }
  }
  return { systemTokens, attachedTokens, historyTokens, attachedItems, canCompact: messages.length >= 4 };
}
