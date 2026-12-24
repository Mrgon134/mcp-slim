import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { handshake, request, spawnProxy, stop } from './helpers.js';

describe('zero stdout pollution', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('writes only newline-delimited JSON-RPC messages to stdout', async () => {
    proxy = spawnProxy();
    await handshake(proxy);
    await request(proxy, 2, 'tools/list', {});
    await request(proxy, 3, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'screenshot page' },
    });
    await request(proxy, 4, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'browser_take_screenshot', arguments: { fullPage: true } },
    });

    await stop(proxy);

    const raw = proxy.stdout;
    assert.ok(raw.length > 0);
    assert.equal(raw.includes('\u001b'), false);

    const lines = raw.split('\n').filter((line) => line.length > 0);
    assert.ok(lines.length >= 4);

    for (const line of lines) {
      assert.equal(line, line.trim());
      const message = JSON.parse(line);
      assert.equal(message.jsonrpc, '2.0');
      assert.equal(JSON.stringify(message), line);
    }
  });
});
