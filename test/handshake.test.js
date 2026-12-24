import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { handshake, request, spawnProxy, stop } from './helpers.js';

describe('stdio JSON-RPC handshake', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('completes initialize, tools/list, and tools/call', async () => {
    proxy = spawnProxy();
    const init = await handshake(proxy);

    assert.equal(init.jsonrpc, '2.0');
    assert.equal(init.id, 1);
    assert.equal(init.result.serverInfo.name, 'mcp-slim');
    assert.equal(init.result.protocolVersion, '2024-11-05');
    assert.ok(init.result.capabilities.tools);
    assert.match(init.result.instructions, /search_tools/);

    const listed = await request(proxy, 2, 'tools/list', {});
    assert.equal(listed.error, undefined);
    const names = listed.result.tools.map((tool) => tool.name);
    assert.deepEqual(names, ['search_tools', 'call_tool']);
    for (const tool of listed.result.tools) {
      assert.equal(typeof tool.description, 'string');
      assert.equal(tool.inputSchema.type, 'object');
    }

    const ping = await request(proxy, 3, 'ping');
    assert.deepEqual(ping.result, {});

    const searched = await request(proxy, 4, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'scrape url markdown' },
    });
    assert.equal(searched.error, undefined);
    assert.equal(searched.result.isError, false);
    const payload = JSON.parse(searched.result.content[0].text);
    assert.ok(payload.results.length >= 1);
    assert.equal(payload.results[0].name, 'firecrawl_scrape');
    assert.equal(payload.results[0].inputSchema.type, 'object');
  });
});
