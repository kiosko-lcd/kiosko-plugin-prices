/**
 * Reading one product page, carefully: the address is the user's, so
 *
 * - only http and https, at most a few redirects, each one checked again;
 * - never the local network: every address a name resolves to is checked
 *   where the connection is made (so a name that resolves to a public
 *   address once and to 192.168.1.1 the next time is still refused), and
 *   literal addresses too. Shops are on the public internet; a price watcher
 *   has no business with your router's pages, nor a configuration someone
 *   else wrote with making Kiosko read them;
 * - a time limit for the whole answer and a size limit for what it unpacks
 *   to, so a page that never ends or a compressed bomb is cut short;
 * - only HTML is read.
 *
 * It sends what it is (`kiosko-plugin-prices/… Kiosko`), the user's language
 * (shops answer in it) and nothing else: no cookies, no browser's headers.
 * A shop that refuses that is told apart by the caller and left alone.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { VERSION } from './version.ts';

export const USER_AGENT = `kiosko-plugin-prices/${VERSION} Kiosko (+https://kioskolcd.dev)`;
/** The most a page may unpack to. Product pages with their scripts are rarely over 2 MB. */
export const MAX_BYTES = 6 * 1024 * 1024;
export const TIMEOUT_MS = 20_000;
export const MAX_REDIRECTS = 4;

export type FetchProblemCode = 'bad-url' | 'private' | 'redirects' | 'too-big' | 'not-html' | 'unreachable' | 'timeout';

/** Why a page couldn't be read at all (an answer with a bad status is not one: it comes back as a `Page`). */
export class FetchProblem extends Error {
  readonly code: FetchProblemCode;
  constructor(code: FetchProblemCode, message: string) {
    super(message);
    this.name = 'FetchProblem';
    this.code = code;
  }
}

export interface Page {
  /** Where it ended, after redirects. */
  url: string;
  status: number;
  /** Lower-case names; repeated headers joined with `, `. */
  headers: Record<string, string>;
  body: string;
}

export interface FetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  /** BCP 47 tag sent as Accept-Language. */
  locale?: string;
  /** Tests only: a local test server is let through. */
  allowPrivate?: boolean;
}

// ---------- Addresses that are not the internet ----------

const blocked = new net.BlockList();
for (const [net4, bits] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const)
  blocked.addSubnet(net4, bits, 'ipv4');
for (const [net6, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10],
  ['ff00::', 8], // multicast
  ['2001:db8::', 32],
  ['100::', 64],
] as const)
  blocked.addSubnet(net6, bits, 'ipv6');

/** The IPv4 address an IPv6 one carries (mapped `::ffff:a.b.c.d`, NAT64 `64:ff9b::/96`), if it does. */
function embeddedV4(address: string): string | null {
  const m = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (m) return m[1]!;
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (!hex) return null;
  const hi = parseInt(hex[1]!, 16);
  const lo = parseInt(hex[2]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** Whether an address is loopback, private, link-local, reserved or otherwise not a shop on the internet. */
export function isPrivateAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const kind = net.isIP(bare);
  if (kind === 4) return blocked.check(bare, 'ipv4');
  if (kind === 6) {
    const v4 = embeddedV4(bare);
    if (v4) return blocked.check(v4, 'ipv4');
    return blocked.check(bare, 'ipv6');
  }
  return true; // not an address at all
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** dns.lookup that refuses names resolving to an address that is not the internet. */
export function guardedLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback): void {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '');
    const list = addresses as dns.LookupAddress[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || !list.length) {
      const e = new Error(`${hostname} is on a private network (${bad?.address ?? 'no address'})`) as NodeJS.ErrnoException;
      e.code = 'EPRIVATE';
      return callback(e, '');
    }
    if (options.all) return callback(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
}

// ---------- The request ----------

const LOCAL_NAMES = /^(localhost|.*\.localhost|.*\.local|.*\.lan|.*\.internal|.*\.home\.arpa|.*\.intranet|.*\.corp)$/i;

/** Checks an address before asking it: scheme, credentials, literal private addresses and local names. */
export function checkTarget(url: URL, allowPrivate = false): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchProblem('bad-url', `only http and https addresses: ${url.protocol}`);
  if (url.username || url.password) throw new FetchProblem('bad-url', 'addresses with a user or password are not read');
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) ? isPrivateAddress(host) : LOCAL_NAMES.test(host) || !host.includes('.')) throw new FetchProblem('private', `${host} is on a private network`);
}

