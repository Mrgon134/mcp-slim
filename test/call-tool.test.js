import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { handshake, parseToolText, request, spawnProxy, stop } from './helpers.js';

describe('call_tool forwarding and error propagation', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('forwards name and arguments to the upstream tools/call', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: {
        name: 'firecrawl_scrape',
        arguments: { url: 'https://example.com/docs', formats: ['markdown'] },
      },
    });

    assert.equal(response.error, undefined);
    assert.equal(response.result.isError, false);
    const payload = parseToolText(response.result);
    assert.equal(payload.ok, true);
    assert.equal(payload.tool, 'firecrawl_scrape');
    assert.equal(payload.arguments.url, 'https://example.com/docs');
    assert.deepEqual(payload.arguments.formats, ['markdown']);
  });

  it('propagates upstream tool execution errors', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: {
        name: 'firecrawl_scrape',
        arguments: {},
      },
    });

    assert.equal(response.error, undefined);
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /url is required/);
  });

  it('propagates upstream JSON-RPC errors for unknown tools', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'definitely_missing_tool', arguments: {} },
    });

    assert.equal(response.result, undefined);
    assert.equal(response.error.code, -32602);
    assert.match(response.error.message, /Unknown tool: definitely_missing_tool/);
  });

  it('returns a tool error when call_tool is missing a name', async () => {
    proxy = spawnProxy();
    await handshake(proxy);
    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: {},
    });
    assert.equal(response.result.isError, true);
  });
});
