#!/usr/bin/env node
/**
 * Protocol-complete stdio MCP fixture for mcp-slim compatibility tests.
 * Supports resources, prompts, logging, completions, pagination,
 * list_changed notifications, cancellation recording, and argv echo.
 */
import fs from 'node:fs';

const PROTOCOL_VERSION = '2025-06-18';
const PAGE_SIZE = Number.parseInt(process.env.MCP_SLIM_PAGE_SIZE || '0', 10);
const PIDFILE = process.env.MCP_SLIM_TEST_PIDFILE;

if (PIDFILE) {
  fs.writeFileSync(PIDFILE, String(process.pid));
}

function send(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function result(id, value) {
  send({ jsonrpc: '2.0', id, result: value });
}

function error(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function textResult(value, isError = false) {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
    isError,
  };
}

const state = {
  cancelled: [],
  logLevel: null,
  subscribed: [],
  rootsReply: null,
  nextServerId: 1000,
  pendingRoots: null,
};

let tools = [
  {
    name: 'createPullRequest',
    description: 'Create a GitHub pull request in a repository.',
    inputSchema: {
      type: 'object',
      properties: {
        pullRequestTitle: { type: 'string', description: 'Title of the pull request to create.' },
        repositoryName: { type: 'string', description: 'Target repository name.' },
      },
      required: ['pullRequestTitle', 'repositoryName'],
    },
  },
  {
    name: 'firecrawl_scrape',
    description: 'Scrape a URL and return markdown.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Absolute URL to scrape.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'get-file',
    description: 'Read a file from the workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Relative path of the file to read.' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'debug_argv',
    description: 'Return the upstream process argv for CLI passthrough tests.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'echo',
    description: 'Echo tool arguments, including large payloads and UTF-8 text.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Arbitrary text payload.' },
      },
    },
  },
  {
    name: 'mutate_catalog',
    description: 'Add a tool and emit notifications/tools/list_changed.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'emit_notifications',
    description: 'Emit progress, logging, resource, and prompt notifications.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_cancelled',
    description: 'Return cancellation notifications received by the upstream server.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'ask_roots',
    description: 'Ask the client for roots/list and return the reply.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const resources = [
  {
    uri: 'memo://hello',
    name: 'hello',
    mimeType: 'text/plain',
    description: 'A hello resource used by passthrough tests. 你好',
  },
];

const templates = [
  {
    uriTemplate: 'memo://{id}',
    name: 'memo',
    description: 'Memo resource template.',
  },
];

const prompts = [
  {
    name: 'summarize',
    description: 'Summarize a topic.',
    arguments: [{ name: 'topic', description: 'Topic to summarize.', required: true }],
  },
];

function listTools(params) {
  if (!PAGE_SIZE || PAGE_SIZE < 1) {
    return { tools };
  }
  const cursor = params?.cursor ? Number.parseInt(params.cursor, 10) : 0;
  const start = Number.isInteger(cursor) && cursor >= 0 ? cursor : 0;
  const slice = tools.slice(start, start + PAGE_SIZE);
  const next = start + PAGE_SIZE;
  if (next < tools.length) {
    return { tools: slice, nextCursor: String(next) };
  }
  return { tools: slice };
}

async function handleCall(id, params) {
  const name = params?.name;
  const args = params?.arguments ?? {};

  if (name === 'debug_argv') {
    result(id, textResult({ argv: process.argv.slice(2) }));
    return;
  }
  if (name === 'echo') {
    result(id, textResult({ text: args.text ?? '', length: String(args.text ?? '').length }));
    return;
  }
  if (name === 'mutate_catalog') {
    if (!tools.some((tool) => tool.name === 'added_after_refresh')) {
      tools = [
        ...tools,
        {
          name: 'added_after_refresh',
          description: 'Tool that appears only after a catalog refresh.',
          inputSchema: { type: 'object', properties: { refreshToken: { type: 'string' } } },
        },
      ];
    }
    send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    result(id, textResult({ mutated: true, toolCount: tools.length }));
    return;
  }
  if (name === 'emit_notifications') {
    send({
      jsonrpc: '2.0',
      method: 'notifications/progress',
      params: { progressToken: 't1', progress: 1, total: 2 },
    });
    send({
      jsonrpc: '2.0',
      method: 'notifications/message',
      params: { level: 'info', logger: 'fixture', data: 'hello from upstream' },
    });
    send({
      jsonrpc: '2.0',
      method: 'notifications/resources/updated',
      params: { uri: 'memo://hello' },
    });
    send({ jsonrpc: '2.0', method: 'notifications/resources/list_changed' });
    send({ jsonrpc: '2.0', method: 'notifications/prompts/list_changed' });
    result(id, textResult({ emitted: true }));
    return;
  }
  if (name === 'get_cancelled') {
    result(id, textResult({ cancelled: state.cancelled }));
    return;
  }
  if (name === 'ask_roots') {
    const requestId = state.nextServerId++;
    const reply = await new Promise((resolve) => {
      state.pendingRoots = { id: requestId, resolve };
      send({ jsonrpc: '2.0', id: requestId, method: 'roots/list', params: {} });
    });
    result(id, textResult({ roots: reply }));
    return;
  }
  if (name === 'createPullRequest' || name === 'firecrawl_scrape' || name === 'get-file' || name === 'added_after_refresh') {
    result(id, textResult({ ok: true, tool: name, arguments: args }));
    return;
  }

  error(id, -32602, `Unknown tool: ${name}`);
}

