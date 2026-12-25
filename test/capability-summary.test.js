import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  TOPIC_LIST_MAX_CHARS,
  boundTopicList,
  extractCapabilityTopics,
  formatCapabilitySummary,
  summarizeHiddenTools,
} from '../src/capability-summary.js';
import { ToolCatalog, measureToolsList } from '../src/catalog.js';
import {
  PROTOCOL_SERVER,
  handshake,
  request,
  requestCollecting,
  spawnProxy,
  stop,
  waitForNotification,
} from './helpers.js';

function tool(name) {
  return {
    name,
    description: `${name} description`,
    inputSchema: { type: 'object', properties: {} },
  };
}

function searchDescription(catalog) {
  return catalog.toolsListResult().tools.find((item) => item.name === 'search_tools').description;
}

describe('hidden-tool capability summary', () => {
  it('extracts domain topics from snake_case, camelCase, and kebab-case names', () => {
    const topics = extractCapabilityTopics([
      'github_create_issue',
      'github_list_issues',
      'createPullRequest',
      'get-file',
      'list_branches',
    ]);
    assert.ok(topics.includes('github'));
    assert.ok(topics.includes('issue'));
    assert.ok(topics.includes('issues'));
    assert.ok(topics.includes('pull'));
    assert.ok(topics.includes('request'));
    assert.ok(topics.includes('file'));
    assert.ok(topics.includes('branches'));
  });

  it('filters generic verbs when domain nouns exist', () => {
    const topics = extractCapabilityTopics([
      'github_get_issue',
      'github_list_issues',
      'github_create_issue',
      'github_update_issue',
      'github_delete_issue',
      'github_set_labels',
      'github_run_workflow',
      'github_check_status',
      'github_search_code',
      'github_read_file',
      'github_write_file',
    ]);
    for (const verb of [
      'get',
      'list',
      'create',
      'update',
      'delete',
      'set',
      'run',
      'check',
      'search',
      'read',
      'write',
    ]) {
      assert.equal(topics.includes(verb), false, verb);
    }
    assert.ok(topics.includes('github'));
    assert.ok(topics.includes('issue'));
    assert.ok(topics.includes('file'));
  });

  it('keeps generic verbs when no domain nouns remain', () => {
    const topics = extractCapabilityTopics(['get', 'list', 'search']);
    assert.deepEqual(topics, ['get', 'list', 'search']);
  });

  it('ranks topics by frequency and breaks ties alphabetically', () => {
    const topics = extractCapabilityTopics([
      'repo_issue_open',
      'repo_issue_close',
      'repo_issue_comment',
      'repo_pull_open',
      'alpha_zeta',
      'beta_mu',
    ]);
    assert.equal(topics[0], 'repo');
    assert.ok(topics.indexOf('alpha') < topics.indexOf('beta'));
    assert.ok(topics.indexOf('issue') < topics.indexOf('pull'));
    assert.ok(topics.indexOf('mu') < topics.indexOf('zeta'));
    assert.ok(topics.indexOf('close') < topics.indexOf('comment'));
    const tiedPrefixes = topics.filter((topic) => topic === 'alpha' || topic === 'beta');
    assert.deepEqual(tiedPrefixes, ['alpha', 'beta']);
  });

  it('caps the topic list on huge catalogs and stays deterministic', () => {
    const names = Array.from({ length: 240 }, (_, i) => `domain${String(i).padStart(3, '0')}_resource_item`);
    const first = extractCapabilityTopics(names);
    const second = extractCapabilityTopics(names);
    assert.deepEqual(first, second);

    const bounded = boundTopicList(first);
    assert.ok(bounded.length <= TOPIC_LIST_MAX_CHARS, `topic list ${bounded.length}`);
    assert.match(bounded, /\.\.\.$/);

    const summary = summarizeHiddenTools(names.map(tool));
    const topicPart = summary.slice(summary.indexOf(': ') + 2);
    assert.ok(topicPart.length <= TOPIC_LIST_MAX_CHARS);
    assert.ok(summary.length < 280);
    assert.match(summary, /Available via search_tools \(240 tools\): /);
  });

  it('omits the summary when there are 0 hidden tools', () => {
    assert.equal(summarizeHiddenTools([]), '');
    assert.equal(formatCapabilitySummary({ hiddenCount: 0, topics: ['issues'] }), '');

    const empty = new ToolCatalog({ tools: [] });
    assert.equal(searchDescription(empty).includes('Available via search_tools'), false);

    const keptAll = new ToolCatalog({
      tools: [tool('github_create_issue'), tool('github_list_pulls')],
      keep: ['github_create_issue', 'github_list_pulls'],
    });
    assert.equal(searchDescription(keptAll).includes('Available via search_tools'), false);
  });

  it('excludes --keep tools from the hidden count and topic list', () => {
    const catalog = new ToolCatalog({
      tools: [
        tool('github_create_issue'),
        tool('github_list_pulls'),
        tool('github_list_repos'),
        tool('slack_post_message'),
      ],
      keep: ['slack_post_message'],
      serverName: 'github-mcp',
    });
    const description = searchDescription(catalog);
    assert.match(description, /Available via search_tools \(3 tools on github-mcp\): /);
    assert.match(description, /github/);
    assert.match(description, /issue/);
    assert.equal(description.includes('slack'), false);
    assert.equal(description.includes('message'), false);
  });

  it('appends a compact 1-line summary to search_tools in tools/list', () => {
    const catalog = new ToolCatalog({
      tools: [tool('github_create_issue'), tool('github_list_pulls'), tool('github_list_repos')],
      serverName: 'github',
    });
    const listed = catalog.toolsListResult();
    const search = listed.tools.find((item) => item.name === 'search_tools');
    assert.equal(search.description.includes('\n'), false);
    assert.match(
      search.description,
      /Available via search_tools \(3 tools on github\): github, issue, pulls, repos$/,
    );
    const after = measureToolsList(listed);
    const without = measureToolsList({
      tools: listed.tools.map((item) =>
        item.name === 'search_tools'
          ? { ...item, description: item.description.replace(/ Available via search_tools.*$/, '') }
          : item,
      ),
    });
    assert.ok(after.bytes - without.bytes <= 150, `added ${after.bytes - without.bytes} bytes`);
  });
});

