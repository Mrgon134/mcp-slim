import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { attachLineReader, JsonRpcPeer } from '../src/jsonrpc.js';

function collectMessages(stream) {
  const messages = [];
  const errors = [];
  let ended = false;
  attachLineReader(stream, {
    onMessage: (message) => messages.push(message),
    onParseError: (error, line) => errors.push({ error, line }),
    onEnd: () => {
      ended = true;
    },
  });
  return {
    messages,
    errors,
    get ended() {
      return ended;
    },
  };
}

describe('JSON-RPC framing', () => {
  it('reassembles chunked and split lines', async () => {
    const stream = new PassThrough();
    const collected = collectMessages(stream);
    stream.write('{"jsonrpc":"2.0","id":1');
    stream.write(',"method":"ping"}\n{"jsonrpc":"2.0","id":2,"method":"ping"}\n');
    stream.end();
    await new Promise((resolve) => stream.on('end', resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(collected.errors.length, 0);
    assert.equal(collected.messages.length, 2);
    assert.equal(collected.messages[0].id, 1);
    assert.equal(collected.messages[1].id, 2);
  });

  it('decodes multi-byte UTF-8 characters split across chunk boundaries', async () => {
    const stream = new PassThrough();
    const collected = collectMessages(stream);
    const payload = Buffer.from('{"jsonrpc":"2.0","method":"notifications/message","params":{"data":"你好"}}\n', 'utf8');
    const ni = payload.indexOf(Buffer.from('你', 'utf8'));
    assert.ok(ni > 0);
    stream.write(payload.subarray(0, ni + 1));
    stream.write(payload.subarray(ni + 1));
    stream.end();
    await new Promise((resolve) => stream.on('end', resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(collected.errors.length, 0, collected.errors.map((item) => item.error.message).join('; '));
    assert.equal(collected.messages.length, 1);
    assert.equal(collected.messages[0].params.data, '你好');
  });

  it('parses large payloads without truncation', async () => {
    const stream = new PassThrough();
    const collected = collectMessages(stream);
    const text = 'x'.repeat(512 * 1024);
    const line = `${JSON.stringify({ jsonrpc: '2.0', id: 7, result: { text } })}\n`;
    const buf = Buffer.from(line, 'utf8');
    stream.write(buf.subarray(0, 1000));
    stream.write(buf.subarray(1000, 200000));
    stream.write(buf.subarray(200000));
    stream.end();
    await new Promise((resolve) => stream.on('end', resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(collected.errors.length, 0);
    assert.equal(collected.messages[0].result.text.length, text.length);
  });

  it('matches numeric and string response ids', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const peer = new JsonRpcPeer({ input, output, timeoutMs: 1000 });
    const pending = peer.request('ping');
    output.read();
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: '1', result: {} })}\n`);
    const result = await pending;
    assert.deepEqual(result, {});
    peer.close();
  });
});
