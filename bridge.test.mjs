import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTransport } from './index.mjs';

const key = 'synthetic-only';
const endpoint = 'https://example.invalid/mcp';
for (const options of [{ endpoint: 'http://example.invalid/mcp' }, { endpoint: endpoint + '?x=1' },
  { apiKey: '' }, { tenantId: 'bad tenant' }, { timeoutMs: 0 }]) {
  test('reject ' + Object.keys(options)[0] + ' ' + JSON.stringify(options), () => {
    assert.throws(() => createTransport({ endpoint, apiKey: key, ...options }));
  });
}

async function gateway(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  return 'http://127.0.0.1:' + server.address().port + '/mcp';
}

const rpc = (method, id) => ({ jsonrpc: '2.0', method, id });
test('stdio initialization, session headers, SSE and cleanup', async t => {
  const calls = [];
  const url = await gateway(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const message = body ? JSON.parse(body) : {};
    calls.push([message.method || req.method, req.headers]);
    if (message.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'demo' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18' } }));
    } else if (message.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: {"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n\n');
    } else res.writeHead(202).end();
  });
  const child = spawn(process.execPath, [fileURLToPath(new URL('./index.mjs', import.meta.url))], {
    timeout: 8000, env: { BUBU_MCP_URL: url, BUBU_API_KEY: key, BUBU_TENANT_ID: 'test' }
  });
  let out = '', err = '';
  child.stdout.on('data', chunk => out += chunk);
  child.stderr.on('data', chunk => err += chunk);
  const closed = once(child, 'close');
  child.stdin.end('{\n' + [rpc('initialize', 1), rpc('notifications/initialized'), rpc('tools/list', 2)]
    .map(x => JSON.stringify(x)).join('\n') + '\n');
  assert.equal((await closed)[0], 0, err);
  assert.equal((out + err).includes(key), false);
  const replies = out.trim().split('\n').map(JSON.parse);
  assert.equal(replies[0].error.code, -32700);
  assert.deepEqual(replies[2].result.tools, []);
  assert.deepEqual(calls.map(x => x[0]), ['initialize', 'notifications/initialized', 'tools/list', 'DELETE']);
  for (const [, headers] of calls.slice(1)) {
    assert.equal(headers['mcp-session-id'], 'demo');
    assert.equal(headers['mcp-protocol-version'], '2025-06-18');
    assert.equal(headers['x-api-key'], key);
    assert.equal(headers['x-tenant-id'], 'test');
  }
});

for (const code of [401, 302, 200]) {
  test('reject unauthorized, redirected or mismatched reply ' + code, async t => {
    let count = 0;
    const url = await gateway(t, (_, res) => {
      count++;
      res.writeHead(code, { Location: '/other', 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 99, result: key }));
    });
    const output = [];
    const transport = createTransport({ endpoint: url, apiKey: key, emit: x => output.push(x) });
    await assert.rejects(transport.send(rpc('tools/list', 1)), e => !e.message.includes(key));
    assert.deepEqual(output, []);
    assert.equal(count, 1);
  });
}
