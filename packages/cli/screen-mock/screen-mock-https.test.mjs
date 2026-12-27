// Intent: a Screen Mock may name a public HTTPS image, and a model file must never make emviz
// connect to an internal address. Nothing here leaves loopback.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { createRemoteMocks, downloadMock, isPublicAddress } from './screen-mock-https.mjs';
import { maxMockBytes } from './screen-mock-reader.mjs';

// Typed from the IANA special-purpose registries, independently of the module's table.
const notPublicIpv4 = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24',
  '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4'];
const number = address => address.split('.').reduce((value, part) => value * 256 + Number(part), 0);
const dotted = value => [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join('.');
const ranges = notPublicIpv4.map(block => {
  const [address, prefix] = block.split('/');
  return [number(address), number(address) + 2 ** (32 - Number(prefix)) - 1];
});

// Bounded check: every /24 of each /16 that holds a listed range, and both ends of every other /16.
// No listed range is narrower than /24, so the answer cannot change anywhere else.
test('no IPv4 address in a special-purpose range is public, and every other one is', () => {
  const mixed = new Set(ranges.flatMap(([first, last]) => (last - first < 0xffff ? [first >>> 16] : [])));
  const wrong = [];
  const check = value => {
    const special = ranges.some(([first, last]) => value >= first && value <= last);
    if (isPublicAddress(dotted(value)) === special && wrong.length < 8) wrong.push(dotted(value));
  };
  for (let group = 0; group < 0x10000; group += 1) {
    const start = group * 0x10000;
    if (!mixed.has(group)) {
      check(start);
      check(start + 0xffff);
    } else for (let block = 0; block < 256; block += 1) {
      check(start + block * 256);
      check(start + block * 256 + 255);
    }
  }
  assert.deepEqual(wrong, []);
});

// Bounded check: every first IPv6 group, then both ends of each special block inside global unicast.
test('only global unicast IPv6 outside the special blocks is public', () => {
  const wrong = [];
  for (let group = 0; group < 0x10000; group += 1) {
    const address = `${group.toString(16)}:4700::1`;
    // 2001:4700:: is allocated space, 2002::/16 is 6to4, and 3fff:4700:: lies outside 3fff::/20.
    const expected = group >= 0x2000 && group <= 0x3fff && group !== 0x2002;
    if (isPublicAddress(address) !== expected && wrong.length < 8) wrong.push(address);
  }
  assert.deepEqual(wrong, []);
  for (const address of ['::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', 'fc00::1', 'fd00:ec2::254',
    'fe80::1', 'fe80::1%eth0', 'ff02::1', '2001::1', '2001:1ff:ffff::1', '2001:db8::1', '2001:db8:ffff::1', '3fff::1',
    '3fff:fff::1', 'localhost', '', '127.1']) assert.equal(isPublicAddress(address), false, address);
  for (const address of ['2001:200::1', '2001:db7::1', '2001:db9::1', '2606:4700:4700::1111', '3fff:1000::1']) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

// The PNG signature. Decoding is the viewer's job, so the downloader only needs bytes.
const png = Buffer.from('89504e470d0a1a0a', 'hex');
let server, ca, port, scratch;
const requests = [];
let connections = 0;

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'emviz-mock-https-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=mock.test',
    '-addext', 'subjectAltName=DNS:mock.test,IP:127.0.0.1', '-keyout', join(scratch, 'key.pem'), '-out', join(scratch, 'cert.pem')],
  { stdio: 'ignore' });
  ca = readFileSync(join(scratch, 'cert.pem'));
  server = createServer({ key: readFileSync(join(scratch, 'key.pem')), cert: ca }, (request, response) => {
    requests.push({ url: request.url, headers: request.headers });
    const reply = (status, headers, body) => { response.writeHead(status, headers); response.end(body); };
    if (request.url === '/cart.png') return reply(200, { 'content-type': 'text/plain' }, png);
    if (request.url === '/moved.png') return reply(302, { location: '/cart.png' });
    if (request.url === '/missing.png') return reply(404, {}, png);
    if (request.url === '/packed.png') return reply(200, { 'content-encoding': 'gzip' }, png);
    if (request.url === '/limit.png') return reply(200, {}, Buffer.alloc(maxMockBytes));
    if (request.url === '/declared-large.png') return reply(200, { 'content-length': maxMockBytes + 1 }, Buffer.alloc(maxMockBytes + 1));
    if (request.url === '/streamed-large.png') { response.write(Buffer.alloc(maxMockBytes)); return response.end('x'); }
    if (request.url === '/cut.png') { response.writeHead(200, { 'content-length': 100 }); response.write(png); return setTimeout(() => response.destroy(), 20); }
    // /slow.png never answers.
  });
  server.on('connection', () => { connections += 1; });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  port = server.address().port;
});

after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

const toLoopback = async () => [{ address: '127.0.0.1', family: 4 }];
// Lets the wire tests reach the loopback server. Production passes no options.
const local = () => ({ resolve: toLoopback, isPublic: address => address === '127.0.0.1', port, ca });
const get = (path, options = local(), signal = AbortSignal.timeout(5000)) => downloadMock(`https://mock.test${path}`, signal, options);

test('a public HTTPS image is downloaded once, anonymously', async () => {
  requests.length = 0;
  assert.deepEqual(await get('/cart.png'), png);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers.host, `mock.test:${port}`);
  for (const name of ['cookie', 'authorization', 'referer']) assert.equal(requests[0].headers[name], undefined);
  assert.equal((await get('/limit.png')).byteLength, 2 * 1024 * 1024);
});