describe('search_tools capability summary over stdio', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('includes hidden tool count, server name, and topics in tools/list', async () => {
    proxy = spawnProxy();
    await handshake(proxy);
    const listed = await request(proxy, 2, 'tools/list', {});
    const search = listed.result.tools.find((item) => item.name === 'search_tools');
    assert.match(search.description, /Available via search_tools \(35 tools on mock-bloated-mcp\): /);
    assert.match(search.description, /browser/);
    assert.match(search.description, /firecrawl/);
    assert.match(search.description, /notion/);
    assert.equal(search.description.includes('\n'), false);

    const topicPart = search.description.slice(search.description.indexOf('Available via search_tools'));
    assert.ok(topicPart.length <= 160, `summary ${topicPart.length} chars`);
  });

  it('omits kept tools from the advertised hidden count', async () => {
    proxy = spawnProxy(['--keep', 'browser_click,firecrawl_scrape']);
    await handshake(proxy);
    const listed = await request(proxy, 2, 'tools/list', {});
    const search = listed.result.tools.find((item) => item.name === 'search_tools');
    assert.match(search.description, /Available via search_tools \(33 tools on mock-bloated-mcp\): /);
  });

  it('refreshes the summary after notifications/tools/list_changed', async () => {
    proxy = spawnProxy([], { server: PROTOCOL_SERVER });
    await handshake(proxy);

    const before = await request(proxy, 2, 'tools/list', {});
    const beforeSearch = before.result.tools.find((item) => item.name === 'search_tools');
    assert.match(
      beforeSearch.description,
      /Available via search_tools \(9 tools on mcp-slim-protocol-fixture\): /,
    );
    assert.equal(beforeSearch.description.includes('refresh'), false);

    const mutated = await requestCollecting(proxy, 3, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'mutate_catalog', arguments: {} },
    });
    assert.equal(mutated.response.error, undefined);

    let sawListChanged = mutated.notifications.some(
      (message) => message.method === 'notifications/tools/list_changed',
    );
    if (!sawListChanged) {
      const notification = await waitForNotification(proxy, 'notifications/tools/list_changed');
      sawListChanged = notification.method === 'notifications/tools/list_changed';
    }
    assert.equal(sawListChanged, true);

    const after = await request(proxy, 4, 'tools/list', {});
    const afterSearch = after.result.tools.find((item) => item.name === 'search_tools');
    assert.match(
      afterSearch.description,
      /Available via search_tools \(10 tools on mcp-slim-protocol-fixture\): /,
    );
    assert.notEqual(afterSearch.description, beforeSearch.description);
    assert.match(afterSearch.description, /added/);
  });
});
