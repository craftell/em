import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { maxMockBytes } from './screen-mock-reader.mjs';

// IANA special-purpose registries. 192.0.0.0/24 is refused whole although two of its anycast hosts are public.
const specialIpv4 = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) specialIpv4.addSubnet(address, prefix, 'ipv4');

// IPv6 starts from global unicast, so loopback, link-local, unique-local and IPv4-carrying forms are outside it.
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
const specialIpv6 = new BlockList();
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  specialIpv6.addSubnet(address, prefix, 'ipv6');
}

export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !specialIpv4.check(address, 'ipv4');
  return family === 6 && !address.includes('%') && globalIpv6.check(address, 'ipv6') && !specialIpv6.check(address, 'ipv6');
}

class Refused extends Error {}

// Resolves to the image bytes or to a failure name. Errors are not passed on because they can quote the URL.
// The options exist for tests, which serve on loopback with their own certificate.
export function downloadMock(url, signal, { resolve = lookup, isPublic = isPublicAddress, port, ca } = {}) {
  return new Promise(done => {
    let settled = false;
    let outgoing;
    const finish = result => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', cancel);
      outgoing?.destroy();
      done(result);
    };
    const cancel = () => finish('url-failed');
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const target = new URL(url);
      if (target.protocol !== 'https:' || target.username || target.password || target.port) return finish('url-failed');
      const host = target.hostname.replace(/^\[|\]$/gu, '');
      // Node connects to an address literal without calling lookup.
      if (isIP(host) && !isPublic(host)) return finish('url-blocked');
      outgoing = request(target, {
        // No shared agent: a pooled or proxied connection would skip the address check.
        agent: false, rejectUnauthorized: true, ...(port ? { port } : {}), ...(ca ? { ca } : {}),
        headers: { accept: 'image/png, image/jpeg, image/svg+xml', 'accept-encoding': 'identity', 'user-agent': 'emviz' },
        // The socket connects to these answers only, so a second DNS answer cannot replace a checked one.
        lookup(hostname, options, callback) {
          resolve(hostname, { all: true, family: options.family || 0 }).then(answers => {
            if (!answers.length || !answers.every(answer => isPublic(answer.address))) return callback(new Refused());
            if (options.all) callback(null, answers);
            else callback(null, answers[0].address, answers[0].family);
          }, callback);
        },
      }, response => {
        const { statusCode, headers } = response;
        if (statusCode >= 300 && statusCode < 400) return finish('url-redirected');
        if (statusCode !== 200 || !['identity', undefined].includes(headers['content-encoding'])) return finish('url-failed');
        if (Number(headers['content-length']) > maxMockBytes) return finish('file-limit');
        const chunks = [];
        let length = 0;
        response.on('data', chunk => {
          length += chunk.byteLength;
          if (length > maxMockBytes) finish('file-limit');
          else chunks.push(chunk);
        });
        response.on('end', () => finish(response.complete && length ? Buffer.concat(chunks, length) : 'url-failed'));
        response.on('error', () => finish('url-failed'));
      });
      outgoing.on('error', error => finish(error instanceof Refused ? 'url-blocked' : 'url-failed'));
      outgoing.end();
    } catch {
      finish('url-failed');
    }
  });
}

const tableLimit = 8 * 1024 * 1024;

// A read never waits for the network, so a slow host does not hold back the other images. The viewer asks again.
export function createRemoteMocks({ download = downloadMock, timeout = 10_000, retryAfter = 30_000, parallel = 4,
  now = Date.now } = {}) {
  const lifetime = new AbortController();
  const cache = new Map();
  const queue = [];
  let running = 0;
  const held = () => [...cache.values()].reduce((total, entry) => total + (entry.result?.byteLength ?? 0), 0);

  function start() {
    while (running < parallel && queue.length && !lifetime.signal.aborted) {
      const [url, entry] = queue.shift();
      if (cache.get(url) !== entry) continue;
      if (held() >= tableLimit) {
        cache.delete(url);
        continue;
      }
      // Each running download may still add a full image, so wait for it before starting another.
      if (held() + running * maxMockBytes >= tableLimit) {
        queue.unshift([url, entry]);
        break;
      }
      running += 1;
      download(url, AbortSignal.any([lifetime.signal, entry.cancel.signal, AbortSignal.timeout(timeout)]))
        .catch(() => 'url-failed')
        .then(result => {
          running -= 1;
          // A string is a failure name, and only it has no byte length.
          entry.result = result;
          entry.at = now();
          start();
        });
    }
  }

  return {
    // Returns the downloaded bytes, or why there are none yet.
    read(url) {
      let entry = cache.get(url);
      if (!entry || (typeof entry.result === 'string' && now() - entry.at >= retryAfter)) {
        if (held() >= tableLimit) return 'total-limit';
        entry = { cancel: new AbortController() };
        cache.set(url, entry);
        queue.push([url, entry]);
        start();
      }
      return entry.result ?? 'url-pending';
    },
    // Drops images the model no longer names.
    retain(urls) {
      for (const [url, entry] of cache) {
        if (urls.has(url)) continue;
        entry.cancel.abort();
        cache.delete(url);
      }
    },
    close() {
      lifetime.abort();
      queue.length = 0;
      cache.clear();
    },
  };
}
