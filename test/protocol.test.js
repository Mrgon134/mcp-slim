import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  PROTOCOL_SERVER,
  handshake,
  parseToolText,
  request,
  requestCollecting,
  readMessage,
  send,
  spawnProxy,
  stop,
  waitForNotification,
} from './helpers.js';

function spawnProtocol(options = {}) {
  return spawnProxy(options.extraArgs ?? [], {
    server: PROTOCOL_SERVER,
    serverArgs: options.serverArgs ?? [],
    env: options.env,
  });
}

describe('MCP protocol compatibility', () => {
  let proxy;

  afterEach(async () => {
    await stop(proxy);
    proxy = null;
  });

  it('advertises upstream resources, prompts, logging, and tools.listChanged', async () => {
    proxy = spawnProtocol();
    const init = await handshake(proxy);
    assert.equal(init.result.capabilities.tools.listChanged, true);
    assert.equal(init.result.capabilities.resources.subscribe, true);
    assert.equal(init.result.capabilities.resources.listChanged, true);
    assert.equal(init.result.capabilities.prompts.listChanged, true);
    assert.ok(init.result.capabilities.logging);
    assert.ok(init.result.capabilities.completions);
  });

  it('does not invent resource capabilities the mock catalog server lacks', async () => {
    proxy = spawnProxy();
    const init = await handshake(proxy);
    assert.ok(init.result.capabilities.tools);
    assert.equal(init.result.capabilities.resources, undefined);
    assert.equal(init.result.capabilities.prompts, undefined);
    assert.equal(init.result.capabilities.logging, undefined);
  });

  it('forwards resources, prompts, completions, and logging requests upstream', async () => {
    proxy = spawnProtocol();
    await handshake(proxy);

    const listed = await request(proxy, 2, 'resources/list', {});
    assert.equal(listed.error, undefined);
    assert.equal(listed.result.resources[0].uri, 'memo://hello');

    const read = await request(proxy, 3, 'resources/read', { uri: 'memo://hello' });
    assert.equal(read.result.contents[0].text, 'hello from resource 你好');

    const templates = await request(proxy, 4, 'resources/templates/list', {});
    assert.equal(templates.result.resourceTemplates[0].uriTemplate, 'memo://{id}');

    const subscribed = await request(proxy, 5, 'resources/subscribe', { uri: 'memo://hello' });
    assert.deepEqual(subscribed.result, {});

    const unsubscribed = await request(proxy, 6, 'resources/unsubscribe', { uri: 'memo://hello' });
    assert.deepEqual(unsubscribed.result, {});

    const prompts = await request(proxy, 7, 'prompts/list', {});
    assert.equal(prompts.result.prompts[0].name, 'summarize');

    const prompt = await request(proxy, 8, 'prompts/get', {
      name: 'summarize',
      arguments: { topic: 'mcp-slim' },
    });
    assert.match(prompt.result.messages[0].content.text, /mcp-slim/);

    const completion = await request(proxy, 9, 'completion/complete', {
      ref: { type: 'ref/prompt', name: 'summarize' },
      argument: { name: 'topic', value: 'al' },
    });
    assert.deepEqual(completion.result.completion.values, ['alpha', 'alpine']);

    const logging = await request(proxy, 10, 'logging/setLevel', { level: 'debug' });
    assert.deepEqual(logging.result, {});
  });

  it('refreshes the catalog on notifications/tools/list_changed and forwards the notification', async () => {
    proxy = spawnProtocol();
    await handshake(proxy);

    const before = await request(proxy, 2, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'added_after_refresh' },
    });
    const beforePayload = parseToolText(before.result);
    assert.equal(beforePayload.results.some((item) => item.name === 'added_after_refresh'), false);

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

    const after = await request(proxy, 4, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'added after refresh' },
    });
    const afterPayload = parseToolText(after.result);
    assert.equal(afterPayload.results[0].name, 'added_after_refresh');
  });

  it('forwards upstream progress, logging, resource, and prompt notifications', async () => {
    proxy = spawnProtocol();
    await handshake(proxy);

    const emitted = await requestCollecting(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'emit_notifications', arguments: {} },
    });
    assert.equal(emitted.response.error, undefined);

    const methods = new Set(emitted.notifications.map((message) => message.method));
    for (const method of [
      'notifications/progress',
      'notifications/message',
      'notifications/resources/updated',
      'notifications/resources/list_changed',
      'notifications/prompts/list_changed',
    ]) {
      if (!methods.has(method)) {
        const notification = await waitForNotification(proxy, method);
        methods.add(notification.method);
      }
    }

    assert.equal(methods.has('notifications/progress'), true);
    assert.equal(methods.has('notifications/message'), true);
    assert.equal(methods.has('notifications/resources/updated'), true);
    assert.equal(methods.has('notifications/resources/list_changed'), true);
    assert.equal(methods.has('notifications/prompts/list_changed'), true);
  });

  it('forwards host notifications/cancelled to the upstream server', async () => {
    proxy = spawnProtocol();
    await handshake(proxy);

    send(proxy, {
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 99, reason: 'user aborted' },
    });

    const response = await request(proxy, 2, 'tools/call', {
      name: 'call_tool',
      arguments: { name: 'get_cancelled', arguments: {} },
    });
    const payload = parseToolText(response.result);
    assert.equal(payload.cancelled.length, 1);
    assert.equal(payload.cancelled[0].requestId, 99);
    assert.equal(payload.cancelled[0].reason, 'user aborted');
  });

  it('pages through upstream tools/list nextCursor values', async () => {
    proxy = spawnProtocol({ env: { MCP_SLIM_PAGE_SIZE: '2' } });
    await handshake(proxy);

    const listed = await request(proxy, 2, 'tools/list', {});
    assert.deepEqual(
      listed.result.tools.map((tool) => tool.name),
      ['search_tools', 'call_tool'],
    );
    assert.equal(listed.result.nextCursor, undefined);

    const searched = await request(proxy, 3, 'tools/call', {
      name: 'search_tools',
      arguments: { query: 'ask roots', limit: 5 },
    });
    const payload = parseToolText(searched.result);
    assert.equal(payload.results.some((item) => item.name === 'ask_roots'), true);
  });

  it('forwards upstream roots/list requests to the host', async () => {
    proxy = spawnProtocol();
    await handshake(proxy);

    send(proxy, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'call_tool', arguments: { name: 'ask_roots', arguments: {} } },
    });

    const first = await requestCollectingRoots(proxy);
    assert.equal(first.rootsRequest.method, 'roots/list');
    send(proxy, {
      jsonrpc: '2.0',
      id: first.rootsRequest.id,
      result: { roots: [{ uri: 'file:///tmp/workspace', name: 'workspace' }] },
    });

    const toolResponse = first.toolResponse ?? (await waitForResponse(proxy, 2));
    const payload = parseToolText(toolResponse.result);
    assert.equal(payload.roots.roots[0].name, 'workspace');
  });
});

async function requestCollectingRoots(state) {
  const deadline = Date.now() + 8000;
  let toolResponse = null;
  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    const message = await readMessage(state, remaining);
    if (message.method === 'roots/list') {
      return { rootsRequest: message, toolResponse };
    }
    if (message.id === 2) toolResponse = message;
  }
  throw new Error(`Timed out waiting for roots/list. stderr=${state.stderr}`);
}

async function waitForResponse(state, id) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    const message = await readMessage(state, remaining);
    if (message.id === id) return message;
  }
  throw new Error(`Timed out waiting for response ${id}. stderr=${state.stderr}`);
}
