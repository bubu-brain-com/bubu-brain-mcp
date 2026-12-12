#!/usr/bin/env node
// BUBU Brain stdio -> Streamable HTTP adapter. Node.js 20 or newer; no packages.
// Only JSON-RPC messages go to stdout. Authentication stays in HTTP headers.
import { readFileSync, realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const MAX_BYTES = 16 * 1024 * 1024;
class BridgeError extends Error {
  constructor(message, code = -32000) { super(message); this.code = code; }
}
const requestIds = message => (Array.isArray(message) ? message : [message])
  .filter(item => item && typeof item.method === 'string' && Object.hasOwn(item, 'id'))
  .map(item => item.id);
const isRpc = value => value && typeof value === 'object' && !Array.isArray(value)
  && value.jsonrpc === '2.0' && (typeof value.method === 'string'
    || (Object.hasOwn(value, 'id') && (Object.hasOwn(value, 'result') || Object.hasOwn(value, 'error'))));

export function createTransport({ endpoint, apiKey, tenantId, timeoutMs = 30000, emit }) {
  let url;
  try { url = new URL(endpoint); } catch { throw new BridgeError('BUBU_MCP_URL must be a complete HTTP or HTTPS URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search)
    throw new BridgeError('BUBU_MCP_URL must use HTTP or HTTPS without credentials, query parameters or a fragment.');
  if (url.protocol === 'http:' && !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
    throw new BridgeError('Use HTTPS for non-loopback MCP endpoints.');
  if (url.pathname === '/') throw new BridgeError('Include the MCP endpoint path, normally /mcp.');
  if (!apiKey?.trim() || /[\r\n]/.test(apiKey)) throw new BridgeError('A valid BUBU_API_KEY or BUBU_API_KEY_FILE is required.');
  if (tenantId && !/^[A-Za-z0-9_-]{1,128}$/.test(tenantId)) throw new BridgeError('BUBU_TENANT_ID contains invalid characters.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000) throw new BridgeError('BUBU_TIMEOUT_MS must be between 1 and 600000.');
  let sessionId, protocolVersion;
  const headers = () => ({
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    'X-API-Key': apiKey,
    ...(tenantId ? { 'X-Tenant-Id': tenantId } : {}),
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
    ...(protocolVersion ? { 'MCP-Protocol-Version': protocolVersion } : {}),
  });
  function accept(message, waiting, initializeId) {
    const list = Array.isArray(message) ? message : [message];
    if (!list.length || list.some(item => !isRpc(item))) throw new BridgeError('The server returned an invalid JSON-RPC message.');
    for (const item of list) {
      if (Object.hasOwn(item, 'result') || Object.hasOwn(item, 'error')) {
        if (!waiting.has(JSON.stringify(item.id))) throw new BridgeError('The server returned a response for an unexpected request.');
        waiting.delete(JSON.stringify(item.id));
        if (item.id === initializeId && typeof item.result?.protocolVersion === 'string')
          protocolVersion = item.result.protocolVersion;
      }
      emit(item);
    }
  }
  async function send(message) {
    const list = Array.isArray(message) ? message : [message];
    if (!list.length || list.some(item => !isRpc(item))) throw new BridgeError('Invalid JSON-RPC request.', -32600);
    const init = list.find(item => item.method === 'initialize');
    if (init) { sessionId = undefined; protocolVersion = undefined; }
    const ids = requestIds(message), waiting = new Set(ids.map(id => JSON.stringify(id)));
    let response;
    try {
      response = await fetch(url, {
        method: 'POST', headers: headers(), body: JSON.stringify(message),
        redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch { throw new BridgeError('The MCP request could not reach the server or exceeded its timeout.'); }
    if (!response.ok) {
      await response.body?.cancel();
      throw new BridgeError(`The MCP server returned HTTP ${response.status}.`);
    }
    if (init && response.headers.get('mcp-session-id')) sessionId = response.headers.get('mcp-session-id');
    if (response.status === 202 || response.status === 204) {
      await response.body?.cancel();
      if (waiting.size) throw new BridgeError('The server accepted a request without returning its JSON-RPC response.');
      return;
    }
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (contentType === 'application/json') {
      const text = await boundedText(response);
      let value;
      try { value = JSON.parse(text); } catch { throw new BridgeError('The server returned invalid JSON.'); }
      accept(value, waiting, init?.id);
    } else if (contentType === 'text/event-stream') {
      if (!response.body) throw new BridgeError('The server returned an empty event stream.');
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = '', data = [], bytes = 0;
      const line = value => {
        if (!value) {
          if (data.length) {
            let parsed;
            try { parsed = JSON.parse(data.join('\n')); } catch { throw new BridgeError('The server returned invalid JSON in an event stream.'); }
            accept(parsed, waiting, init?.id); data = [];
          }
        } else if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, ''));
      };
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) { buffer += decoder.decode(); break; }
          bytes += chunk.value.byteLength;
          if (bytes > MAX_BYTES) throw new BridgeError('The MCP response exceeded 16 MiB.');
          buffer += decoder.decode(chunk.value, { stream: true });
          let match;
          while ((match = /\r\n|\n|\r(?!$)/.exec(buffer))) {
            line(buffer.slice(0, match.index)); buffer = buffer.slice(match.index + match[0].length);
            if (ids.length && waiting.size === 0) return;
          }
        }
        if (buffer) line(buffer.replace(/\r$/, ''));
        line('');
      } catch (error) {
        if (error instanceof BridgeError) throw error;
        throw new BridgeError('The MCP event stream ended unexpectedly or exceeded its timeout.');
      } finally { await reader.cancel().catch(() => {}); }
    } else {
      await response.body?.cancel();
      throw new BridgeError('The server response must use application/json or text/event-stream.');
    }
    if (waiting.size) throw new BridgeError('The server did not return a response for every request.');
  }
  async function close() {
    if (!sessionId) return;
    // This is session cleanup only. A 405 is valid for servers without DELETE.
    try {
      const response = await fetch(url, { method: 'DELETE', headers: headers(), redirect: 'error', signal: AbortSignal.timeout(2000) });
      await response.body?.cancel();
    } catch {}
  }
  return { send, close };
}

async function boundedText(response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder(); let text = '', bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new BridgeError('The MCP response exceeded 16 MiB.');
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    throw new BridgeError('The MCP response ended unexpectedly or exceeded its timeout.');
  } finally { await reader.cancel().catch(() => {}); }
}

export async function main(env = process.env) {
  const emit = message => process.stdout.write(JSON.stringify(message) + '\n');
  let apiKey = env.BUBU_API_KEY;
  if (env.BUBU_API_KEY_FILE) {
    if (apiKey) throw new BridgeError('Set BUBU_API_KEY or BUBU_API_KEY_FILE, not both.');
    try { apiKey = readFileSync(env.BUBU_API_KEY_FILE, 'utf8').trim(); }
    catch { throw new BridgeError('BUBU_API_KEY_FILE could not be read.'); }
  }
  const transport = createTransport({ endpoint: env.BUBU_MCP_URL, apiKey,
    tenantId: env.BUBU_TENANT_ID, timeoutMs: Number(env.BUBU_TIMEOUT_MS || 30000), emit });
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const pending = new Set(); let initialized = Promise.resolve();
  function handle(text) {
    let message;
    try {
      if (Buffer.byteLength(text) > MAX_BYTES) throw new BridgeError('The stdio message exceeded 16 MiB.', -32600);
      message = JSON.parse(text);
    } catch (error) {
      emit({ jsonrpc: '2.0', id: null, error: { code: error instanceof BridgeError ? error.code : -32700,
        message: error instanceof BridgeError ? error.message : 'Invalid JSON.' } }); return;
    }
    const barrier = (Array.isArray(message) ? message : [message])
      .some(item => ['initialize', 'notifications/initialized'].includes(item?.method));
    const task = initialized.then(() => transport.send(message))
      .catch(error => {
        const ids = requestIds(message);
        const safe = error instanceof BridgeError ? error : new BridgeError('The MCP request failed.');
        if (!ids.length && safe.code === -32600) emit({ jsonrpc: '2.0', id: null, error: { code: safe.code, message: safe.message } });
        else if (!ids.length) process.stderr.write('[BUBU bridge] ' + safe.message + '\n');
        for (const id of ids) emit({ jsonrpc: '2.0', id, error: { code: safe.code, message: safe.message } });
      });
    if (barrier) initialized = task;
    pending.add(task); task.finally(() => pending.delete(task));
  }
  input.on('line', text => { if (text.trim()) handle(text); });
  await new Promise(resolve => input.once('close', resolve));
  await Promise.allSettled(pending);
  await transport.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write('[BUBU bridge] ' + (error instanceof BridgeError ? error.message : 'Startup failed.') + '\n');
    process.exitCode = 1;
  });
}
