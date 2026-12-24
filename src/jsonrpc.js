import { ErrorCode, jsonRpcError } from './protocol.js';

/**
 * Newline-delimited JSON-RPC transport.
 * MCP stdio messages MUST NOT contain embedded newlines; JSON.stringify
 * already emits compact single-line JSON.
 */
export function writeMessage(stream, message) {
  if (!stream || stream.destroyed || stream.writableEnded) return false;
  const line = `${JSON.stringify(message)}\n`;
  return stream.write(line);
}

export function attachLineReader(stream, { onMessage, onParseError, onEnd } = {}) {
  let buffer = '';
  stream.setEncoding('utf8');

  const flushLine = (raw) => {
    let line = raw;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line.trim()) return;
    try {
      const parsed = JSON.parse(line);
      onMessage?.(parsed, line);
    } catch (error) {
      onParseError?.(error, line);
    }
  };

  stream.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      flushLine(line);
    }
  });

  stream.on('end', () => {
    if (buffer.trim()) flushLine(buffer);
    buffer = '';
    onEnd?.();
  });

  stream.on('error', (error) => {
    onParseError?.(error, '');
  });
}

export function parseErrorResponse(id = null) {
  return jsonRpcError(id, ErrorCode.PARSE_ERROR, 'Parse error');
}

export class JsonRpcPeer {
  constructor({
    input,
    output,
    onRequest,
    onNotification,
    onInvalid,
    timeoutMs = 30000,
    emitParseErrors = true,
  }) {
    this.input = input;
    this.output = output;
    this.onRequest = onRequest;
    this.onNotification = onNotification;
    this.onInvalid = onInvalid;
    this.timeoutMs = timeoutMs;
    this.emitParseErrors = emitParseErrors;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;

    attachLineReader(input, {
      onMessage: (message) => this.#dispatch(message),
      onParseError: (error, line) => {
        this.onInvalid?.(error, line);
        if (this.emitParseErrors) {
          writeMessage(this.output, parseErrorResponse(null));
        }
      },
      onEnd: () => this.close(new Error('JSON-RPC input closed')),
    });
  }

  send(message) {
    return writeMessage(this.output, message);
  }

  request(method, params, timeoutMs = this.timeoutMs) {
    if (this.closed) {
      return Promise.reject(new Error('JSON-RPC peer is closed'));
    }
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method };
    if (params !== undefined) payload.params = params;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`JSON-RPC request timed out: ${method}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer, method });
      this.send(payload);
    });
  }

  notify(method, params) {
    const payload = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    this.send(payload);
  }

  close(error) {
    if (this.closed) return;
    this.closed = true;
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error ?? new Error('JSON-RPC peer closed'));
    }
    this.pending.clear();
  }

  #dispatch(message) {
    if (Array.isArray(message)) {
      for (const item of message) this.#dispatch(item);
      return;
    }

    if (!message || typeof message !== 'object') {
      this.onInvalid?.(new Error('Invalid JSON-RPC message'), message);
      return;
    }

    if (Object.prototype.hasOwnProperty.call(message, 'id') &&
        (Object.prototype.hasOwnProperty.call(message, 'result') ||
          Object.prototype.hasOwnProperty.call(message, 'error')) &&
        typeof message.method !== 'string') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) {
        const err = new Error(message.error.message || 'JSON-RPC error');
        err.rpc = message.error;
        err.response = message;
        pending.reject(err);
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (typeof message.method === 'string' && Object.prototype.hasOwnProperty.call(message, 'id')) {
      Promise.resolve()
        .then(() => this.onRequest?.(message))
        .catch((error) => {
          writeMessage(
            this.output,
            jsonRpcError(message.id, ErrorCode.INTERNAL_ERROR, error.message || 'Internal error'),
          );
        });
      return;
    }

    if (typeof message.method === 'string') {
      Promise.resolve()
        .then(() => this.onNotification?.(message))
        .catch(() => {});
    }
  }
}
