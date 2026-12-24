import { CALL_TOOL_NAME, SEARCH_TOOLS_NAME, ToolCatalog } from './catalog.js';
import { JsonRpcPeer, writeMessage } from './jsonrpc.js';
import {
  ErrorCode,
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
  '2. Call call_tool with { name, arguments } to invoke the chosen upstream tool.',
  'Do not guess upstream tool names or argument shapes.',
].join(' ');

export class SlimProxy {
  constructor({ client, catalog, stdin = process.stdin, stdout = process.stdout }) {
    this.client = client;
    this.catalog = catalog;
    this.stdin = stdin;
    this.stdout = stdout;
    this.initialized = false;
    this.ready = false;
    this.peer = null;
  }

  start() {
    this.peer = new JsonRpcPeer({
      input: this.stdin,
      output: this.stdout,
      onRequest: (message) => this.#handleRequest(message),
      onNotification: (message) => this.#handleNotification(message),
      onInvalid: (error) => {
        process.stderr.write(`mcp-slim: invalid JSON-RPC from host: ${error.message}\n`);
      },
    });

    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      this.client.close().finally(() => process.exit(0));
    };

    this.stdin.on('end', shutdown);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    this.client.child.on('exit', (code) => {
      if (!closing) process.exit(code ?? 1);
    });
  }

  async #handleNotification(message) {
    if (message.method === 'notifications/initialized') {
      this.initialized = true;
      return;
    }
    if (message.method === 'notifications/cancelled') {
      return;
    }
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
      capabilities: {
        tools: {},
      },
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
    const results = this.catalog.search(query, Number.isInteger(limit) ? limit : undefined);
    return toolTextResult({
      query,
      resultCount: results.length,
      results,
    });
  }

  async #forwardCall(args) {
    const name = args?.name;
    if (typeof name !== 'string' || !name) {
      return toolTextResult('call_tool requires a string "name".', true);
    }
    const forwarded = args?.arguments ?? {};
    return this.client.callTool(name, forwarded);
  }
}
