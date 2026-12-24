export const JSONRPC_VERSION = '2.0';

export const ErrorCode = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
};

export const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

export const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
  '2025-11-25',
]);

export function negotiateProtocolVersion(requested) {
  if (typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.has(requested)) {
    return requested;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

export function jsonRpcResult(id, result) {
  return { jsonrpc: JSONRPC_VERSION, id, result };
}

export function jsonRpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: JSONRPC_VERSION, id: id ?? null, error };
}

export function isRequest(message) {
  return Boolean(
    message &&
      typeof message === 'object' &&
      message.jsonrpc === JSONRPC_VERSION &&
      typeof message.method === 'string' &&
      Object.prototype.hasOwnProperty.call(message, 'id'),
  );
}

export function isNotification(message) {
  return Boolean(
    message &&
      typeof message === 'object' &&
      message.jsonrpc === JSONRPC_VERSION &&
      typeof message.method === 'string' &&
      !Object.prototype.hasOwnProperty.call(message, 'id'),
  );
}

export function isResponse(message) {
  return Boolean(
    message &&
      typeof message === 'object' &&
      message.jsonrpc === JSONRPC_VERSION &&
      Object.prototype.hasOwnProperty.call(message, 'id') &&
      (Object.prototype.hasOwnProperty.call(message, 'result') ||
        Object.prototype.hasOwnProperty.call(message, 'error')),
  );
}

export function toolTextResult(payload, isError = false) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: 'text', text }],
    isError,
  };
}

export function oneLineDescription(description) {
  if (!description) return '';
  const line = String(description).split(/\r?\n/, 1)[0].trim();
  if (line.length <= 180) return line;
  return `${line.slice(0, 177)}...`;
}
