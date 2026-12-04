import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { checkDue, FORGET_MS, forgetMemory, GAP_MS, ledgerOf, retryInMs, SHOPS_AT_ONCE, verdictOf, type CheckEnv } from './check.ts';
import { DAY, HOUR, itemOf, loadLedger } from './history.ts';
import { FetchProblem, type Page } from './net.ts';
import type { WatchItem } from './types.ts';

const EVERY = 6 * HOUR;
const START = Date.parse('2026-12-04T09:00:00Z');
const product = (price: number, extra = '') =>
  `<script type="application/ld+json">{"@type":"Product","name":"Thing","offers":{"@type":"Offer","price":"${price}","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}</script>${extra}`;
const item = (url: string, extra: Partial<WatchItem> = {}): WatchItem => ({ key: url, url, name: '', target: 0, currency: '', variant: '', ...extra });

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'prices-check-'));
  forgetMemory();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A clock, a shop that answers from `pages`, and what was asked and slept. */
function world(pages: Record<string, Partial<Page> | Error | ((n: number) => Partial<Page> | Error)>, o: { delayMs?: number } = {}) {
  let clock = START;
  const asked: string[] = [];
  const slept: number[] = [];
  const open = new Map<string, number>();
  let mostAtOnce = 0;
  let mostPerHost = 0;
  const counts = new Map<string, number>();
  const env = (extra: Partial<CheckEnv> = {}): CheckEnv => ({
    dataDir: dir,
    locale: 'es-ES',
    budgetMs: 4 * 60_000,
    now: () => clock,
    gapMs: GAP_MS,
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
    fetchPage: async (url) => {
      asked.push(url);
      const host = new URL(url).hostname;
      open.set(host, (open.get(host) ?? 0) + 1);
      mostPerHost = Math.max(mostPerHost, open.get(host)!);
      mostAtOnce = Math.max(mostAtOnce, [...open.values()].reduce((a, b) => a + b, 0));
      try {
        if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
        counts.set(url, (counts.get(url) ?? 0) + 1);
        const spec = pages[url];
        const got = typeof spec === 'function' ? spec(counts.get(url)!) : spec;
        if (!got) return { url, status: 404, headers: {}, body: '' };
        if (got instanceof Error) throw got;
        return { url, status: 200, headers: { 'content-type': 'text/html' }, body: '', ...got };
      } finally {
        open.set(host, open.get(host)! - 1);
      }
    },
    ...extra,
  });
  return {
    env,
    asked,
    slept,
    advance: (ms: number) => (clock += ms),
    now: () => clock,
    most: () => ({ atOnce: mostAtOnce, perHost: mostPerHost }),
  };
}

test('only what is due is asked for: once per period, however often it runs', async () => {
  const w = world({ 'https://a.example/1': { body: product(10) }, 'https://b.example/2': { body: product(20) } });
  const list = [item('https://a.example/1'), item('https://b.example/2')];
  const first = await checkDue(list, EVERY, w.env());
  assert.deepEqual({ asked: first.asked, read: first.read }, { asked: 2, read: 2 });
  for (let i = 0; i < 5; i++) {
    w.advance(10 * 60_000);
    assert.equal((await checkDue(list, EVERY, w.env())).asked, 0);
  }
  w.advance(EVERY);
  assert.equal((await checkDue(list, EVERY, w.env())).asked, 2);
  assert.equal(w.asked.length, 4);
  const ledger = await loadLedger(dir);
  assert.equal(ledger.tracks['https://a.example/1']?.points.at(-1)?.p, 10);
});

test('one request at a time to each shop, a few seconds apart; a few shops at once', async () => {
  const pages: Record<string, Partial<Page>> = {};
  const list: WatchItem[] = [];
  for (const host of ['a', 'b', 'c', 'd', 'e'])
    for (let i = 0; i < 3; i++) {
      const url = `https://${host}.example/${i}`;
      pages[url] = { body: product(10 + i) };
      list.push(item(url));
    }
  const w = world(pages, { delayMs: 5 });
  const r = await checkDue(list, EVERY, w.env());
  assert.equal(r.read, 15);
  assert.equal(w.most().perHost, 1);
  assert.ok(w.most().atOnce <= SHOPS_AT_ONCE, `${w.most().atOnce}`);
  assert.equal(w.slept.length, 5 * 2, 'a pause between two pages of the same shop');
  assert.ok(w.slept.every((ms) => ms === GAP_MS));
});

test('a shop that blocks is left alone, with its other products, and said to block', async () => {
  const wall = { status: 403, body: '<title>Just a moment...</title>' };
  const w = world({ 'https://wall.example/1': wall, 'https://wall.example/2': wall, 'https://ok.example/1': { body: product(5) } });
  const list = [item('https://wall.example/1'), item('https://wall.example/2'), item('https://ok.example/1')];
  const r = await checkDue(list, EVERY, w.env());
  assert.equal(r.asked, 2, 'the second page of the walled shop is not asked for');
  assert.equal(r.left, 1);
  assert.equal(r.problems.blocked, 1);
  const ledger = await ledgerOf(dir);
  assert.ok(ledger.hosts['wall.example']);
  const never = itemOf(list[1]!, ledger.tracks[list[1]!.key], ledger, w.now());
  assert.equal(never.problem?.code, 'blocked', 'the one never asked says why too');
  // Hours later, still resting: nothing asked of it.
  w.advance(EVERY + HOUR);
  const again = await checkDue(list, EVERY, w.env());
  assert.deepEqual(w.asked.filter((u) => u.includes('wall')), ['https://wall.example/1']);
  assert.equal(again.asked, 1);
  // Half a day later, it is asked once more.
  w.advance(6 * HOUR);
  await checkDue(list, EVERY, w.env());
  assert.equal(w.asked.filter((u) => u.includes('wall')).length, 2);
});