function acceptLanguage(locale: string | undefined): string {
  const tag = (locale ?? 'en').trim() || 'en';
  const lang = tag.split('-')[0]!;
  return lang === tag ? `${tag},en;q=0.5` : `${tag},${lang};q=0.9,en;q=0.5`;
}

interface Raw {
  status: number;
  headers: Record<string, string>;
  location?: string;
  bytes: Buffer;
}

function oneRequest(url: URL, o: Required<Pick<FetchOptions, 'maxBytes'>> & FetchOptions & { signal: AbortSignal }): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        signal: o.signal,
        ...(o.allowPrivate ? {} : { lookup: guardedLookup as unknown as net.LookupFunction }),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': acceptLanguage(o.locale),
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && headers.location) {
          res.resume();
          return resolve({ status, headers, location: headers.location, bytes: Buffer.alloc(0) });
        }
        const declared = Number(headers['content-length']);
        if (!headers['content-encoding'] && Number.isFinite(declared) && declared > o.maxBytes) {
          res.destroy();
          return reject(new FetchProblem('too-big', `the page is larger than ${o.maxBytes} bytes`));
        }
        const type = (headers['content-type'] ?? '').toLowerCase();
        if (type && !/text\/html|application\/xhtml\+xml|text\/plain/.test(type)) {
          res.destroy();
          return reject(new FetchProblem('not-html', `not a web page: ${type.split(';')[0]}`));
        }
        const encoding = (headers['content-encoding'] ?? '').toLowerCase().trim();
        let stream: Readable = res;
        if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        else if (encoding && encoding !== 'identity') {
          res.destroy();
          return reject(new FetchProblem('unreachable', `unknown content encoding ${encoding}`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > o.maxBytes) {
            res.destroy();
            stream.destroy();
            reject(new FetchProblem('too-big', `the page is larger than ${o.maxBytes} bytes`));
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', () => resolve({ status, headers, bytes: Buffer.concat(chunks) }));
        stream.on('error', (err) => reject(o.signal.aborted ? new FetchProblem('timeout', 'it took too long') : new FetchProblem('unreachable', `the answer was cut: ${err.message}`)));
        res.on('error', (err) => reject(o.signal.aborted ? new FetchProblem('timeout', 'it took too long') : new FetchProblem('unreachable', err.message)));
      },
    );
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EPRIVATE') return reject(new FetchProblem('private', err.message));
      if (o.signal.aborted) return reject(new FetchProblem('timeout', 'it took too long'));
      reject(new FetchProblem('unreachable', err.code ? `${err.code} ${url.hostname}` : err.message));
    });
    req.end();
  });
}

/** The page's text in its own charset (the header's, else its `<meta charset>`, else UTF-8). */
export function decodeBody(bytes: Buffer, contentType: string | undefined): string {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
  if (!charset) {
    const head = bytes.subarray(0, 4096).toString('latin1');
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder((charset ?? 'utf-8').toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** One page, following a few redirects; every hop checked as the first. An answer of any status comes back. */
export async function fetchPage(address: string, o: FetchOptions = {}): Promise<Page> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new FetchProblem('bad-url', 'not an address');
  }
  const timeout = AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  const maxBytes = o.maxBytes ?? MAX_BYTES;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    checkTarget(url, o.allowPrivate);
    if (signal.aborted) throw new FetchProblem('timeout', 'it took too long');
    const raw = await oneRequest(url, { ...o, signal, maxBytes });
    if (raw.location) {
      let next: URL;
      try {
        next = new URL(raw.location, url);
      } catch {
        throw new FetchProblem('redirects', 'a redirect to an address that is not one');
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new FetchProblem('redirects', `a redirect to ${next.protocol}`);
      url = next;
      continue;
    }
    return { url: url.toString(), status: raw.status, headers: raw.headers, body: decodeBody(raw.bytes, raw.headers['content-type']) };
  }
  throw new FetchProblem('redirects', `more than ${MAX_REDIRECTS} redirects`);
}
