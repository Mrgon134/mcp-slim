import { spawn } from 'node:child_process';
import { JsonRpcPeer } from './jsonrpc.js';
import { DEFAULT_PROTOCOL_VERSION } from './protocol.js';
import { NAME, VERSION } from './version.js';

export class UpstreamClient {
  constructor({ command, args = [], env = process.env, timeoutMs = 20000 } = {}) {
    this.command = command;
    this.args = args;
    this.env = env;
    this.timeoutMs = timeoutMs;
    this.child = null;
    this.peer = null;
    this.serverInfo = null;
    this.protocolVersion = null;
    this.capabilities = null;
  }

  async start() {
    this.child = spawn(this.command, this.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: this.env,
      shell: false,
    });

    this.child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
    });

    const exitPromise = new Promise((resolve) => {
      this.child.on('exit', (code, signal) => {
        this.peer?.close(new Error(`Upstream MCP server exited (code=${code}, signal=${signal})`));
        resolve({ code, signal });
      });
    });

    const spawnError = new Promise((_, reject) => {
      this.child.on('error', (error) => {
        this.peer?.close(error);
        reject(error);
      });
    });
    spawnError.catch(() => {});

    this.peer = new JsonRpcPeer({
      input: this.child.stdout,
      output: this.child.stdin,
      timeoutMs: this.timeoutMs,
      emitParseErrors: false,
      onRequest: async (message) => {
        if (message.method === 'ping') {
          this.peer.send({ jsonrpc: '2.0', id: message.id, result: {} });
          return;
        }
        this.peer.send({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32601, message: `Method not found: ${message.method}` },
        });
      },
      onNotification: () => {},
      onInvalid: (error, line) => {
        process.stderr.write(
          `mcp-slim: ignoring non-JSON stdout from upstream: ${error.message}${line ? ` (${line.slice(0, 120)})` : ''}\n`,
        );
      },
    });

    const started = Promise.race([
      this.#handshake(),
      spawnError,
      exitPromise.then(({ code, signal }) => {
        throw new Error(
          `Upstream MCP server exited during startup (code=${code}, signal=${signal})`,
        );
      }),
    ]);

    await started;
    return this;
  }

  async #handshake() {
    const init = await this.peer.request('initialize', {
      protocolVersion: DEFAULT_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: NAME, version: VERSION },
    });

    this.protocolVersion = init?.protocolVersion ?? DEFAULT_PROTOCOL_VERSION;
    this.capabilities = init?.capabilities ?? {};
    this.serverInfo = init?.serverInfo ?? null;
    this.peer.notify('notifications/initialized');
  }

  async listAllTools() {
    const tools = [];
    let cursor;
    do {
      const params = cursor ? { cursor } : {};
      const result = await this.peer.request('tools/list', params);
      if (Array.isArray(result?.tools)) tools.push(...result.tools);
      cursor = result?.nextCursor;
    } while (cursor);
    return tools;
  }

  async callTool(name, args) {
    return this.peer.request('tools/call', {
      name,
      arguments: args ?? {},
    });
  }

  async close() {
    if (!this.child) return;
    const child = this.child;
    if (child.exitCode !== null || child.signalCode) return;

    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        resolve();
      }, 1000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        child.stdin.end();
      } catch {
        // ignore
      }
    });
  }
}
