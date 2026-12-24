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
    assert.equal(options.tailResults, 12);
    assert.equal(options.scoreRatio, 0.4);
    assert.equal(options.benchmark, true);
    assert.equal(options.command, 'node');
    assert.deepEqual(options.args, ['server.js', '--flag']);
  });

  it('parses tail-results and score-ratio overrides', () => {
    const options = parseArgs([
      '--tail-results',
      '4',
      '--score-ratio=0.25',
      '--',
      'node',
      'server.js',
    ]);
    assert.equal(options.tailResults, 4);
    assert.equal(options.scoreRatio, 0.25);
    assert.equal(options.command, 'node');
  });

  it('passes flags after -- straight through to the upstream command', () => {
    const options = parseArgs([
      '--keep',
      'alpha',
      '--',
      'npx',
      '-y',
      'upstream-server',
      '--help',
      '--version',
      '--keep',
      'not-ours',
      '-y',
      '--benchmark',
    ]);
    assert.equal(options.help, false);
    assert.equal(options.version, false);
    assert.equal(options.benchmark, false);
    assert.deepEqual(options.keep, ['alpha']);
    assert.equal(options.command, 'npx');
    assert.deepEqual(options.args, [
      '-y',
      'upstream-server',
      '--help',
      '--version',
      '--keep',
      'not-ours',
      '-y',
      '--benchmark',
    ]);
  });

  it('accepts a leading -- forwarded by npx before mcp-slim flags', () => {
    const options = parseArgs([
      '--',
      '--keep',
      'alpha',
      '--',
      'node',
      'server.js',
      '--help',
    ]);
    assert.deepEqual(options.keep, ['alpha']);
    assert.equal(options.command, 'node');
    assert.deepEqual(options.args, ['server.js', '--help']);
    assert.equal(options.help, false);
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
