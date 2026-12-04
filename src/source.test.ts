import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sourceAlerts } from '@kiosko/sdk/testing';
import { checkDue, forgetMemory } from './check.ts';
import { demoData } from './demo.ts';
import { DAY, emptyLedger, HOUR, itemOf, recordReading, type Track } from './history.ts';
import { DEFAULT_EVERY_MS, everyOf, MAX_PRODUCTS, MIN_EVERY_MS, products, readList, readProducts, type ProductsOptions } from './source.ts';
import type { Avail, PricesData, WatchItem } from './types.ts';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const options = (list: Partial<ProductsOptions['products'][number]>[], extra: Partial<ProductsOptions> = {}): ProductsOptions => ({
  products: list.map((p) => ({ url: '', name: '', target: 0, currency: 'auto', variant: '', ...p })),
  checkEveryMs: DEFAULT_EVERY_MS,
  notifyTarget: true,
  notifyDrop: 10,
  notifyRestock: true,
  ...extra,
});

test('the list as written: good addresses once each, tracking bits off; bad lines said to be bad', () => {
  const { items, invalid } = readList(
    options([
      { url: 'https://www.ikea.com/es/es/p/kallax-estanteria-blanco-80275887/?utm_source=x&gclid=1', target: 50 },
      { url: 'https://www.ikea.com/es/es/p/kallax-estanteria-blanco-80275887/#reviews' },
      { url: 'www.leroymerlin.es/productos/taladro-85307000.html', name: 'Taladro', currency: 'EUR' },
      { url: 'javascript:alert(1)' },
      { url: 'ftp://files.example/x' },
      { url: '   ' },
    ]),
  );
  assert.equal(items.length, 2);
  assert.equal(items[0]!.key, 'https://www.ikea.com/es/es/p/kallax-estanteria-blanco-80275887/');
  assert.equal(items[0]!.target, 50);
  assert.equal(items[0]!.currency, '');
  assert.equal(items[1]!.url, 'https://www.leroymerlin.es/productos/taladro-85307000.html', 'https:// added');
  assert.equal(items[1]!.currency, 'EUR');
  assert.equal(items[1]!.name, 'Taladro');
  assert.equal(invalid.length, 2);
});

test('at most thirty products, checked at least an hour apart', () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ url: `https://shop.example/p/${i}` }));
  assert.equal(readList(options(many)).items.length, MAX_PRODUCTS);
  assert.equal(everyOf({ checkEveryMs: 60_000 }), MIN_EVERY_MS);
  assert.equal(everyOf({ checkEveryMs: 0 }), DEFAULT_EVERY_MS);
  assert.equal(everyOf({ checkEveryMs: 12 * HOUR }), 12 * HOUR);
  const o = products.options!;
  assert.ok(o, 'the source has options');
});