test('redirects, errors, encodings, cut bodies, size and time are refused', async () => {
  requests.length = 0;
  assert.equal(await get('/moved.png'), 'url-redirected');
  assert.deepEqual(requests.map(request => request.url), ['/moved.png']);
  assert.equal(await get('/missing.png'), 'url-failed');
  assert.equal(await get('/packed.png'), 'url-failed');
  assert.equal(await get('/cut.png'), 'url-failed');
  // A failing comparison with the megabytes themselves would exhaust memory while printing the difference.
  const size = result => typeof result === 'string' ? result : `${result.byteLength} bytes`;
  assert.equal(size(await get('/declared-large.png')), 'file-limit');
  assert.equal(size(await get('/streamed-large.png')), 'file-limit');
  assert.equal(await get('/slow.png', local(), AbortSignal.timeout(200)), 'url-failed');
});

test('an untrusted certificate is refused', async () => {
  requests.length = 0;
  assert.equal(await get('/cart.png', { ...local(), ca: undefined }), 'url-failed');
  assert.equal(requests.length, 0);
});

// The default address rule, against a real listener on every address that would reach it.
test('internal destinations receive no connection', async () => {
  let reached = 0;
  const listener = createTcpServer(socket => { reached += 1; socket.destroy(); });
  await new Promise(done => listener.listen(0, '::', done));
  const options = { port: listener.address().port };
  try {
    for (const host of ['127.0.0.1', '127.1', '2130706433', '0x7f000001', '0.0.0.0', '[::1]', '[::ffff:127.0.0.1]', 'localhost']) {
      assert.equal(await downloadMock(`https://${host}/cart.png`, AbortSignal.timeout(5000), options), 'url-blocked', host);
    }
    for (const answers of [['127.0.0.1'], ['8.8.8.8', '127.0.0.1'], ['10.0.0.5'], ['169.254.169.254'], ['::1'], ['8.8.8.8', 'fd00::1']]) {
      const resolve = async () => answers.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
      assert.equal(await downloadMock('https://mock.test/cart.png', AbortSignal.timeout(5000), { ...options, resolve }),
        'url-blocked', answers.join());
    }
    await setImmediate();
    assert.equal(reached, 0);
  } finally {
    listener.close();
  }
});

// DNS rebinding: the address that was checked is the address that is used.
test('one DNS answer is both checked and connected to', async () => {
  let lookups = 0;
  const resolve = async () => [{ address: (lookups += 1) === 1 ? '127.0.0.1' : '10.0.0.1', family: 4 }];
  assert.deepEqual(await get('/cart.png', { ...local(), resolve }), png);
  assert.equal(lookups, 1);
});

test('non-HTTPS targets, credentials and other ports never connect', async () => {
  const before = connections;
  for (const url of ['http://mock.test/cart.png', 'https://user@mock.test/cart.png', 'https://mock.test:8443/cart.png', 'file:///cart.png']) {
    assert.equal(await downloadMock(url, AbortSignal.timeout(5000), local()), 'url-failed', url);
  }
  assert.equal(connections, before);
});

function held(options = {}) {
  const started = [];
  let time = 0;
  const remote = createRemoteMocks({ now: () => time, ...options, download: (url, signal) => new Promise(finish => {
    started.push({ url, signal, finish });
  }) });
  return { remote, started, advance: ms => { time += ms; } };
}

test('a read never waits for the network and downloads each URL once', async () => {
  const { remote, started, advance } = held();
  assert.equal(remote.read('https://mock.test/a.png'), 'url-pending');
  assert.equal(remote.read('https://mock.test/a.png'), 'url-pending');
  assert.equal(started.length, 1);
  started[0].finish(png);
  await setImmediate();
  advance(3_600_000);
  assert.deepEqual(remote.read('https://mock.test/a.png'), png);
  assert.equal(started.length, 1);
  remote.close();
});

test('a failure is kept for thirty seconds, then retried', async () => {
  const { remote, started, advance } = held();
  remote.read('https://mock.test/a.png');
  started[0].finish('url-failed');
  await setImmediate();
  advance(29_999);
  assert.equal(remote.read('https://mock.test/a.png'), 'url-failed');
  assert.equal(started.length, 1);
  advance(1);
  assert.equal(remote.read('https://mock.test/a.png'), 'url-pending');
  assert.equal(started.length, 2);
  remote.close();
});

test('downloads are limited in parallel and in total, and stop when dropped or closed', async () => {
  const { remote, started } = held();
  const urls = Array.from({ length: 9 }, (_, index) => `https://mock.test/${index}.png`);
  for (const url of urls) assert.equal(remote.read(url), 'url-pending');
  assert.equal(started.length, 4);
  remote.retain(new Set(urls.slice(1)));
  assert.equal(started[0].signal.aborted, true);
  for (const download of started.slice(0, 4)) download.finish(Buffer.alloc(maxMockBytes));
  await setImmediate();
  // Dropping the first URL's bytes leaves room, until four full images are held.
  for (const download of started.slice(4)) download.finish(Buffer.alloc(maxMockBytes));
  await setImmediate();
  const bytes = urls.map(url => remote.read(url)).filter(Buffer.isBuffer).reduce((total, image) => total + image.length, 0);
  assert.equal(bytes, 4 * maxMockBytes);
  assert.equal(remote.read('https://mock.test/more.png'), 'total-limit');
  remote.close();
  assert.equal(started.every(download => download.signal.aborted), true);
});
