import { spawn } from 'node:child_process';
import { JsonRpcPeer } from './jsonrpc.js';
import { LATEST_PROTOCOL_VERSION } from './protocol.js';
import { NAME, VERSION } from './version.js';

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const CLOSE_GRACE_MS = 1000;

function envTimeoutMs() {
  const parsed = Number.parseInt(process.env.MCP_SLIM_TIMEOUT_MS || '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

function wrapSpawnError(command, error) {
  const detail = error?.code ? `${error.code}: ${error.message}` : error?.message || String(error);
  return new Error(`Failed to spawn upstream MCP server "${command}": ${detail}`);
}

export class UpstreamClient {
  constructor({ command, args = [], env = process.env, timeoutMs = envTimeoutMs() } = {}) {
    this.command = command;
    this.args = args;
    this.env = env;
    this.timeoutMs = timeoutMs;
    this.child = null;
    this.peer = null;
    this.serverInfo = null;
    this.protocolVersion = null;
    this.capabilities = null;
    this.notificationHandler = null;
    this.requestHandler = null;
    this.pendingNotifications = [];
    this.pendingServerRequests = [];
    this.closed = false;
  }

  setNotificationHandler(handler) {
    this.notificationHandler = handler;
    const queued = this.pendingNotifications;
    this.pendingNotifications = [];
    for (const message of queued) {
      Promise.resolve()
        .then(() => handler?.(message))
        .catch(() => {});
    }
  }

  setRequestHandler(handler) {
    this.requestHandler = handler;
    const queued = this.pendingServerRequests;
    this.pendingServerRequests = [];
    for (const message of queued) {
      Promise.resolve()
        .then(() => handler?.(message))
        .catch((error) => {
          this.peer?.send({
            jsonrpc: '2.0',
            id: message.id,
            error: { code: -32603, message: error.message || 'Internal error' },
          });
        });
    }
  }

  async start() {
    try {
      this.child = spawn(this.command, this.args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: this.env,
        shell: false,
      });
    } catch (error) {
      throw wrapSpawnError(this.command, error);
    }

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
        const wrapped = wrapSpawnError(this.command, error);
        this.peer?.close(wrapped);
        reject(wrapped);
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
        if (this.requestHandler) {
          await this.requestHandler(message);
          return;
        }
        if (message.method === 'roots/list') {
          this.peer.send({ jsonrpc: '2.0', id: message.id, result: { roots: [] } });
          return;
        }
        this.pendingServerRequests.push(message);
      },
      onNotification: (message) => {
        if (this.notificationHandler) {
          Promise.resolve()
            .then(() => this.notificationHandler(message))
            .catch(() => {});
          return;
        }
        this.pendingNotifications.push(message);
      },
      onInvalid: (error, line) => {
        process.stderr.write(
          `mcp-slim: ignoring non-JSON stdout from upstream: ${error.message}${line ? ` (${line.slice(0, 120)})` : ''}\n`,
        );
      },
    });

    try {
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
    } catch (error) {
      const spawnFailed = error instanceof Error && error.message.startsWith('Failed to spawn upstream MCP server');
      const exited = spawnFailed
        ? null
        : await Promise.race([
            exitPromise,
            new Promise((resolve) => setTimeout(() => resolve(null), 100)),
          ]);
      await this.close();
      if (exited) {
        throw new Error(
          `Upstream MCP server exited during startup (code=${exited.code}, signal=${exited.signal})`,
        );
      }
      throw error;
    }
  }

  async #handshake() {
    const init = await this.peer.request('initialize', {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: {
        roots: { listChanged: true },
      },
      clientInfo: { name: NAME, version: VERSION },
    });

    this.protocolVersion = init?.protocolVersion ?? LATEST_PROTOCOL_VERSION;
    this.capabilities = init?.capabilities ?? {};
    this.serverInfo = init?.serverInfo ?? null;
    this.peer.notify('notifications/initialized');
  }

  async listAllTools() {
    const tools = [];
    let cursor;
    const seen = new Set();
    do {
      const params = cursor ? { cursor } : {};
      const result = await this.peer.request('tools/list', params);
      if (Array.isArray(result?.tools)) tools.push(...result.tools);
      const next = result?.nextCursor;
      if (!next || seen.has(next)) break;
      seen.add(next);
      cursor = next;
    } while (cursor);
    return tools;
  }

  async callTool(name, args) {
    return this.request('tools/call', {
      name,
      arguments: args ?? {},
    });
  }

  async request(method, params, timeoutMs) {
    if (!this.peer) throw new Error('Upstream MCP client is not started');
    return this.peer.request(method, params, timeoutMs);
  }

  notify(method, params) {
    this.peer?.notify(method, params);
  }

  reply(message) {
    this.peer?.send(message);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.peer?.close(new Error('Upstream MCP client closed'));

    if (!this.child) return;
    const child = this.child;
    if (child.exitCode !== null || child.signalCode) return;

    const exited = new Promise((resolve) => {
      child.once('exit', resolve);
    });

    try {
      child.stdin.end();
    } catch {
      // ignore
    }

    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise((resolve) => setTimeout(() => resolve(true), CLOSE_GRACE_MS)),
    ]);
    if (!timedOut || child.exitCode !== null || child.signalCode) return;

    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }

    const stillRunning = await Promise.race([
      exited.then(() => false),
      new Promise((resolve) => setTimeout(() => resolve(true), CLOSE_GRACE_MS)),
    ]);
    if (!stillRunning || child.exitCode !== null || child.signalCode) return;

    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }

    await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
  }
}
