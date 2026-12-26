import { CALL_TOOL_NAME, SEARCH_TOOLS_NAME, ToolCatalog } from './catalog.js';
import { JsonRpcPeer, writeMessage } from './jsonrpc.js';
import {
  ErrorCode,
  advertisedCapabilities,
  jsonRpcError,
  jsonRpcResult,
  negotiateProtocolVersion,
  toolTextResult,
} from './protocol.js';
import { NAME, VERSION } from './version.js';

const INSTRUCTIONS = [
  'This server is an mcp-slim proxy in front of an upstream MCP server.',
  'The host sees two meta-tools instead of the full upstream catalog.',
  '1. Call search_tools with a keyword query to retrieve matching tool names, one-line descriptions, and exact JSON input schemas.',
  'Weaker matches are listed by name only in also_matching; re-query an exact tool name to load that schema. Pass exclude to skip tools already seen.',
  '2. Call call_tool with { name, arguments } to invoke the chosen upstream tool.',
  'Successful upstream results are returned untouched. If call_tool fails, the error includes the cached inputSchema so you can fix the arguments immediately.',
  'Do not guess upstream tool names or argument shapes. Unknown names return close suggestions; call search_tools to confirm.',
].join(' ');

const LOCAL_METHODS = new Set(['initialize', 'ping', 'tools/list', 'tools/call']);

export class SlimProxy {
  constructor({ client, catalog, stdin = process.stdin, stdout = process.stdout }) {
    this.client = client;
    this.catalog = catalog;
    if (this.catalog && !this.catalog.serverName && this.client?.serverInfo?.name) {
      this.catalog.serverName = this.client.serverInfo.name;
      this.catalog.setTools(this.catalog.upstreamTools, this.catalog.keepNames);
    }
    this.stdin = stdin;
    this.stdout = stdout;
    this.initialized = false;
    this.ready = false;
    this.peer = null;
    this.refreshing = null;
    this.closing = false;
  }

