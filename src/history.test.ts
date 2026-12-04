import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  backoffMs, compact, DAY, emptyLedger, HISTORY_FILE, HOUR, isDue, itemOf, KEEP_MS, loadLedger, loadWatch, MAX_POINTS, recordProblem, recordReading, saveLedger, saveWatch, seriesOf, SERIES_POINTS, type Stored, type Track,
} from './history.ts';
import type { Reading, WatchItem } from './types.ts';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const reading = (price: number, extra: Partial<Reading> = {}): Reading => ({ price, currency: 'EUR', availability: 'in', via: 'json-ld', ...extra });
const watch = (extra: Partial<WatchItem> = {}): WatchItem => ({ key: 'https://shop.example/p', url: 'https://shop.example/p', name: '', target: 0, currency: '', variant: '', ...extra });

/** A history from [days ago, price, availability?] readings, one every six hours in between. */
function historyOf(steps: [number, number, Stored['a']?][], now = NOW): Track {
  let track: Track | undefined;
  const sorted = [...steps].sort((a, b) => b[0] - a[0]);
  sorted.forEach(([ago, p, a], i) => {
    const until = i + 1 < sorted.length ? now - sorted[i + 1]![0] * DAY : now;
    for (let t = now - ago * DAY; t < until || (i + 1 === sorted.length && t <= until); t += 6 * HOUR) track = recordReading(track, 'https://shop.example/p', reading(p, { availability: a ?? 'in' }), t);
  });
  return track!;
}

test('a run of equal prices keeps its first and last reading', () => {
  const track = historyOf([[30, 100], [10, 90]]);
  assert.equal(track.points.length, 4);
  assert.deepEqual(track.points.map((p) => p.p), [100, 100, 90, 90]);
  assert.equal(track.points[3]!.t, NOW);
});

test('old readings thin out to a day each (its lowest), the oldest go, and there is a ceiling', () => {
  const points: Stored[] = [];
  for (let t = NOW - 500 * DAY; t <= NOW; t += 3 * HOUR) points.push({ t, p: 100 + ((t / (3 * HOUR)) % 7) });
  const out = compact(points, NOW);
  assert.ok(out.length <= MAX_POINTS, `${out.length}`);
  assert.ok(out[0]!.t >= NOW - KEEP_MS);
  assert.equal(out[out.length - 1]!.t, NOW, 'the latest reading stays');
  const old = out.filter((p) => p.t < NOW - 90 * DAY);
  const days = new Set(old.map((p) => Math.floor(p.t / DAY)));
  assert.equal(days.size, old.length, 'one a day');
  assert.ok(old.slice(0, -1).every((p) => p.p === 100), 'the day’s lowest (the last old day is cut by the 90-day line)');
});

test('the change, the lows and the chart’s points', () => {
  const track = historyOf([[80, 95], [40, 120], [20, 110], [2, 105]]);
  const item = itemOf(watch(), track, emptyLedger(), NOW);
  assert.equal(item.price, 105);
  assert.equal(item.prev, 110);
  assert.ok(Math.abs(item.changePct! - (-5 / 110) * 100) < 1e-9);
  assert.equal(item.changedAt, NOW - 2 * DAY);
  assert.equal(item.low30, 105, 'over 30 days: 120 when it started, 110, then 105');
  assert.equal(item.low90, 95);
  assert.equal(item.series[0]!.t, NOW - 80 * DAY, 'the chart starts at the first reading');
  assert.equal(item.series[item.series.length - 1]!.p, 105);
  assert.equal(item.shop, 'example', 'no www., m. or shop. before it');
  assert.equal(item.currency, 'EUR');
});

test('the low of a window counts the price that held when it began', () => {
  const track = historyOf([[60, 80], [45, 100]]);
  const item = itemOf(watch(), track, emptyLedger(), NOW);
  assert.equal(item.low30, 100);
  assert.equal(item.low90, 80);
});

test('the chart is thinned to a ceiling, keeping each stretch’s lowest and the latest price', () => {
  const points: Stored[] = [];
  for (let t = NOW - 89 * DAY; t <= NOW; t += HOUR) points.push({ t, p: 100 + ((t / HOUR) % 13) });
  const s = seriesOf(points, NOW);
  assert.ok(s.length <= SERIES_POINTS + 1, `${s.length}`);
  assert.equal(s[s.length - 1]!.t, NOW);
  assert.equal(Math.min(...s.map((p) => p.p)), 100);
});

test('the target: reached, since when, and only in the same currency', () => {
  const track = historyOf([[20, 120], [5, 99], [1, 95]]);
  const at = itemOf(watch({ target: 100 }), track, emptyLedger(), NOW);
  assert.equal(at.reached, true);
  assert.equal(at.reachedAt, NOW - 5 * DAY, 'since it first went under, not since the last move');
  assert.equal(at.target, 100);
  const not = itemOf(watch({ target: 90 }), track, emptyLedger(), NOW);
  assert.equal(not.reached, false);
  assert.equal(not.reachedAt, undefined);
  const other = itemOf(watch({ target: 100, currency: 'GBP' }), track, emptyLedger(), NOW);
  assert.equal(other.reached, false, 'a target in pounds says nothing of a price in euros');
  const noSize = recordReading(track, track.url, { price: 80, currency: 'EUR', availability: 'in', via: 'json-ld', offer: { count: 8, variant: '35.5', missing: '42' } }, NOW + HOUR);
  assert.equal(itemOf(watch({ target: 100, variant: '42' }), noSize, emptyLedger(), NOW + HOUR).reached, false, 'nor of a size that is not the one asked for');
});

