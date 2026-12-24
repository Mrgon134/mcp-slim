import { oneLineDescription } from './protocol.js';
import { Bm25Index } from './search.js';

export const SEARCH_TOOLS_NAME = 'search_tools';
export const CALL_TOOL_NAME = 'call_tool';

export function metaTools(maxResults) {
  return [
    {
      name: SEARCH_TOOLS_NAME,
      description:
        'Search the upstream MCP tool catalog by keyword. Returns the top matching tools with a one-line description and the exact JSON input schema for each match. Call this before call_tool.',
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
            description: `Maximum number of matches to return. Defaults to ${maxResults}.`,
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: CALL_TOOL_NAME,
      description:
        'Invoke an upstream MCP tool by exact name with its arguments. Use search_tools first to discover the tool name and input schema. The upstream result is returned untouched.',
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
  constructor({ tools = [], keep = [], maxResults = 5 } = {}) {
    this.maxResults = maxResults;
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
  }

  exposedTools() {
    return [...metaTools(this.maxResults), ...this.keptTools];
  }

  toolsListResult() {
    return { tools: this.exposedTools() };
  }

  search(query, limit) {
    const cap = this.maxResults;
    const requested = Number.isInteger(limit) ? limit : cap;
    const size = Math.min(Math.max(1, requested), cap);
    return this.index.search(query, size).map(({ tool, score }) => ({
      name: tool.name,
      description: oneLineDescription(tool.description || tool.title || ''),
      inputSchema: tool.inputSchema ?? { type: 'object' },
      score: Number(score.toFixed(4)),
    }));
  }

  isKept(name) {
    return this.keepNames.includes(name);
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