  start() {
    this.client.setNotificationHandler((message) => this.#handleUpstreamNotification(message));
    this.client.setRequestHandler((message) => this.#handleUpstreamRequest(message));

    this.peer = new JsonRpcPeer({
      input: this.stdin,
      output: this.stdout,
      onRequest: (message) => this.#handleRequest(message),
      onNotification: (message) => this.#handleNotification(message),
      onInvalid: (error) => {
        process.stderr.write(`mcp-slim: invalid JSON-RPC from host: ${error.message}\n`);
      },
    });

    const shutdown = (signal) => {
      this.shutdown(signal).catch((error) => {
        process.stderr.write(`mcp-slim: shutdown failed: ${error.message}\n`);
        process.exit(1);
      });
    };

    this.stdin.on('end', () => shutdown('stdin'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

    this.client.child.on('exit', (code, signal) => {
      if (this.closing) return;
      process.stderr.write(
        `mcp-slim: upstream MCP server exited unexpectedly (code=${code}, signal=${signal})\n`,
      );
      process.exit(code ?? 1);
    });
  }

  async shutdown() {
    if (this.closing) return;
    this.closing = true;
    try {
      await this.client.close();
    } finally {
      process.exit(0);
    }
  }

  async #handleNotification(message) {
    if (message.method === 'notifications/initialized') {
      this.initialized = true;
      return;
    }
    this.client.notify(message.method, message.params);
  }

  async #handleUpstreamNotification(message) {
    if (message.method === 'notifications/tools/list_changed') {
      try {
        await this.#refreshCatalog();
      } catch (error) {
        process.stderr.write(`mcp-slim: failed to refresh tools after list_changed: ${error.message}\n`);
      }
    }
    writeMessage(this.stdout, {
      jsonrpc: '2.0',
      method: message.method,
      ...(message.params !== undefined ? { params: message.params } : {}),
    });
  }

  async #handleUpstreamRequest(message) {
    if (!this.peer) {
      this.client.reply({
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32000, message: 'Host connection is not ready' },
      });
      return;
    }

    try {
      const result = await this.peer.request(message.method, message.params);
      this.client.reply({ jsonrpc: '2.0', id: message.id, result: result ?? {} });
    } catch (error) {
      if (error?.rpc) {
        this.client.reply({ jsonrpc: '2.0', id: message.id, error: error.rpc });
        return;
      }
      this.client.reply({
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32603, message: error.message || 'Internal error' },
      });
    }
  }

  async #refreshCatalog() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const tools = await this.client.listAllTools();
      // Recompute the hidden-tool capability summary attached to search_tools.
      this.catalog.setTools(tools);
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async #handleRequest(message) {
    const { id, method, params } = message;

    try {
      if (method === 'initialize') {
        const result = this.#initialize(params);
        this.ready = true;
        writeMessage(this.stdout, jsonRpcResult(id, result));
        return;
      }

      if (method === 'ping') {
        writeMessage(this.stdout, jsonRpcResult(id, {}));
        return;
      }

      if (!this.ready) {
        writeMessage(
          this.stdout,
          jsonRpcError(id, ErrorCode.INVALID_REQUEST, 'Server not initialized'),
        );
        return;
      }

      if (method === 'tools/list') {
        writeMessage(this.stdout, jsonRpcResult(id, this.catalog.toolsListResult()));
        return;
      }

      if (method === 'tools/call') {
        const result = await this.#callTool(params);
        writeMessage(this.stdout, jsonRpcResult(id, result));
        return;
      }

      if (!LOCAL_METHODS.has(method)) {
        const result = await this.client.request(method, params);
        writeMessage(this.stdout, jsonRpcResult(id, result ?? {}));
        return;
      }

      writeMessage(
        this.stdout,
        jsonRpcError(id, ErrorCode.METHOD_NOT_FOUND, `Method not found: ${method}`),
      );
    } catch (error) {
      if (error?.rpc) {
        writeMessage(this.stdout, {
          jsonrpc: '2.0',
          id,
          error: error.rpc,
        });
        return;
      }
      writeMessage(
        this.stdout,
        jsonRpcError(id, ErrorCode.INTERNAL_ERROR, error.message || 'Internal error'),
      );
    }
  }

  #initialize(params) {
    const protocolVersion = negotiateProtocolVersion(params?.protocolVersion);
    return {
      protocolVersion,
      capabilities: advertisedCapabilities(this.client.capabilities),
      serverInfo: {
        name: NAME,
        version: VERSION,
      },
      instructions: INSTRUCTIONS,
    };
  }

  async #callTool(params) {
    const name = params?.name;
    const args = params?.arguments ?? {};

    if (typeof name !== 'string' || !name) {
      return toolTextResult('tools/call requires a string "name".', true);
    }

    if (name === SEARCH_TOOLS_NAME) {
      return this.#searchTools(args);
    }

    if (name === CALL_TOOL_NAME) {
      return this.#forwardCall(args);
    }

    if (this.catalog.isKept(name)) {
      return this.client.callTool(name, args);
    }

    return toolTextResult(
      {
        error: `Unknown tool: ${name}`,
        hint: 'Use search_tools to discover upstream tools, then invoke them with call_tool. Tools listed in --keep can be called directly.',
      },
      true,
    );
  }

  #searchTools(args) {
    const query = args?.query;
    if (typeof query !== 'string' || !query.trim()) {
      return toolTextResult('search_tools requires a non-empty string "query".', true);
    }
    const limit = args?.limit;
    try {
      const { results, also_matching } = this.catalog.search(
        query,
        Number.isInteger(limit) ? limit : undefined,
        args?.exclude,
      );
      return toolTextResult({
        query,
        resultCount: results.length,
        results,
        also_matching,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return toolTextResult(`search_tools ${message}.`, true);
    }
  }

  async #forwardCall(args) {
    const name = args?.name;
    if (typeof name !== 'string' || !name) {
      return toolTextResult('call_tool requires a string "name".', true);
    }
    const tool = this.catalog.getTool(name);
    if (!tool) {
      const suggestions = this.catalog.suggestNames(name);
      return toolTextResult(
        {
          error: `Unknown upstream tool: ${name}`,
          ...(suggestions.length ? { suggestions } : {}),
          hint: 'Call search_tools to discover the exact upstream tool name and input schema, then retry call_tool.',
        },
        true,
      );
    }

    const forwarded = args?.arguments ?? {};
    return this.#invokeUpstream(name, forwarded, tool);
  }

  async #invokeUpstream(name, args, tool = this.catalog.getTool(name)) {
    try {
      const result = await this.client.callTool(name, args);
      if (result?.isError) {
        return attachCachedSchema(result, tool);
      }
      return result;
    } catch (error) {
      if (error?.rpc && tool) {
        return attachCachedSchemaFromRpc(error.rpc, tool);
      }
      throw error;
    }
  }
}

const SCHEMA_RETRY_HINT =
  'Retry call_tool with arguments that match this exact inputSchema. Do not guess argument names.';

function cachedSchema(tool) {
  return tool?.inputSchema ?? { type: 'object' };
}

function attachCachedSchema(result, tool) {
  if (!tool) return result;
  const content = Array.isArray(result?.content) ? [...result.content] : [];
  content.push({
    type: 'text',
    text: JSON.stringify(
      {
        hint: SCHEMA_RETRY_HINT,
        tool: tool.name,
        inputSchema: cachedSchema(tool),
      },
      null,
      2,
    ),
  });
  return {
    ...result,
    content,
    isError: true,
  };
}

function attachCachedSchemaFromRpc(rpc, tool) {
  return toolTextResult(
    {
      error: rpc?.message || 'Upstream tool call failed',
      code: rpc?.code,
      ...(rpc?.data !== undefined ? { data: rpc.data } : {}),
      hint: SCHEMA_RETRY_HINT,
      tool: tool.name,
      inputSchema: cachedSchema(tool),
    },
    true,
  );
}