test('back in stock: the latest move from out of stock, within the week', () => {
  const back = historyOf([[20, 100, 'in'], [10, 100, 'out'], [2, 100, 'in']]);
  assert.equal(itemOf(watch(), back, emptyLedger(), NOW).restockedAt, NOW - 2 * DAY);
  const longAgo = historyOf([[30, 100, 'out'], [12, 100, 'in']]);
  assert.equal(itemOf(watch(), longAgo, emptyLedger(), NOW).restockedAt, undefined);
  const still = historyOf([[10, 100, 'in'], [2, 100, 'out']]);
  const item = itemOf(watch(), still, emptyLedger(), NOW);
  assert.equal(item.restockedAt, undefined);
  assert.equal(item.availability, 'out');
});

test('a problem keeps the history, and says when to try again', () => {
  const track = historyOf([[5, 100]]);
  const failed = recordProblem(track, track.url, { code: 'blocked', status: 403 }, NOW, 6 * HOUR);
  assert.equal(failed.points.length, track.points.length);
  assert.equal(failed.fails, 1);
  assert.equal(failed.nextAt, NOW + 12 * HOUR);
  const item = itemOf(watch(), failed, emptyLedger(), NOW);
  assert.equal(item.price, 100, 'the last price read');
  assert.equal(item.problem?.code, 'blocked');
  const again = recordReading(failed, track.url, reading(98), NOW + 13 * HOUR);
  assert.equal(again.fails, 0);
  assert.equal(again.problem, undefined);
  assert.equal(again.nextAt, undefined);
});

test('back-offs: walls and requests to wait are left alone long, hiccups briefly', () => {
  const every = 6 * HOUR;
  assert.equal(backoffMs('blocked', 1, every), 12 * HOUR);
  assert.equal(backoffMs('blocked', 2, every), 24 * HOUR);
  assert.equal(backoffMs('blocked', 9, every), 72 * HOUR);
  assert.equal(backoffMs('rate-limited', 1, every, 2 * HOUR), 2 * HOUR, 'when the shop said');
  assert.equal(backoffMs('rate-limited', 1, every, 60_000), HOUR, 'never sooner than an hour');
  assert.equal(backoffMs('rate-limited', 1, every, 30 * DAY), 48 * HOUR);
  assert.equal(backoffMs('no-price', 1, every), every);
  assert.equal(backoffMs('no-price', 3, every), 24 * HOUR);
  assert.equal(backoffMs('unreachable', 1, every), HOUR);
  assert.equal(backoffMs('unreachable', 10, every), 24 * HOUR);
  assert.equal(backoffMs('private', 1, every), 7 * DAY);
  for (const code of ['blocked', 'rate-limited', 'no-price', 'unreachable', 'timeout', 'gone', 'unavailable'] as const)
    for (let n = 1; n < 12; n++) assert.ok(backoffMs(code, n, every) >= HOUR, `${code} ${n}`);
});

test('due: never asked, its period over, its back-off over', () => {
  const every = 6 * HOUR;
  assert.equal(isDue(undefined, NOW, every), true);
  const t = recordReading(undefined, 'u', reading(10), NOW);
  assert.equal(isDue(t, NOW + HOUR, every), false);
  assert.equal(isDue(t, NOW + every - 5 * 60_000, every), true, 'a little slack, so a read a minute early does not wait a whole period');
  const failed = recordProblem(t, 'u', { code: 'blocked' }, NOW, every);
  assert.equal(isDue(failed, NOW + every, every), false);
  assert.equal(isDue(failed, NOW + 12 * HOUR, every), true);
});

test('a product never asked, from a shop that is resting, says why', () => {
  const ledger = emptyLedger();
  ledger.hosts['shop.example'] = { until: NOW + 5 * HOUR, code: 'blocked', status: 403 };
  const item = itemOf(watch({ url: 'https://shop.example/es/p/hervidor-electrico-1-7-l-80275887' }), undefined, ledger, NOW);
  assert.equal(item.problem?.code, 'blocked');
  assert.equal(item.nextAt, NOW + 5 * HOUR);
  assert.equal(item.price, undefined);
  assert.equal(item.name, 'Hervidor electrico 1 7 l', 'a name from the address until the page gives one');
});

test('the name: the user’s, else the page’s', () => {
  const track = recordReading(undefined, 'https://shop.example/p', reading(10, { name: 'Kettle 1.7 L' }), NOW);
  assert.equal(itemOf(watch(), track, emptyLedger(), NOW).name, 'Kettle 1.7 L');
  assert.equal(itemOf(watch({ name: 'My kettle' }), track, emptyLedger(), NOW).name, 'My kettle');
});

test('on disk: saved whole, read back, and a broken file is an empty history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prices-history-'));
  try {
    assert.deepEqual(await loadLedger(dir), emptyLedger());
    const ledger = emptyLedger();
    ledger.tracks.a = historyOf([[3, 10]]);
    await saveLedger(dir, ledger);
    const back = await loadLedger(dir);
    assert.equal(back.tracks.a?.points.length, ledger.tracks.a.points.length);
    await writeFile(join(dir, HISTORY_FILE), '{"version":1,"tracks":');
    assert.deepEqual(await loadLedger(dir), emptyLedger());
    assert.equal(await loadWatch(dir), undefined);
    await saveWatch(dir, { version: 1, everyMs: HOUR, items: [watch()] });
    assert.equal((await loadWatch(dir))?.items.length, 1);
    assert.doesNotMatch(await readFile(join(dir, 'watch.json'), 'utf8'), /\n/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
