import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ToolCatalog } from '../src/catalog.js';
import { handshake, parseToolText, request, spawnProxy, stop } from './helpers.js';

function schemaAttachment(result) {
  const texts = (result?.content ?? [])
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text);
  for (const text of texts) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && parsed.inputSchema) return parsed;
    } catch {
      // original upstream error text may not be JSON
    }
  }
  return null;
}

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
    assert.equal(response.result.content.length, 1);
    const payload = parseToolText(response.result);
    assert.equal(payload.ok, true);
    assert.equal(payload.tool, 'firecrawl_scrape');
    assert.equal(payload.arguments.url, 'https://example.com/docs');
    assert.deepEqual(payload.arguments.formats, ['markdown']);
    assert.equal(schemaAttachment(response.result), null);
  });

  it('leaves a successful upstream tool response untouched', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: {
        name: 'browser_click',
        arguments: { ref: 'e12', element: 'Submit button' },
      },
    });

    assert.equal(response.error, undefined);
    assert.equal(response.result.isError, false);
    assert.deepEqual(Object.keys(response.result).sort(), ['content', 'isError']);
    assert.equal(response.result.content.length, 1);
    const payload = parseToolText(response.result);
    assert.equal(payload.ok, true);
    assert.equal(payload.tool, 'browser_click');
    assert.equal(payload.arguments.ref, 'e12');
    assert.equal(JSON.stringify(payload).includes('inputSchema'), false);
  });

  it('attaches the cached inputSchema when upstream returns isError: true', async () => {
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
    const attached = schemaAttachment(response.result);
    assert.ok(attached, 'expected cached inputSchema on the error result');
    assert.equal(attached.tool, 'firecrawl_scrape');
    assert.equal(attached.inputSchema.type, 'object');
    assert.ok(attached.inputSchema.properties.url);
    assert.ok(attached.inputSchema.required.includes('url'));
    assert.match(attached.hint, /inputSchema/);
  });

  it('attaches the cached inputSchema when upstream returns a JSON-RPC error', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: {
        name: 'browser_click',
        arguments: {},
      },
    });

    assert.equal(response.error, undefined);
    assert.equal(response.result.isError, true);
    const payload = parseToolText(response.result);
    assert.equal(payload.code, -32602);
    assert.match(payload.error, /Invalid params: ref is required/);
    assert.equal(payload.tool, 'browser_click');
    assert.equal(payload.inputSchema.type, 'object');
    assert.ok(payload.inputSchema.properties.ref);
    assert.match(payload.hint, /inputSchema/);
  });

  it('returns a catalog error for an unknown call_tool name instead of forwarding', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'definitely_missing_tool', arguments: {} },
    });

    assert.equal(response.error, undefined);
    assert.equal(response.result.isError, true);
    const payload = parseToolText(response.result);
    assert.match(payload.error, /Unknown upstream tool: definitely_missing_tool/);
    assert.match(payload.hint, /search_tools/);
    assert.equal(payload.inputSchema, undefined);
  });

  it('suggests close catalog names when call_tool is given a misspelled tool', async () => {
    proxy = spawnProxy();
    await handshake(proxy);

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'firecrawl_scrap', arguments: { url: 'https://example.com' } },
    });

    assert.equal(response.error, undefined);
    assert.equal(response.result.isError, true);
    const payload = parseToolText(response.result);
    assert.match(payload.error, /Unknown upstream tool: firecrawl_scrap/);
    assert.ok(Array.isArray(payload.suggestions));
    assert.ok(payload.suggestions.includes('firecrawl_scrape'));
    assert.match(payload.hint, /search_tools/);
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

describe('ToolCatalog lookup and suggestions', () => {
  it('returns cached tools by exact name and suggests close matches', () => {
    const catalog = new ToolCatalog({
      tools: [
        { name: 'firecrawl_scrape', description: 'Scrape a URL', inputSchema: { type: 'object' } },
        { name: 'firecrawl_crawl', description: 'Crawl a site', inputSchema: { type: 'object' } },
        { name: 'browser_click', description: 'Click an element', inputSchema: { type: 'object' } },
      ],
    });

    assert.equal(catalog.getTool('firecrawl_scrape')?.name, 'firecrawl_scrape');
    assert.equal(catalog.getTool('missing'), undefined);
    assert.equal(catalog.suggestNames('Firecrawl_Scrape')[0], 'firecrawl_scrape');
    assert.ok(catalog.suggestNames('firecrawl_scrap').includes('firecrawl_scrape'));
  });
});
