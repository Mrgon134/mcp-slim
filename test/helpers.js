import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = path.join(ROOT, 'bin', 'mcp-slim.js');
export const MOCK_SERVER = path.join(ROOT, 'benchmarks', 'mock-bloated-server.js');
export const PROTOCOL_SERVER = path.join(ROOT, 'test', 'fixtures', 'protocol-server.js');

export function spawnProxy(extraArgs = [], options = {}) {
  return spawnProxyWith({
    extraArgs,
    command: process.execPath,
    args: [options.server ?? MOCK_SERVER, ...(options.serverArgs ?? [])],
    env: options.env,
  });
}

export function spawnProxyWith({ extraArgs = [], command, args = [], env } = {}) {
  const child = spawn(
    process.execPath,
    [CLI, ...extraArgs, '--', command, ...args],
    {
      cwd: ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: env ? { ...process.env, ...env } : process.env,
    },
  );

  const state = {
    child,
    stdout: '',
    stderr: '',
    lines: [],
    waiters: [],
  };

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');

  let buffer = '';
  child.stdout.on('data', (chunk) => {
    state.stdout += chunk;
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (!line.trim()) continue;
      const waiter = state.waiters.shift();
      if (waiter) waiter.resolve(line);
      else state.lines.push(line);
    }
  });

  child.stderr.on('data', (chunk) => {
    state.stderr += chunk;
  });

  child.on('exit', (code, signal) => {
    state.exit = { code, signal };
    while (state.waiters.length) {
      state.waiters.shift().reject(new Error(`proxy exited code=${code} signal=${signal}`));
    }
  });

  return state;
}

export function send(state, message) {
  state.child.stdin.write(`${JSON.stringify(message)}\n`);
}

export function readLine(state, timeoutMs = 8000) {
  if (state.lines.length) return Promise.resolve(state.lines.shift());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for JSON-RPC line. stderr=${state.stderr}`));
    }, timeoutMs);
    state.waiters.push({
      resolve: (line) => {
        clearTimeout(timer);
        resolve(line);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
  });
}

export async function readMessage(state, timeoutMs = 8000) {
  const line = await readLine(state, timeoutMs);
  return JSON.parse(line);
}

export async function request(state, id, method, params) {
  send(state, { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) });
  const message = await readMessage(state);
  if (message.id !== id) {
    throw new Error(`Expected response id ${id}, got ${JSON.stringify(message)}`);
  }
  return message;
}

export function isRpcResponse(message, id) {
  return Boolean(
    message &&
      message.id === id &&
      typeof message.method !== 'string' &&
      (Object.prototype.hasOwnProperty.call(message, 'result') ||
        Object.prototype.hasOwnProperty.call(message, 'error')),
  );
}

export async function requestCollecting(state, id, method, params, timeoutMs = 8000) {
  send(state, { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) });
  const notifications = [];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    const message = await readMessage(state, remaining);
    if (isRpcResponse(message, id)) {
      return { response: message, notifications };
    }
    notifications.push(message);
  }
  throw new Error(`Timed out waiting for response id ${id}. stderr=${state.stderr}`);
}

export async function waitForNotification(state, method, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    const message = await readMessage(state, remaining);
    if (message.method === method) return message;
  }
  throw new Error(`Timed out waiting for notification ${method}. stderr=${state.stderr}`);
}

export async function handshake(state) {
  const init = await request(state, 1, 'initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'mcp-slim-test', version: '0.0.0' },
  });
  send(state, { jsonrpc: '2.0', method: 'notifications/initialized' });
  return init;
}

export async function stop(state) {
  if (!state?.child) return;
  if (state.child.exitCode !== null || state.child.signalCode) return;

  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        state.child.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve();
    }, 1500);
    state.child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      state.child.stdin.end();
    } catch {
      // ignore
    }
  });
}

export function parseToolText(result) {
  const text = result?.content?.[0]?.text;
  if (typeof text !== 'string') {
    throw new Error(`Expected text tool result, got ${JSON.stringify(result)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