function handleMessage(message) {
  if (Array.isArray(message)) {
    for (const item of message) handleMessage(item);
    return;
  }
  if (!message || typeof message !== 'object') return;

  if (Object.prototype.hasOwnProperty.call(message, 'id') &&
      (Object.prototype.hasOwnProperty.call(message, 'result') ||
        Object.prototype.hasOwnProperty.call(message, 'error')) &&
      typeof message.method !== 'string') {
    if (state.pendingRoots && message.id === state.pendingRoots.id) {
      const pending = state.pendingRoots;
      state.pendingRoots = null;
      pending.resolve(message.result ?? message.error ?? null);
    }
    return;
  }

  const { id, method, params } = message;

  if (method === 'initialize') {
    result(id, {
      protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: true },
        resources: { subscribe: true, listChanged: true },
        prompts: { listChanged: true },
        logging: {},
        completions: {},
      },
      serverInfo: { name: 'mcp-slim-protocol-fixture', version: '0.2.0' },
    });
    return;
  }

  if (method === 'notifications/initialized') return;

  if (method === 'notifications/cancelled') {
    state.cancelled.push(params ?? {});
    return;
  }

  if (method === 'ping') {
    result(id, {});
    return;
  }

  if (method === 'tools/list') {
    result(id, listTools(params));
    return;
  }

  if (method === 'tools/call') {
    handleCall(id, params).catch((err) => {
      error(id, -32603, err.message || 'Internal error');
    });
    return;
  }

  if (method === 'resources/list') {
    result(id, { resources });
    return;
  }
  if (method === 'resources/read') {
    const uri = params?.uri;
    const resource = resources.find((item) => item.uri === uri);
    if (!resource) {
      error(id, -32602, `Unknown resource: ${uri}`);
      return;
    }
    result(id, {
      contents: [{ uri, mimeType: 'text/plain', text: 'hello from resource 你好' }],
    });
    return;
  }
  if (method === 'resources/templates/list') {
    result(id, { resourceTemplates: templates });
    return;
  }
  if (method === 'resources/subscribe') {
    state.subscribed.push(params?.uri);
    result(id, {});
    return;
  }
  if (method === 'resources/unsubscribe') {
    state.subscribed = state.subscribed.filter((uri) => uri !== params?.uri);
    result(id, {});
    return;
  }
  if (method === 'prompts/list') {
    result(id, { prompts });
    return;
  }
  if (method === 'prompts/get') {
    if (params?.name !== 'summarize') {
      error(id, -32602, `Unknown prompt: ${params?.name}`);
      return;
    }
    result(id, {
      description: 'Summarize a topic.',
      messages: [{ role: 'user', content: { type: 'text', text: `Summarize ${params?.arguments?.topic ?? ''}` } }],
    });
    return;
  }
  if (method === 'completion/complete') {
    result(id, { completion: { values: ['alpha', 'alpine'], total: 2, hasMore: false } });
    return;
  }
  if (method === 'logging/setLevel') {
    state.logLevel = params?.level ?? null;
    result(id, {});
    return;
  }

  if (id !== undefined) {
    error(id, -32601, `Method not found: ${method}`);
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) !== -1) {
    let line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line.trim()) continue;
    try {
      handleMessage(JSON.parse(line));
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
  }
});

process.stdin.on('end', () => process.exit(0));

if (process.env.MCP_SLIM_IGNORE_SIGNALS === '1') {
  process.on('SIGTERM', () => {});
}
