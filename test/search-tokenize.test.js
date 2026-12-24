import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { searchTools, tokenize } from '../src/search.js';

const TOOLS = [
  {
    name: 'createPullRequest',
    description: 'Create a GitHub pull request.',
    inputSchema: {
      type: 'object',
      properties: {
        pullRequestTitle: { type: 'string', description: 'Title of the pull request.' },
        repositoryName: { type: 'string', description: 'Target repository.' },
      },
    },
  },
  {
    name: 'firecrawl_scrape',
    description: 'Scrape a URL into markdown.',
    inputSchema: {
      type: 'object',
      properties: {
        targetUrl: { type: 'string', description: 'Absolute URL to scrape.' },
      },
    },
  },
  {
    name: 'get-file',
    description: 'Read a file from disk.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Relative path of the file to read.' },
      },
    },
  },
  {
    name: 'parseHTTPResponse',
    description: 'Parse an HTTP response body.',
    inputSchema: { type: 'object', properties: {} },
  },
];

describe('search tokenizer and ranking', () => {
  it('splits camelCase, snake_case, kebab-case, and acronyms', () => {
    assert.deepEqual(tokenize('createPullRequest'), ['create', 'pull', 'request']);
    assert.deepEqual(tokenize('firecrawl_scrape'), ['firecrawl', 'scrape']);
    assert.deepEqual(tokenize('get-file'), ['get', 'file']);
    assert.deepEqual(tokenize('parseHTTPResponse'), ['parse', 'http', 'response']);
    assert.deepEqual(tokenize('pullRequestTitle'), ['pull', 'request', 'title']);
  });

  it('finds camelCase tools from spaced or camelCase queries', () => {
    assert.equal(searchTools(TOOLS, 'create pull request', 1)[0].tool.name, 'createPullRequest');
    assert.equal(searchTools(TOOLS, 'createPullRequest', 1)[0].tool.name, 'createPullRequest');
  });

  it('finds snake_case and kebab-case tools', () => {
    assert.equal(searchTools(TOOLS, 'firecrawl scrape', 1)[0].tool.name, 'firecrawl_scrape');
    assert.equal(searchTools(TOOLS, 'firecrawl_scrape', 1)[0].tool.name, 'firecrawl_scrape');
    assert.equal(searchTools(TOOLS, 'get file', 1)[0].tool.name, 'get-file');
    assert.equal(searchTools(TOOLS, 'get-file', 1)[0].tool.name, 'get-file');
  });

  it('matches parameter names and descriptions', () => {
    assert.equal(searchTools(TOOLS, 'pullRequestTitle', 1)[0].tool.name, 'createPullRequest');
    assert.equal(searchTools(TOOLS, 'relative path file', 1)[0].tool.name, 'get-file');
    assert.equal(searchTools(TOOLS, 'absolute url scrape', 1)[0].tool.name, 'firecrawl_scrape');
  });
});
