import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { handshake, parseToolText, request, spawnProxy, stop } from './helpers.js';

describe('--keep passthrough', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('exposes kept tools alongside the meta-tools and forwards direct calls', async () => {
    proxy = spawnProxy(['--keep', 'browser_click,firecrawl_scrape']);
    await handshake(proxy);

    const listed = await request(proxy, 2, 'tools/list', {});
    const names = listed.result.tools.map((tool) => tool.name);
    assert.deepEqual(names, ['search_tools', 'call_tool', 'browser_click', 'firecrawl_scrape']);

    const click = listed.result.tools.find((tool) => tool.name === 'browser_click');
    assert.ok(click.inputSchema.properties.ref);
    assert.match(click.description, /Click an element/);

    const direct = await request(proxy, 3, 'tools/call', {
      name: 'browser_click',
      arguments: { ref: 'e12', element: 'Submit button' },
    });
    const payload = parseToolText(direct.result);
    assert.equal(payload.tool, 'browser_click');
    assert.equal(payload.arguments.ref, 'e12');
  });

  it('still hides tools that were not kept', async () => {
    proxy = spawnProxy(['--keep', 'browser_click']);
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'notion_search',
      arguments: { query: 'roadmap' },
    });
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /Unknown tool: notion_search/);
  });
});