test('a shop that asks to wait is waited for, as long as it says', async () => {
  const w = world({ 'https://busy.example/1': { status: 429, headers: { 'retry-after': '7200' } } });
  const list = [item('https://busy.example/1')];
  const r = await checkDue(list, EVERY, w.env());
  assert.equal(r.problems['rate-limited'], 1);
  const track = (await ledgerOf(dir)).tracks['https://busy.example/1']!;
  assert.equal(track.nextAt, START + 2 * HOUR);
  w.advance(HOUR);
  assert.equal((await checkDue(list, EVERY, w.env())).asked, 0);
  w.advance(HOUR);
  assert.equal((await checkDue(list, EVERY, w.env())).asked, 1);
});

test('problems reaching a page are kept as such, and the last price stays', async () => {
  const w = world({ 'https://flaky.example/1': (n) => (n === 1 ? { body: product(30) } : new FetchProblem('timeout', 'slow')) });
  const list = [item('https://flaky.example/1')];
  await checkDue(list, EVERY, w.env());
  w.advance(EVERY);
  const r = await checkDue(list, EVERY, w.env());
  assert.equal(r.problems.timeout, 1);
  const ledger = await ledgerOf(dir);
  const it = itemOf(list[0]!, ledger.tracks[list[0]!.key], ledger, w.now());
  assert.equal(it.price, 30);
  assert.equal(it.problem?.code, 'timeout');
});

test('out of time: what is left waits for the next run', async () => {
  const pages: Record<string, Partial<Page>> = {};
  const list: WatchItem[] = [];
  for (let i = 0; i < 6; i++) {
    pages[`https://one.example/${i}`] = { body: product(i + 1) };
    list.push(item(`https://one.example/${i}`));
  }
  const w = world(pages);
  const r = await checkDue(list, EVERY, w.env({ budgetMs: GAP_MS * 2 + 1 }));
  assert.equal(r.asked, 3);
  assert.equal(r.left, 3);
  const next = await checkDue(list, EVERY, w.env());
  assert.equal(next.asked, 3, 'the rest, and not the ones just read');
});

test('stopped: nothing more is asked', async () => {
  const stop = new AbortController();
  const list = [item('https://s.example/1'), item('https://s.example/2')];
  const w = world({ 'https://s.example/1': { body: product(1) }, 'https://s.example/2': { body: product(2) } });
  const r = await checkDue(list, EVERY, w.env({ signal: stop.signal, sleep: async () => stop.abort() }));
  assert.equal(r.asked, 1);
  assert.equal(r.left, 1);
});

test('the source and the job never ask at the same time, nor twice for the same thing', async () => {
  const w = world({ 'https://x.example/1': { body: product(9) } }, { delayMs: 20 });
  const list = [item('https://x.example/1')];
  const [a, b] = await Promise.all([checkDue(list, EVERY, w.env()), checkDue(list, EVERY, w.env())]);
  assert.equal(a.asked + b.asked, 1);
  assert.equal(w.asked.length, 1);
});

test('a product taken off the list is forgotten after two months, not before', async () => {
  const w = world({ 'https://gone.example/1': { body: product(9) } });
  await checkDue([item('https://gone.example/1')], EVERY, w.env());
  w.advance(30 * DAY);
  await checkDue([], EVERY, w.env());
  assert.ok((await loadLedger(dir)).tracks['https://gone.example/1'], 'put back within two months, its history is still there');
  w.advance(FORGET_MS);
  await checkDue([], EVERY, w.env());
  assert.equal((await loadLedger(dir)).tracks['https://gone.example/1'], undefined);
});

test('what an answer means', () => {
  const now = START;
  const v = (status: number, body = '', headers: Record<string, string> = {}) => {
    const r = verdictOf({ url: 'https://s.example/p', status, headers, body }, { currency: '', variant: '' }, now);
    return 'reading' in r ? `price ${r.reading.price}` : `${r.problem.code}${r.retryInMs !== undefined ? ` ${r.retryInMs}` : ''}`;
  };
  assert.equal(v(200, product(12.5)), 'price 12.5');
  assert.equal(v(200, '<title>Kettle</title>'), 'no-price');
  assert.equal(v(200, '<title>Just a moment...</title>'), 'blocked');
  assert.equal(v(403), 'blocked');
  assert.equal(v(429), 'rate-limited');
  assert.equal(v(429, '', { 'retry-after': '60' }), 'rate-limited 60000');
  assert.equal(v(503, '', { 'retry-after': '120' }), 'rate-limited 120000');
  assert.equal(v(503), 'unavailable');
  assert.equal(v(404), 'gone');
  assert.equal(v(410), 'gone');
  assert.equal(v(500), 'unavailable');
  assert.equal(v(418), 'http');
  assert.equal(v(404, product(3)), 'gone', 'an error page’s suggestions are not the product');
  assert.equal(retryInMs({ 'retry-after': new Date(now + 90_000).toUTCString() }, now), 90_000);
  assert.equal(retryInMs({ 'retry-after': 'soon' }, now), undefined);
});
