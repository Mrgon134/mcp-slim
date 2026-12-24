import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { handshake, parseToolText, request, spawnProxy, stop } from './helpers.js';

describe('search_tools relevance ranking and schema return', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('ranks browser click above unrelated tools and returns exact schemas', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'click button browser mouse' },
    });
    const payload = parseToolText(response.result);
    assert.ok(payload.results.length >= 1);
    assert.equal(payload.results[0].name, 'browser_click');
    assert.equal(typeof payload.results[0].description, 'string');
    assert.equal(payload.results[0].description.includes('\n'), false);
    assert.equal(payload.results[0].inputSchema.type, 'object');
    assert.ok(payload.results[0].inputSchema.properties.ref);
    assert.ok(payload.results[0].inputSchema.properties.selector);
    assert.ok(!payload.results.some((item) => item.name === 'firecrawl_scrape' && item.score > payload.results[0].score));
  });

  it('ranks Notion database queries for a database keyword search', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'query notion database filter sorts' },
    });
    const payload = parseToolText(response.result);
    const names = payload.results.map((item) => item.name);
    assert.ok(names.includes('notion_query_database'));
    assert.equal(names[0], 'notion_query_database');
    const match = payload.results.find((item) => item.name === 'notion_query_database');
    assert.ok(match.inputSchema.properties.database_id);
    assert.ok(match.inputSchema.required.includes('database_id'));
  });

  it('honors --max-results', async () => {
    proxy = spawnProxy(['--max-results', '2']);
    await handshake(proxy);

    const listed = await request(proxy, 2, 'tools/list', {});
    const searchTool = listed.result.tools.find((tool) => tool.name === 'search_tools');
    assert.equal(searchTool.inputSchema.properties.limit.maximum, 2);
    assert.equal(searchTool.inputSchema.properties.exclude.type, 'array');

    const response = await request(proxy, 3, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'browser page', limit: 5 },
    });
    const payload = parseToolText(response.result);
    assert.equal(payload.results.length, 2);
  });

  it('returns a tool error when query is missing', async () => {
    proxy = spawnProxy();
    await handshake(proxy);
    const response = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: {},
    });
    assert.equal(response.result.isError, true);
  });
});