test('a read: the list saved for the job, the due products checked, every product from the history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prices-source-'));
  forgetMemory();
  try {
    const calls: { items: WatchItem[]; everyMs: number; budgetMs: number }[] = [];
    const fakeCheck: typeof checkDue = async (items, everyMs, env) => {
      calls.push({ items, everyMs, budgetMs: env.budgetMs });
      return { asked: 0, read: 0, problems: {}, left: 0 };
    };
    const o = options([{ url: 'https://shop.example/kettle', target: 30 }, { url: 'not a url at all' }], { checkEveryMs: 3 * HOUR });
    const data = await readProducts(o, { dataDir: dir, locale: 'es', timeoutMs: 240_000, now: () => NOW, check: fakeCheck });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.everyMs, 3 * HOUR);
    assert.equal(calls[0]!.budgetMs, 180_000, 'three quarters of the read’s time');
    assert.equal(data.items.length, 2);
    assert.equal(data.items[0]!.price, undefined);
    assert.equal(data.items[0]!.target, 30);
    assert.equal(data.items[1]!.problem?.code, 'bad-url');
    assert.equal(data.everyMs, 3 * HOUR);
    const saved = JSON.parse(await readFile(join(dir, 'watch.json'), 'utf8'));
    assert.equal(saved.everyMs, 3 * HOUR);
    assert.equal(saved.items.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** A product's history as [hours ago, price, availability]. */
function product(key: string, steps: [number, number, Avail?][], w: Partial<WatchItem> = {}): ReturnType<typeof itemOf> {
  let track: Track | undefined;
  for (const [ago, p, a] of steps) track = recordReading(track, key, { price: p, currency: 'EUR', availability: a ?? 'in', via: 'json-ld', name: 'Kettle' }, NOW - ago * HOUR);
  return itemOf({ key, url: key, name: '', target: 0, currency: '', variant: '', ...w }, track, emptyLedger(), NOW);
}
const data = (...items: ReturnType<typeof itemOf>[]): PricesData => ({ items, everyMs: DEFAULT_EVERY_MS, at: NOW });

test('alerts: at the target, a big drop, back in stock; each once, by its id', () => {
  const target = product('https://a.example/1', [[48, 120], [3, 95]], { target: 100 });
  const drop = product('https://b.example/2', [[48, 200], [2, 170]]);
  const small = product('https://c.example/3', [[48, 200], [2, 190]]);
  const back = product('https://d.example/4', [[72, 50, 'out'], [5, 50, 'in']]);
  const alerts = sourceAlerts(products, { data: data(target, drop, small, back), now: NOW });
  const ids = alerts.map((a) => a.id.split('-')[0]);
  assert.deepEqual(ids, ['target', 'drop', 'stock']);
  const t = alerts[0]!;
  assert.equal(t.level, 'info');
  assert.match(JSON.stringify(t.title), /A tu precio: 95,00\s€/, 'the price in the title, where a panel never cuts it');
  assert.equal(t.text, 'Kettle');
  assert.match(JSON.stringify(t.detail), /Tu objetivo: 100,00\s€/);
  assert.equal(t.source, 'a.example');
  const again = sourceAlerts(products, { data: data(target, drop, small, back), now: NOW + HOUR });
  assert.deepEqual(again.map((a) => a.id), alerts.map((a) => a.id), 'the same ids: shown once');
  assert.match(JSON.stringify(alerts[1]!.title), /Bajada de precio: 170,00\s€ \(−15/);
  assert.match(JSON.stringify(alerts[1]!.detail), /200,00\s€ → 170,00\s€/);
});

test('alerts: a drop to the target is said once, as the target', () => {
  const both = product('https://a.example/1', [[48, 120], [3, 90]], { target: 100 });
  assert.deepEqual(sourceAlerts(products, { data: data(both), now: NOW }).map((a) => a.id.split('-')[0]), ['target']);
});

test('alerts: none for what is out of stock, an old drop, a switched-off kind, or the samples', () => {
  const out = product('https://a.example/1', [[48, 120, 'in'], [3, 90, 'out']], { target: 100 });
  const old = product('https://b.example/2', [[30 * 24, 200], [2 * 24, 150]]);
  assert.deepEqual(sourceAlerts(products, { data: data(out, old), now: NOW }), []);
  const drop = product('https://c.example/3', [[48, 200], [2, 150]]);
  assert.equal(sourceAlerts(products, { data: data(drop), now: NOW, options: { notifyDrop: 0 } }).length, 0);
  assert.equal(sourceAlerts(products, { data: data(drop), now: NOW, options: { notifyDrop: 30 } }).length, 0);
  assert.equal(sourceAlerts(products, { data: data(drop), now: NOW, options: { notifyDrop: 20 } }).length, 1);
  const reached = product('https://a.example/1', [[48, 120], [3, 95]], { target: 100 });
  assert.deepEqual(sourceAlerts(products, { data: data(reached), now: NOW, options: { notifyTarget: false } }).map((a) => a.id.split('-')[0]), ['drop'], 'without the target’s alert, its drop is said as a drop');
  assert.deepEqual(sourceAlerts(products, { now: NOW }), [], 'the samples never alert');
});

test('the samples: invented shops, every case the widgets show', () => {
  const d = demoData(NOW, 'es');
  assert.equal(d.sample, true);
  assert.ok(d.items.every((i) => /\.example$/.test(i.shop)));
  assert.ok(d.items.some((i) => i.reached));
  assert.ok(d.items.some((i) => i.restockedAt !== undefined));
  assert.ok(d.items.some((i) => i.problem?.code === 'blocked' && i.price === undefined));
  assert.ok(d.items.some((i) => i.availability === 'limited'));
  assert.ok(d.items.every((i) => i.price === undefined || i.series.length > 1));
  assert.equal(d.items[0]!.name, 'Auriculares con cancelación de ruido');
  assert.ok(d.items.every((i) => (i.low90 ?? 0) <= (i.price ?? Infinity)));
  assert.ok(NOW - (d.items[0]!.firstAt ?? NOW) > 60 * DAY);
});
