import { tokenize } from './search.js';

export const GENERIC_TOOL_VERBS = new Set([
  'get',
  'list',
  'create',
  'update',
  'delete',
  'set',
  'run',
  'check',
  'search',
  'read',
  'write',
]);

const STOP_TOKENS = new Set([
  'a',
  'an',
  'and',
  'after',
  'for',
  'from',
  'into',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

export const TOPIC_LIST_MAX_CHARS = 90;
export const SERVER_NAME_MAX_CHARS = 48;

function sanitizeServerName(name) {
  if (typeof name !== 'string') return '';
  const cleaned = name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= SERVER_NAME_MAX_CHARS) return cleaned;
  return `${cleaned.slice(0, SERVER_NAME_MAX_CHARS - 1)}…`;
}

function rankByFrequency(freq) {
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([token]) => token);
}

function usableTokens(name) {
  const tokens = tokenize(name).filter((token) => token.length >= 2 && !STOP_TOKENS.has(token));
  const domain = tokens.filter((token) => !GENERIC_TOOL_VERBS.has(token));
  return {
    tokens,
    domain: domain.length > 0 ? domain : tokens,
  };
}

export function extractCapabilityTopics(toolNames) {
  const names = Array.isArray(toolNames) ? toolNames : [];
  const prefixFreq = new Map();
  const topicFreq = new Map();
  let sawDomainNoun = false;

  for (const name of names) {
    const { tokens, domain } = usableTokens(name);
    if (tokens.some((token) => !GENERIC_TOOL_VERBS.has(token))) sawDomainNoun = true;

    const prefix = tokens[0];
    if (prefix && !GENERIC_TOOL_VERBS.has(prefix)) {
      prefixFreq.set(prefix, (prefixFreq.get(prefix) || 0) + 1);
    }

    for (const token of new Set(domain)) {
      topicFreq.set(token, (topicFreq.get(token) || 0) + 1);
    }
  }

  if (!sawDomainNoun) {
    return rankByFrequency(topicFreq);
  }

  const prefixes = rankByFrequency(prefixFreq);
  const prefixSet = new Set(prefixes);
  const rest = rankByFrequency(topicFreq).filter(
    (token) => !prefixSet.has(token) && !GENERIC_TOOL_VERBS.has(token),
  );
  return [...prefixes, ...rest];
}

export function boundTopicList(topics, maxChars = TOPIC_LIST_MAX_CHARS) {
  const list = Array.isArray(topics) ? topics.filter((topic) => typeof topic === 'string' && topic) : [];
  if (list.length === 0) return '';

  const cap = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : TOPIC_LIST_MAX_CHARS;
  let out = '';

  for (let i = 0; i < list.length; i += 1) {
    const topic = list[i];
    const piece = out ? `, ${topic}` : topic;
    const remaining = list.length - i - 1;
    const ellipsis = remaining > 0 ? ', ...' : '';

    if (out.length + piece.length + ellipsis.length > cap) {
      if (!out) {
        const budget = Math.max(1, cap - 3);
        return `${topic.slice(0, budget)}...`;
      }
      const truncated = `${out}, ...`;
      return truncated.length <= cap ? truncated : out;
    }

    out += piece;
  }

  return out;
}

export function formatCapabilitySummary({ hiddenCount, serverName, topics } = {}) {
  const count = Number.isInteger(hiddenCount) ? hiddenCount : 0;
  if (count <= 0) return '';

  const noun = count === 1 ? 'tool' : 'tools';
  const server = sanitizeServerName(serverName);
  const countPart = server ? `${count} ${noun} on ${server}` : `${count} ${noun}`;
  const topicList = boundTopicList(topics ?? []);
  if (topicList) {
    return `Available via search_tools (${countPart}): ${topicList}`;
  }
  return `Available via search_tools (${countPart}).`;
}

export function summarizeHiddenTools(tools, { keepNames = [], serverName } = {}) {
  const keep = new Set((Array.isArray(keepNames) ? keepNames : []).filter(Boolean));
  const hidden = (Array.isArray(tools) ? tools : []).filter(
    (tool) => tool?.name && !keep.has(tool.name),
  );
  if (hidden.length === 0) return '';

  return formatCapabilitySummary({
    hiddenCount: hidden.length,
    serverName,
    topics: extractCapabilityTopics(hidden.map((tool) => tool.name)),
  });
}
