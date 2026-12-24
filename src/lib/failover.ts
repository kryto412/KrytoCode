// Which model answers next when one fails. Pure, no imports, so it is easy to test.

/** Tells a model who it is, so it does not copy an identity claimed by an earlier reply in the chat. */
export const identityLine = (name: string): string =>
  `\n\nThe model answering is ${name}. If earlier replies in this chat name a different model, they came from another model; do not repeat that claim.`;

/** Failures another model may not share. Budget caps and bad input are not among them. */
export const shouldFailover = (message: string): boolean =>
  /HTTP (404|408|429|5\d\d)|rate.?limit|limit reached|overloaded|unavailable|timed? ?out|timeout|cannot reach|empty reply|no-route|did not start|not installed|no api key|exceeded.*quota|resource.?exhausted|upstream|^OpenCode(:| model error)/i.test(message);

/** A few words on why a model failed, for the note under a reply that another model answered. */
export function failReason(message: string): string {
  if (/HTTP 429|rate.?limit|limit reached|exceeded.*quota|resource.?exhausted/i.test(message)) return 'hit its rate limit';
  if (/HTTP 5\d\d|overloaded|unavailable|upstream/i.test(message)) return 'is overloaded or down';
  if (/timed? ?out|timeout/i.test(message)) return 'timed out';
  if (/cannot reach|no-route|did not start|not installed/i.test(message)) return 'could not be reached';
  if (/HTTP 404/i.test(message)) return 'is not available';
  if (/no api key/i.test(message)) return 'has no API key';
  if (/empty reply/i.test(message)) return 'sent an empty reply';
  return 'failed';
}

interface Candidate {
  provider: string;
  modelId: string;
  tier?: string;
}

const ORDER = ['llamacpp', 'lmstudio', 'ollama', 'opencode/google', 'openrouter', 'google', 'groq', 'mistral', 'nvidia', 'kilo', 'pollinations', 'ovh', 'opencode'];
const KEYLESS = ['kilo', 'pollinations', 'ovh'];
const LOCAL = ['llamacpp', 'lmstudio', 'ollama'];

/** An account connected inside OpenCode counts as its own provider. */
const source = (m: { provider: string; modelId: string }) =>
  m.provider === 'opencode' && m.modelId.includes('/') ? `opencode/${m.modelId.split('/')[0]}` : m.provider;

/** The same model on another provider has the same family key: "deepseek/deepseek-v4.1-flash-1017:free", "DeepSeek-V4.1-Flash-1017" and "deepseek-v4.1-flash-free" all give "deepseek-v4.1-flash". */
export const modelFamily = (modelId: string): string =>
  modelId
    .toLowerCase()
    .split('/')
    .pop()!
    .replace(/:.*$/, '')
    .replace(/-free$/, '')
    .replace(/-\d{4,8}$/, '');

/** Runs on this computer. Ollama's own cloud models do not. */
const here = (m: { provider: string; modelId: string }) => LOCAL.includes(m.provider) && !/[-:]cloud$/.test(m.modelId);

/** Free and local models to try after `current`; a model on this computer hands over only to another one here, so nothing goes online unasked. Order: the same model on another provider first, then local (after the quick keyless ones if one of those failed), one per provider. */
export function fallbackOrder<T extends Candidate>(models: T[], current: { provider: string; modelId: string }): T[] {
  const rank = (m: T) => {
    // Catalog providers go just before OpenCode's shared free models.
    if (m.provider.startsWith('md:')) return ORDER.indexOf('opencode') - 0.5;
    if (KEYLESS.includes(current.provider) && LOCAL.includes(m.provider)) return ORDER.indexOf('opencode') - 0.25;
    const i = ORDER.indexOf(source(m));
    return i < 0 ? ORDER.length : i;
  };
  const auto = (m: T) => Number(m.modelId === 'openrouter/free' || m.modelId === 'kilo-auto/free');
  const used = new Set<string>();
  const family = modelFamily(current.modelId);
  const sameModel = (m: T) => family.length > 5 && modelFamily(m.modelId) === family;
  return models
    .filter((m) => (m.tier === 'free' || m.tier === 'local') && !(m.provider === current.provider && m.modelId === current.modelId))
    .filter((m) => !here(current) || here(m))
    // OpenCode has already walked all of its own free models by the time it reports a failure.
    .filter((m) => !(source(current).startsWith('opencode') && source(m) === source(current)))
    .sort((a, b) => Number(sameModel(b)) - Number(sameModel(a)) || rank(a) - rank(b) || auto(b) - auto(a))
    .filter((m) => {
      if (used.has(source(m))) return false;
      used.add(source(m));
      return true;
    })
    .slice(0, 4);
}

const IDENTITY = /The model answering is (?:now )?.+?\.(?=\s|$)/g;

/**
 * The system prompt names the model chosen when the message was sent. When another model answers
 * instead, that line must name the new one, or the fallback repeats the old name as its own.
 */
export function retellIdentity(system: string, name: string): string {
  const line = `The model answering is ${name}.`;
  const retold = system.replace(IDENTITY, line);
  return retold !== system || system.includes(line) ? retold : `${system}${system ? '\n' : ''}${line}`;
}
