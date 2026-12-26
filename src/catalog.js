import { summarizeHiddenTools } from './capability-summary.js';
import { oneLineDescription } from './protocol.js';
import { Bm25Index, normalizeExcludeSet } from './search.js';

export const SEARCH_TOOLS_NAME = 'search_tools';
export const CALL_TOOL_NAME = 'call_tool';
export const DEFAULT_TAIL_RESULTS = 12;
export const DEFAULT_SCORE_RATIO = 0.4;

const SEARCH_TOOLS_DESCRIPTION =
  'Search the upstream MCP tool catalog by keyword. Returns top matches with a one-line description and exact JSON input schema, plus an also_matching names-only tail for weaker hits. Pass exclude to skip tools already seen. Call this before call_tool. Re-query an exact tool name to fetch a tail tool schema.';

export function metaTools(maxResults, capabilitySummary = '') {
  const description = capabilitySummary
    ? `${SEARCH_TOOLS_DESCRIPTION} ${capabilitySummary}`
    : SEARCH_TOOLS_DESCRIPTION;

  return [
    {
      name: SEARCH_TOOLS_NAME,
      description,
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Keywords describing the capability you need, such as "scrape url markdown" or "click button".',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: maxResults,
            description: `Maximum number of full matches to return. Defaults to ${maxResults}.`,
          },
          exclude: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Tool names to omit from both full results and the names-only also_matching tail. Matching is case-insensitive.',
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: CALL_TOOL_NAME,
      description:
        'Invoke an upstream MCP tool by exact name with its arguments. Use search_tools first to discover the tool name and input schema. Successful upstream results are returned untouched. On failure, the error includes the cached inputSchema so arguments can be fixed without another search. Unknown names return suggestions and a hint to call search_tools.',
      inputSchema: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Exact upstream tool name returned by search_tools.',
          },
          arguments: {
            type: 'object',
            description: 'Arguments object matching the tool input schema.',
            additionalProperties: true,
          },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  ];
}

export class ToolCatalog {
  constructor({
    tools = [],
    keep = [],
    maxResults = 5,
    tailResults = DEFAULT_TAIL_RESULTS,
    scoreRatio = DEFAULT_SCORE_RATIO,
    serverName = '',
  } = {}) {
    this.maxResults = maxResults;
    this.tailResults = tailResults;
    this.scoreRatio = scoreRatio;
    this.serverName = typeof serverName === 'string' ? serverName : '';
    this.hiddenCapabilitySummary = '';
    this.setTools(tools, keep);
  }

  setTools(tools, keep = this.keepNames) {
    this.upstreamTools = Array.isArray(tools) ? tools : [];
    this.byName = new Map(this.upstreamTools.map((tool) => [tool.name, tool]));
    this.keepNames = [];
    this.keptTools = [];

    const reserved = new Set([SEARCH_TOOLS_NAME, CALL_TOOL_NAME]);
    for (const name of keep) {
      if (!name || reserved.has(name)) continue;
      const tool = this.byName.get(name);
      if (!tool) {
        process.stderr.write(`mcp-slim: --keep tool not found upstream: ${name}\n`);
        continue;
      }
      if (!this.keepNames.includes(name)) {
        this.keepNames.push(name);
        this.keptTools.push(tool);
      }
    }

    this.index = new Bm25Index(this.upstreamTools);
    this.hiddenCapabilitySummary = summarizeHiddenTools(this.upstreamTools, {
      keepNames: this.keepNames,
      serverName: this.serverName,
    });
  }

  exposedTools() {
    return [...metaTools(this.maxResults, this.hiddenCapabilitySummary), ...this.keptTools];
  }

  toolsListResult() {
    return { tools: this.exposedTools() };
  }

  search(query, limit, exclude) {
    const cap = this.maxResults;
    const requested = Number.isInteger(limit) ? limit : cap;
    const size = Math.min(Math.max(1, requested), cap);
    const excluded = normalizeExcludeSet(exclude);
    const ranked = this.index.rank(query, { exclude: excluded });
    const results = [];
    const alsoMatching = [];
    const topScore = ranked[0]?.score ?? 0;
    const cutoff = topScore * this.scoreRatio;

    for (const { tool, score } of ranked) {
      const keepFull =
        results.length < size && (results.length === 0 || score >= cutoff);
      if (keepFull) {
        results.push({
          name: tool.name,
          description: oneLineDescription(tool.description || tool.title || ''),
          inputSchema: tool.inputSchema ?? { type: 'object' },
          score: Number(score.toFixed(4)),
        });
        continue;
      }
      if (alsoMatching.length < this.tailResults) {
        alsoMatching.push(tool.name);
        continue;
      }
      break;
    }

    return { results, also_matching: alsoMatching };
  }

  isKept(name) {
    return this.keepNames.includes(name);
  }

  getTool(name) {
    if (typeof name !== 'string' || !name) return undefined;
    return this.byName.get(name);
  }

  suggestNames(query, limit = 5) {
    if (typeof query !== 'string' || !query.trim()) return [];
    const cap = Number.isInteger(limit) && limit > 0 ? limit : 5;
    const lower = query.trim().toLowerCase();
    const seen = new Set();
    const suggestions = [];

    const push = (name) => {
      if (!name || seen.has(name) || suggestions.length >= cap) return;
      seen.add(name);
      suggestions.push(name);
    };

    for (const tool of this.upstreamTools) {
      if (String(tool.name || '').toLowerCase() === lower) push(tool.name);
    }

    for (const { tool } of this.index.rank(query)) {
      push(tool.name);
    }

    for (const tool of this.upstreamTools) {
      const nameLower = String(tool.name || '').toLowerCase();
      if (nameLower.includes(lower) || (lower.length >= 3 && lower.includes(nameLower))) {
        push(tool.name);
      }
    }

    return suggestions;
  }
}

export function measureToolsList(result) {
  const json = JSON.stringify(result);
  const bytes = Buffer.byteLength(json, 'utf8');
  const chars = json.length;
  const tokens = Math.ceil(chars / 4);
  return { json, bytes, chars, tokens };
}

export function reductionPercent(before, after) {
  if (!before) return 0;
  return ((before - after) / before) * 100;
}
