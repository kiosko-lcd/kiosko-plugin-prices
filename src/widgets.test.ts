import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderWidget, tapWidget, widgetState } from '@kiosko/sdk/testing';
import { DEMO_KEYS, demoData } from './demo.ts';
import { DAY } from './history.ts';
import { itemsOf, list } from './list.ts';
import { product } from './product.ts';
import { SOURCE } from './source.ts';
import type { PricesData } from './types.ts';

const NOW = Date.parse('2026-12-04T17:00:00+01:00');
const sources = (locale = 'en', edit: (d: PricesData) => void = () => {}) => {
  const d = demoData(NOW, locale);
  edit(d);
  return { [SOURCE]: d };
};
const SIZES = [
  { w: 180, h: 90 },
  { w: 200, h: 60 },
  { w: 240, h: 40 },
  { w: 320, h: 160 },
  { w: 480, h: 240 },
  { w: 480, h: 300 },
  { w: 300, h: 480 },
  { w: 800, h: 200 },
  { w: 960, h: 40 },
];
const LOCALES = ['en', 'es', 'de', 'zh-Hans', 'zh-Hant'];
/** A figure cut short: a digit right before the ellipsis, or the ellipsis right before a digit. */
const CUT = /\d…|…\d/;

test('no figure is ever cut, nothing is painted outside, in any widget, size or language', () => {
  const cases: [typeof product | typeof list, Record<string, unknown>][] = [
    ...[0, 1, 3, 5].map((i) => [product, { product: DEMO_KEYS[i], days: 90, showChart: true }] as [typeof product, Record<string, unknown>]),
    [product, { product: DEMO_KEYS[1], days: 30, showChart: false }],
    [list, { rows: 0, layout: 'auto', products: [], sort: 'target' }],
    [list, { rows: 0, layout: 'one-line', products: [], sort: 'drop' }],
    [list, { rows: 0, layout: 'detailed', products: [], sort: 'list' }],
  ];
  const bad: string[] = [];
  for (const [w, options] of cases)
    for (const size of SIZES)
      for (const locale of LOCALES) {
        const r = renderWidget(w as never, { size, locale, now: NOW, options, sources: sources(locale) });
        const where = `${w.id} ${String(options.product ?? options.layout)} ${size.w}x${size.h} ${locale}`;
        if (r.error) bad.push(`${where}: threw ${r.error}`);
        if (r.outside) bad.push(`${where}: ${r.outside} px outside`);
        for (const text of r.texts) if (CUT.test(text)) bad.push(`${where}: "${text}"`);
      }
  assert.deepEqual(bad, []);
});

test('the product: its whole price, its move, what it was, and its target reached', () => {
  const r = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'en', now: NOW, sources: sources() });
  assert.ok(r.texts.includes('€279.00'), r.texts.join(' | '));
  assert.ok(r.texts.includes('−6.7%'));
  assert.ok(r.texts.some((t) => t.includes('was €299')));
  assert.ok(r.texts.includes('At your price'));
  const es = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'es', now: NOW, sources: sources('es') });
  assert.ok(es.texts.some((t) => /279,00\s€/.test(t)), es.texts.join(' | '));
  assert.ok(es.texts.includes('A tu precio'));
  // A tile wide enough for the whole change line beside the chart (on 900 px the last piece gives way).
  const wide = renderWidget(product, { size: { w: 1280, h: 220 }, locale: 'en', now: NOW, sources: sources() });
  assert.ok(wide.texts.some((t) => t.includes('lowest in 90 days')), wide.texts.join(' | '));
  assert.ok(wide.texts.some((t) => t.includes('In stock')), wide.texts.join(' | '));
});

test('the product: one far from its target says how far, and its lows', () => {
  const r = renderWidget(product, { size: { w: 900, h: 240 }, locale: 'en', now: NOW, options: { product: DEMO_KEYS[3], days: 90, showChart: true }, sources: sources() });
  assert.ok(r.texts.some((t) => /€14\.99 to go/.test(t)), r.texts.join(' | '));
  assert.ok(r.texts.some((t) => /Limited stock|Few left/i.test(t)), r.texts.join(' | '));
});

test('the product: a shop that blocks reads says so, in words', () => {
  const tv = DEMO_KEYS[5]!;
  const en = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'en', now: NOW, options: { product: tv, days: 90, showChart: true }, sources: sources() });
  assert.ok(en.texts.some((t) => /This shop blocks automatic reads/.test(t)), en.texts.join(' | '));
  const es = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'es', now: NOW, options: { product: tv, days: 90, showChart: true }, sources: sources('es') });
  assert.ok(es.texts.some((t) => /Esta tienda bloquea las lecturas automáticas/.test(t)), es.texts.join(' | '));
  const noPrice = renderWidget(product, {
    size: { w: 480, h: 240 },
    locale: 'es',
    now: NOW,
    options: { product: tv, days: 90, showChart: true },
    sources: sources('es', (d) => (d.items[5]!.problem = { code: 'no-price', status: 200, at: NOW })),
  });
  // The message wraps where the panel's font says: read it whole.
  assert.match(noPrice.texts.join(' '), /Esta tienda no publica el precio en un formato legible/);
});

