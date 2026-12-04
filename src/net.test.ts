import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import zlib from 'node:zlib';
import { checkTarget, FetchProblem, fetchPage, guardedLookup, isPrivateAddress, USER_AGENT } from './net.ts';

// A local server playing shop. The plugin never reads the local network; the tests let it (allowPrivate).
let base = '';
let seen: http.IncomingHttpHeaders[] = [];
const server = http.createServer((req, res) => {
  seen.push(req.headers);
  const path = req.url ?? '/';
  const html = (body: string, headers: http.OutgoingHttpHeaders = {}) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers });
    res.end(body);
  };
  if (path === '/page') return html('<title>Kettle</title><p>34,50 €</p>');
  if (path.startsWith('/hop/')) {
    const n = Number(path.slice(5));
    res.writeHead(302, { location: n > 0 ? `/hop/${n - 1}` : '/page' });
    return res.end();
  }
  if (path === '/to-file') {
    res.writeHead(301, { location: 'file:///etc/passwd' });
    return res.end();
  }
  if (path === '/big') return html('x'.repeat(2048));
  if (path === '/big-declared') {
    res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(10 * 1024 * 1024) });
    return res.end();
  }
  if (path === '/bomb') {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
    return res.end(zlib.gzipSync(Buffer.alloc(4096, 'a')));
  }
  if (path === '/json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{}');
  }
  if (path === '/br') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'br' });
    return res.end(zlib.brotliCompressSync(Buffer.from('<title>Café</title>')));
  }
  if (path === '/gz') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' });
    return res.end(zlib.gzipSync(Buffer.from('<title>Café</title>')));
  }
  if (path === '/latin1') {
    res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' });
    return res.end(Buffer.from('<title>Caf\xe9 \xa3</title>', 'latin1'));
  }
  if (path === '/meta-charset') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(Buffer.from('<meta charset="windows-1252"><title>Precio 9\x80</title>', 'latin1'));
  }
  if (path === '/forbidden') {
    res.writeHead(403, { 'content-type': 'text/html' });
    return res.end('<title>Access Denied</title>');
  }
  if (path === '/slow') return; // never answers
  res.writeHead(404);
  res.end();
});

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const local = { allowPrivate: true, locale: 'es-ES' };
async function problem(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'none';
  } catch (e) {
    assert.ok(e instanceof FetchProblem, String(e));
    return e.code;
  }
}

test('a page: its text, its status, where it ended; asked for honestly', async () => {
  seen = [];
  const page = await fetchPage(`${base}/page`, local);
  assert.equal(page.status, 200);
  assert.equal(page.url, `${base}/page`);
  assert.match(page.body, /Kettle/);
  const h = seen[0]!;
  assert.equal(h['user-agent'], USER_AGENT);
  assert.match(USER_AGENT, /^kiosko-plugin-prices\/\d+\.\d+\.\d+ Kiosko \(\+https:\/\/kioskolcd\.dev\)$/);
  assert.equal(h['accept-language'], 'es-ES,es;q=0.9,en;q=0.5');
  assert.equal(h.cookie, undefined);
  assert.equal(h.referer, undefined);
  assert.doesNotMatch(String(h['user-agent']), /Mozilla|Chrome|Safari/, 'never passes for a browser');
});

test('a few redirects are followed; too many, or to another kind of address, are not', async () => {
  const page = await fetchPage(`${base}/hop/2`, local);
  assert.equal(page.url, `${base}/page`);
  assert.equal(await problem(fetchPage(`${base}/hop/6`, local)), 'redirects');
  assert.equal(await problem(fetchPage(`${base}/to-file`, local)), 'redirects');
});

test('size limits: what is said, and what is unpacked', async () => {
  assert.equal(await problem(fetchPage(`${base}/big`, { ...local, maxBytes: 1024 })), 'too-big');
  assert.equal(await problem(fetchPage(`${base}/big-declared`, local)), 'too-big');
  assert.equal(await problem(fetchPage(`${base}/bomb`, { ...local, maxBytes: 1024 })), 'too-big');
});

test('only web pages', async () => {
  assert.equal(await problem(fetchPage(`${base}/json`, local)), 'not-html');
});

test('compressed answers and other charsets', async () => {
  assert.match((await fetchPage(`${base}/gz`, local)).body, /Café/);
  assert.match((await fetchPage(`${base}/br`, local)).body, /Café/);
  assert.match((await fetchPage(`${base}/latin1`, local)).body, /Café £/);
  assert.match((await fetchPage(`${base}/meta-charset`, local)).body, /9€/);
});

test('an answer with a bad status comes back, for the caller to judge', async () => {
  const page = await fetchPage(`${base}/forbidden`, local);
  assert.equal(page.status, 403);
  assert.match(page.body, /Access Denied/);
});

test('a page that never ends is cut short', async () => {
  const t0 = Date.now();
  assert.equal(await problem(fetchPage(`${base}/slow`, { ...local, timeoutMs: 300 })), 'timeout');
  assert.ok(Date.now() - t0 < 5000);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  assert.equal(await problem(fetchPage(`${base}/slow`, { ...local, signal: stop.signal })), 'timeout');
});

test('never the local network: literal addresses, local names, names that resolve there', async () => {
  const port = new URL(base).port;
  for (const u of [`http://127.0.0.1:${port}/page`, `http://localhost:${port}/page`, 'http://192.168.1.1/', 'http://10.0.0.8/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://router/', 'http://nas.local/', 'http://printer.lan/', 'http://0.0.0.0/'])
    assert.equal(await problem(fetchPage(u)), 'private', u);
  const refused = await new Promise<string | undefined>((r) => guardedLookup('localhost', {}, (err) => r(err?.code)));
  assert.equal(refused, 'EPRIVATE');
});

test('only http and https, and no addresses with a password', async () => {
  assert.equal(await problem(fetchPage('ftp://shop.example/p')), 'bad-url');
  assert.equal(await problem(fetchPage('file:///etc/passwd')), 'bad-url');
  assert.equal(await problem(fetchPage('javascript:alert(1)')), 'bad-url');
  assert.equal(await problem(fetchPage('https://user:secret@shop.example/p')), 'bad-url');
  assert.equal(await problem(fetchPage('not an address')), 'bad-url');
  assert.doesNotThrow(() => checkTarget(new URL('https://www.ikea.com/es/es/p/x')));
});

test('private and public addresses', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.10', '100.64.0.1', '169.254.1.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1', '64:ff9b::10.0.0.1', 'not-an-ip'])
    assert.equal(isPrivateAddress(a), true, a);
  for (const a of ['8.8.8.8', '151.101.1.1', '172.32.0.1', '2a00:1450:4003:80e::200e', '::ffff:8.8.8.8']) assert.equal(isPrivateAddress(a), false, a);
});
