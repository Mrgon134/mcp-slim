import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  CLI,
  PROTOCOL_SERVER,
  ROOT,
  handshake,
  parseToolText,
  readMessage,
  request,
  send,
  spawnProxy,
  stop,
} from './helpers.js';

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for condition');
}

describe('CLI flags, framing, and process lifecycle', () => {
  let proxy;
  let pidfile;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
    if (pidfile && fs.existsSync(pidfile)) fs.unlinkSync(pidfile);
    pidfile = null;
  });

  it('passes --help, --version, --keep, and -y after -- to the upstream process', async () => {
    proxy = spawnProxy([], {
      server: PROTOCOL_SERVER,
      serverArgs: ['--help', '--version', '--keep', 'secret', '-y'],
    });
    await handshake(proxy);
    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'debug_argv', arguments: {} },
    });
    const payload = parseToolText(response.result);
    assert.deepEqual(payload.argv, ['--help', '--version', '--keep', 'secret', '-y']);
  });

  it('handles chunked UTF-8 JSON-RPC from the host', async () => {
    proxy = spawnProxy([], { server: PROTOCOL_SERVER });
    const init = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'mcp-slim-测试', version: '0.0.0' },
      },
    };
    const payload = Buffer.from(`${JSON.stringify(init)}\n`, 'utf8');
    const splitAt = payload.indexOf(Buffer.from('测', 'utf8')) + 1;
    proxy.child.stdin.write(payload.subarray(0, splitAt));
    proxy.child.stdin.write(payload.subarray(splitAt));

    const message = await readMessage(proxy);
    assert.equal(message.id, 1);
    assert.equal(message.result.serverInfo.name, 'mcp-slim');
    send(proxy, { jsonrpc: '2.0', method: 'notifications/initialized' });

    const echoed = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'echo', arguments: { text: '你好，mcp-slim' } },
    });
    const payloadText = parseToolText(echoed.result);
    assert.equal(payloadText.text, '你好，mcp-slim');
  });

  it('shuts down the upstream process when host stdin ends', async () => {
    pidfile = path.join(os.tmpdir(), `mcp-slim-pid-${process.pid}-${Date.now()}.txt`);
    proxy = spawnProxy([], {
      server: PROTOCOL_SERVER,
      env: { MCP_SLIM_TEST_PIDFILE: pidfile },
    });
    await handshake(proxy);
    await waitFor(() => fs.existsSync(pidfile));
    const upstreamPid = Number.parseInt(fs.readFileSync(pidfile, 'utf8'), 10);
    assert.equal(pidAlive(upstreamPid), true);

    await stop(proxy);
    await waitFor(() => proxy.child.exitCode !== null || proxy.child.signalCode);
    await waitFor(() => !pidAlive(upstreamPid));
    assert.equal(pidAlive(upstreamPid), false);
  });

  it('writes a clear stderr error and keeps stdout clean when upstream cannot spawn', async () => {
    const run = spawnSync(
      process.execPath,
      [CLI, '--', 'mcp-slim-definitely-missing-upstream-command'],
      { encoding: 'utf8', cwd: ROOT },
    );
    assert.notEqual(run.status, 0);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /Failed to spawn upstream MCP server/);
    assert.match(run.stderr, /mcp-slim-definitely-missing-upstream-command/);
  });

  it('writes a clear stderr error when upstream exits during startup', async () => {
    const run = spawnSync(
      process.execPath,
      [CLI, '--', process.execPath, '-e', 'process.exit(7)'],
      { encoding: 'utf8', cwd: ROOT },
    );
    assert.notEqual(run.status, 0);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /exited during startup/);
  });

  it('marks the CLI entrypoint executable and keeps the shebang', () => {
    const stat = fs.statSync(CLI);
    assert.equal(Boolean(stat.mode & 0o111), true);
    const source = fs.readFileSync(CLI, 'utf8');
    assert.equal(source.startsWith('#!/usr/bin/env node\n'), true);
  });
});

describe('SIGTERM reaps the upstream process', () => {
  it('does not leave an orphaned upstream after SIGTERM', async () => {
    const pidfile = path.join(os.tmpdir(), `mcp-slim-term-${process.pid}-${Date.now()}.txt`);
    const child = spawn(
      process.execPath,
      [CLI, '--', process.execPath, PROTOCOL_SERVER],
      {
        cwd: ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, MCP_SLIM_TEST_PIDFILE: pidfile },
      },
    );

    try {
      await waitFor(() => fs.existsSync(pidfile));
      const upstreamPid = Number.parseInt(fs.readFileSync(pidfile, 'utf8'), 10);
      child.kill('SIGTERM');
      await waitFor(() => child.exitCode !== null || child.signalCode);
      await waitFor(() => !pidAlive(upstreamPid));
      assert.equal(pidAlive(upstreamPid), false);
    } finally {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      if (fs.existsSync(pidfile)) fs.unlinkSync(pidfile);
    }
  });
});