test('the product: before anything is set up, and a product no longer in the list', () => {
  const none = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'en', now: NOW, sources: {} });
  assert.equal(none.error, undefined);
  assert.ok(none.texts.length > 0);
  const empty = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'en', now: NOW, sources: sources('en', (d) => (d.items = [])) });
  assert.ok(empty.texts.some((t) => /Settings/.test(t)), empty.texts.join(' | '));
  const missing = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'en', now: NOW, options: { product: 'https://elsewhere.example/x', days: 90, showChart: true }, sources: sources() });
  assert.ok(missing.texts.length > 0);
  assert.equal(widgetState(product, 'empty', { now: NOW, options: { product: 'https://elsewhere.example/x', days: 90, showChart: true }, sources: sources() }), true);
});

test('a tap shows the next product, and after the last, the one chosen', async () => {
  const s = sources();
  const options = { product: DEMO_KEYS[0], days: 90, showChart: true };
  let view: unknown;
  const seen: unknown[] = [];
  for (let i = 0; i < DEMO_KEYS.length; i++) {
    const r = await tapWidget(product, { fx: 0.5, fy: 0.5 }, { now: NOW, options, sources: s, ...(view !== undefined ? { view } : {}) });
    assert.ok(r && 'view' in r, JSON.stringify(r));
    view = r.view;
    seen.push(view);
  }
  assert.deepEqual(seen, [...DEMO_KEYS.slice(1), null]);
  const shown = renderWidget(product, { size: { w: 480, h: 240 }, locale: 'en', now: NOW, options, sources: s, view: DEMO_KEYS[1], touch: true });
  assert.ok(shown.texts.some((t) => t.includes('Bookcase')), shown.texts.join(' | '));
  assert.ok(shown.texts.includes('2/6'), 'on a touch screen, which of how many');
  const one = await tapWidget(product, { fx: 0.5, fy: 0.5 }, { now: NOW, options, sources: sources('en', (d) => (d.items = d.items.slice(0, 1))) });
  assert.deepEqual(one, { pass: true }, 'one product: the tap is not its');
});

test('urgent at the target; idle when nothing moved lately', () => {
  assert.equal(widgetState(product, 'urgent', { now: NOW, sources: sources() }), true);
  const bookcase = { product: DEMO_KEYS[1], days: 90, showChart: true };
  assert.equal(widgetState(product, 'urgent', { now: NOW, options: bookcase, sources: sources() }), false);
  assert.equal(widgetState(product, 'idle', { now: NOW, options: bookcase, sources: sources() }), true);
  assert.equal(widgetState(list, 'urgent', { now: NOW, sources: sources() }), true);
  const calm = sources('en', (d) => (d.items = d.items.filter((i) => !i.reached && !(i.changedAt && NOW - i.changedAt < DAY) && !(i.restockedAt && NOW - i.restockedAt < DAY))));
  assert.equal(widgetState(list, 'urgent', { now: NOW, sources: calm }), false);
  assert.equal(widgetState(list, 'idle', { now: NOW, sources: calm }), true);
});

test('the list: the ones at or nearest their target first, or the biggest drops, or as listed', () => {
  const d = demoData(NOW, 'en');
  const byTarget = itemsOf(d, { products: [], sort: 'target' }, NOW).map((i) => i.name);
  assert.equal(byTarget[0], 'Noise-cancelling headphones');
  assert.equal(byTarget[byTarget.length - 1], '55-inch TV', 'without a price, last');
  const byDrop = itemsOf(d, { products: [], sort: 'drop' }, NOW);
  for (let i = 1; i < byDrop.length; i++) if (byDrop[i]!.price !== undefined) assert.ok((byDrop[i - 1]!.changePct ?? 0) <= (byDrop[i]!.changePct ?? 0) || NOW - (byDrop[i]!.changedAt ?? 0) >= 30 * DAY);
  assert.deepEqual(itemsOf(d, { products: [], sort: 'list' }, NOW).map((i) => i.key), DEMO_KEYS);
  assert.deepEqual(itemsOf(d, { products: ['muebles.example'], sort: 'list' }, NOW).map((i) => i.name), ['Bookcase, white, 77×147 cm']);
  const r = renderWidget(list, { size: { w: 480, h: 300 }, locale: 'en', now: NOW, sources: sources() });
  assert.ok(r.texts.includes('blocks reads'), r.texts.join(' | '));
  assert.ok(r.texts.includes('€279.00'));
});

test('the list: a filter that matches nothing is empty; no products says how to add them', () => {
  assert.equal(widgetState(list, 'empty', { now: NOW, options: { products: ['nothing-like-this'] }, sources: sources() }), true);
  assert.equal(widgetState(list, 'empty', { now: NOW, sources: sources() }), false);
  const none = renderWidget(list, { size: { w: 480, h: 300 }, locale: 'es', now: NOW, sources: sources('es', (d) => (d.items = [])) });
  assert.ok(none.texts.some((t) => /Ajustes/.test(t)), none.texts.join(' | '));
});
