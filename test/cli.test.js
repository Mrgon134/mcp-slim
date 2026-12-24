import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseArgs } from '../src/cli.js';
import { searchTools } from '../src/search.js';

describe('CLI parsing and BM25 unit checks', () => {
  it('parses keep, max-results, benchmark, and upstream command', () => {
    const options = parseArgs([
      '--keep',
      'a,b',
      '--max-results',
      '7',
      '--benchmark',
      '--',
      'node',
      'server.js',
      '--flag',
    ]);
    assert.deepEqual(options.keep, ['a', 'b']);
    assert.equal(options.maxResults, 7);
    assert.equal(options.benchmark, true);
    assert.equal(options.command, 'node');
    assert.deepEqual(options.args, ['server.js', '--flag']);
  });

  it('ranks exact tool-name tokens first', () => {
    const tools = [
      { name: 'firecrawl_scrape', description: 'Scrape a URL', inputSchema: { type: 'object', properties: { url: { type: 'string' } } } },
      { name: 'browser_click', description: 'Click a page element', inputSchema: { type: 'object', properties: { ref: { type: 'string' } } } },
      { name: 'notion_search', description: 'Search Notion pages', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
    ];
    const ranked = searchTools(tools, 'browser click', 2);
    assert.equal(ranked[0].tool.name, 'browser_click');
  });
});
