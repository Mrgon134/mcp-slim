import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ToolCatalog } from '../src/catalog.js';
import { normalizeExcludeSet } from '../src/search.js';
import { EVAL_TOOLS } from '../eval/catalog.js';
import { handshake, parseToolText, request, spawnProxy, stop } from './helpers.js';

describe('search_tools exclude and names-only tail', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('returns full hits plus a compact also_matching tail', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'browser page' },
    });
    const payload = parseToolText(response.result);
    assert.ok(payload.results.length >= 1);
    assert.equal(typeof payload.results[0].description, 'string');
    assert.equal(payload.results[0].inputSchema.type, 'object');
    assert.ok(Array.isArray(payload.also_matching));
    assert.ok(payload.also_matching.length >= 1);
    for (const name of payload.also_matching) {
      assert.equal(typeof name, 'string');
    }
    const fullNames = new Set(payload.results.map((item) => item.name));
    for (const name of payload.also_matching) {
      assert.equal(fullNames.has(name), false);
    }
  });

  it('lets a model fetch a tail tool schema by exact name', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const first = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'browser page' },
    });
    const payload = parseToolText(first.result);
    const tailName = payload.also_matching[0];
    assert.equal(typeof tailName, 'string');

    const second = await request(proxy, 3, 'tools/call', {
      name: 'search_tools',
      arguments: { query: tailName },
    });
    const schemaPayload = parseToolText(second.result);
    assert.equal(schemaPayload.results[0].name, tailName);
    assert.equal(schemaPayload.results[0].inputSchema.type, 'object');
  });

  it('excludes tool names case-insensitively from results and the tail', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: {
        query: 'browser page',
        exclude: ['BROWSER_WAIT_FOR', 'browser_take_screenshot'],
      },
    });
    const payload = parseToolText(response.result);
    const names = [
      ...payload.results.map((item) => item.name),
      ...payload.also_matching,
    ];
    assert.equal(names.includes('browser_wait_for'), false);
    assert.equal(names.includes('browser_take_screenshot'), false);
    assert.ok(payload.results.length >= 1);
  });

  it('rejects invalid exclude values', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'browser click', exclude: 'browser_click' },
    });
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /exclude must be an array/);
  });

  it('honors --tail-results 0 by omitting the names-only tail', async () => {
    proxy = spawnProxy(['--tail-results', '0']);
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'browser page' },
    });
    const payload = parseToolText(response.result);
    assert.deepEqual(payload.also_matching, []);
    assert.ok(payload.results.length >= 1);
  });
});

describe('exclude validation and catalog cutoff', () => {
  it('normalizes exclude names and ignores blanks', () => {
    const excluded = normalizeExcludeSet([' Browser_Click ', '', 'notion_search']);
    assert.equal(excluded.has('browser_click'), true);
    assert.equal(excluded.has('notion_search'), true);
  });

  it('throws on non-array or non-string exclude entries', () => {
    assert.throws(() => normalizeExcludeSet('browser_click'), /array of tool names/);
    assert.throws(() => normalizeExcludeSet([1]), /must be strings/);
  });

  it('keeps excluded tools out of both full results and also_matching', () => {
    const catalog = new ToolCatalog({ tools: EVAL_TOOLS });
    const payload = catalog.search('create a github issue', undefined, ['github_create_issue']);
    const names = [...payload.results.map((item) => item.name), ...payload.also_matching];
    assert.equal(names.includes('github_create_issue'), false);
  });
});
