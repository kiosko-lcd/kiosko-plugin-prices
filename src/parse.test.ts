import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SHOPS } from './fixtures/shops.ts';
import { availabilityOf, currencyOf, isBlockedAnswer, parseAmount, parseJsonLoose, pickOffer, readPrice, titleWithoutShop } from './parse.ts';
import { verdictOf } from './check.ts';

/** A recorded answer: the page's fragments, the status it came with and the address it ended at. */
function recorded(id: string): { html: string; status: number; url: string } {
  const html = readFileSync(new URL(`./fixtures/${id}.html`, import.meta.url), 'utf8');
  const m = /^<!-- \S+: (\S+)\s+answered (\d+)(?: from (\S+))? on /.exec(html);
  assert.ok(m, `${id}: the fixture says where it comes from`);
  return { html, status: Number(m[2]), url: m[3] ?? m[1]! };
}

const NOW = Date.parse('2026-12-04T17:00:00+01:00');

// ---------- Real pages (recorded on 2026-12-04, see scripts/capture-fixtures.ts) ----------

test('MediaMarkt: the JSON-LD offer, the cheapest of its sellers, said to be one of four', () => {
  const { html, url } = recorded('mediamarkt');
  const r = readPrice(html, { url, now: NOW });
  assert.ok(r);
  assert.equal(r.price, 285.9);
  assert.equal(r.currency, 'EUR');
  assert.equal(r.availability, 'in');
  assert.equal(r.via, 'json-ld');
  assert.match(r.name ?? '', /WH1000XM5/);
  assert.match(r.image ?? '', /^https:\/\//);
  assert.equal(r.offer?.count, 4);
  assert.ok(r.offer?.seller, 'several sellers: says whose price it is');
});

test('IKEA: the product of the page, not the ones it suggests', () => {
  const { html, url } = recorded('ikea');
  const r = readPrice(html, { url, now: NOW });
  assert.ok(r);
  assert.equal(r.price, 54.99);
  assert.equal(r.currency, 'EUR');
  assert.equal(r.availability, 'in');
  assert.match(r.name ?? '', /KALLAX/);
});

test('Leroy Merlin: read after its redirect to the product’s new address', () => {
  const { html, url } = recorded('leroymerlin');
  assert.match(url, /taladro-con-cable/);
  const r = readPrice(html, { url, now: NOW });
  assert.ok(r);
  assert.equal(r.price, 69.89);
  assert.equal(r.currency, 'EUR');
  assert.match(r.name ?? '', /BOSCH/);
  assert.equal(isBlockedAnswer(200, {}, html), false, 'its page loads a protection script, and is still the page');
});

test('Zalando: sizes at different prices; the cheapest, saying which size, or the one asked for', () => {
  const { html, url } = recorded('zalando');
  const r = readPrice(html, { url, now: NOW });
  assert.ok(r);
  assert.equal(r.price, 80.95);
  assert.equal(r.currency, 'EUR');
  assert.equal(r.offer?.count, 8);
  assert.equal(r.offer?.variant, '35.5');
  const sizes = [...html.matchAll(/"size":\s*"([^"]+)"/g)].map((m) => m[1]!);
  const other = sizes.find((s) => s !== '35.5');
  if (other) {
    const asked = readPrice(html, { url, now: NOW, variant: other });
    assert.ok(asked);
    assert.ok(asked.price >= r.price, `size ${other}: ${asked.price}`);
  }
});

test('Amazon.es: a page with no price a program can read, and no wall: "no readable price", not "blocked"', () => {
  const { html, status, url } = recorded('amazon');
  assert.equal(status, 200);
  assert.equal(readPrice(html, { url, now: NOW }), null);
  assert.equal(isBlockedAnswer(status, {}, html), false);
  const v = verdictOf({ url, status, headers: { 'content-type': 'text/html' }, body: html }, { currency: '', variant: '' }, NOW);
  assert.deepEqual('problem' in v && v.problem.code, 'no-price');
});

test('the shops that answered with a wall are said to block reads', () => {
  for (const id of ['pccomponentes', 'decathlon', 'elcorteingles', 'fnac']) {
    const { html, status, url } = recorded(id);
    assert.equal(status, 403, id);
    assert.equal(readPrice(html, { url, now: NOW }), null, id);
    const v = verdictOf({ url, status, headers: {}, body: html }, { currency: '', variant: '' }, NOW);
    assert.equal('problem' in v && v.problem.code, 'blocked', id);
  }
  // The walls themselves, whatever status they come with.
  for (const id of ['pccomponentes', 'decathlon', 'elcorteingles']) assert.ok(isBlockedAnswer(200, {}, recorded(id).html), id);
});

test('every recorded shop has its fixture, with nothing but the parts the reader looks at', () => {
  for (const s of SHOPS) {
    const { html } = recorded(s.id);
    assert.doesNotMatch(html, /set-cookie|sessionid|csrf/i, s.id);
    assert.ok(html.length < 60_000, `${s.id}: ${html.length} bytes`);
  }
});

// ---------- Made-up pages: the ways of publishing a price that none of the shops tried uses ----------

test('microdata (made up): itemprop price, currency and availability', () => {
  const html = `<html><head><title>Lámpara de pie | Tienda</title></head><body>
    <div itemscope itemtype="https://schema.org/Product">
      <h1 itemprop="name">Lámpara de pie Nórdica</h1>
      <img itemprop="image" src="/img/lampara.jpg">
      <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
        <span itemprop="price" content="49.95">49,95 €</span>
        <meta itemprop="priceCurrency" content="EUR">
        <link itemprop="availability" href="https://schema.org/LimitedAvailability">
      </div>
    </div></body></html>`;
  const r = readPrice(html, { url: 'https://tienda.example/lampara' });
  assert.ok(r);
  assert.equal(r.price, 49.95);
  assert.equal(r.currency, 'EUR');
  assert.equal(r.availability, 'limited');
  assert.equal(r.name, 'Lámpara de pie Nórdica');
  assert.equal(r.via, 'microdata');
});

test('microdata (made up): the price as text, with a comma', () => {
  const html = `<div itemscope itemtype="http://schema.org/Product"><span itemprop="name">Silla</span>
    <div itemprop="offers" itemscope itemtype="http://schema.org/Offer"><span itemprop="price">1.249,00</span><span itemprop="priceCurrency">EUR</span></div></div>`;
  const r = readPrice(html);
  assert.equal(r?.price, 1249);
});

test('OpenGraph product meta tags (made up), the sale price first', () => {
  const html = `<head><meta property="og:title" content="Mochila 20 L - Montaña Shop"><meta property="og:site_name" content="Montaña Shop">
    <meta property="product:price:amount" content="39,99"><meta property="product:price:currency" content="EUR">
    <meta property="product:sale_price:amount" content="29,99"><meta property="product:availability" content="instock">
    <meta property="og:image" content="https://cdn.example/mochila.jpg"></head>`;
  const r = readPrice(html, { url: 'https://montana.example/p/mochila' });
  assert.ok(r);
  assert.equal(r.price, 29.99);
  assert.equal(r.currency, 'EUR');
  assert.equal(r.availability, 'in');
  assert.equal(r.via, 'meta');
  assert.equal(r.name, 'Mochila 20 L');
  assert.equal(r.image, 'https://cdn.example/mochila.jpg');
});

test('JSON-LD in an @graph (made up), with an AggregateOffer: its lowest price, said to be "from"', () => {
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
    {"@type":"WebSite","name":"Tienda"},
    {"@type":"BreadcrumbList","itemListElement":[]},
    {"@type":"Product","name":"Robot aspirador","offers":{"@type":"AggregateOffer","lowPrice":"199.00","highPrice":"249.00","priceCurrency":"EUR","offerCount":5}}
  ]}</script>`;
  const r = readPrice(html);
  assert.ok(r);
  assert.equal(r.price, 199);
  assert.equal(r.offer?.from, true);
});

test('JSON-LD (made up): the price of the product, not of the ones it suggests or a crossed-out one', () => {
  const html = `<link rel="canonical" href="https://shop.example/p/kettle">
    <script type="application/ld+json">[{"@type":"Product","name":"Kettle","url":"https://shop.example/p/kettle",
      "offers":{"@type":"Offer","price":34.5,"priceCurrency":"EUR","availability":"https://schema.org/InStock",
        "priceSpecification":[{"@type":"UnitPriceSpecification","priceType":"https://schema.org/StrikethroughPrice","price":49.99,"priceCurrency":"EUR"}]},
      "isRelatedTo":[{"@type":"Product","name":"Toaster","offers":{"@type":"Offer","price":19.99,"priceCurrency":"EUR"}}]},
     {"@type":"ItemList","itemListElement":[{"@type":"Product","name":"Mug","offers":{"price":4.99,"priceCurrency":"EUR"}}]}]</script>`;
  const r = readPrice(html, { url: 'https://shop.example/p/kettle' });
  assert.ok(r);
  assert.equal(r.name, 'Kettle');
  assert.equal(r.price, 34.5);
});

test('JSON-LD (made up): a used offer and an out-of-stock one give way to a new one in stock', () => {
  const html = `<script type="application/ld+json">{"@type":"Product","name":"Camera","offers":[
    {"@type":"Offer","price":"300","priceCurrency":"EUR","itemCondition":"https://schema.org/UsedCondition","seller":{"name":"Second"}},
    {"@type":"Offer","price":"350","priceCurrency":"EUR","availability":"https://schema.org/OutOfStock","seller":{"name":"Shop"}},
    {"@type":"Offer","price":"399","priceCurrency":"EUR","availability":"https://schema.org/InStock","seller":{"name":"Other"}}]}</script>`;
  const r = readPrice(html);
  assert.equal(r?.price, 399);
  assert.equal(r?.availability, 'in');
  assert.equal(r?.offer?.count, 3);
  assert.equal(r?.offer?.seller, 'Other');
});

test('JSON-LD (made up): all offers out of stock: the cheapest, out of stock', () => {
  const html = `<script type="application/ld+json">{"@type":"Product","name":"Bike","offers":{"@type":"Offer","price":"899.00","priceCurrency":"EUR","availability":"OutOfStock"}}</script>`;
  const r = readPrice(html);
  assert.equal(r?.price, 899);
  assert.equal(r?.availability, 'out');
});

test('JSON-LD (made up): a price in the future is not today’s', () => {
  const html = `<script type="application/ld+json">{"@type":"Product","name":"Sofa","offers":[
    {"@type":"Offer","price":"500","priceCurrency":"EUR"},
    {"@type":"Offer","price":"400","priceCurrency":"EUR","validFrom":"2027-01-07T00:00:00+01:00"}]}</script>`;
  assert.equal(readPrice(html, { now: NOW })?.price, 500);
});

test('JSON-LD (made up): several currencies; the one asked for, else the one most offers use', () => {
  const html = `<script type="application/ld+json">{"@type":"Product","name":"Watch","offers":[
    {"price":"120","priceCurrency":"GBP"},{"price":"150","priceCurrency":"EUR"},{"price":"155","priceCurrency":"EUR"}]}</script>`;
  assert.equal(readPrice(html)?.currency, 'EUR');
  assert.equal(readPrice(html)?.price, 150);
  assert.equal(readPrice(html, { currency: 'GBP' })?.price, 120);
});

test('JSON-LD that pages get wrong still parses: comments, CDATA, trailing commas, raw line breaks', () => {
  assert.deepEqual(parseJsonLoose('<!-- {"a": 1} -->'), { a: 1 });
  assert.deepEqual(parseJsonLoose('/*<![CDATA[*/{"a": 2}/*]]>*/'), { a: 2 });
  assert.deepEqual(parseJsonLoose('{"a": [1, 2,], }'), { a: [1, 2] });
  assert.deepEqual(parseJsonLoose('{"a": "one\ntwo"}'), { a: 'one two' });
  assert.equal(parseJsonLoose('{nope'), undefined);
});

test('no price at all: nothing, rather than a guess', () => {
  assert.equal(readPrice('<html><head><title>Hello</title></head><body>29,99 €</body></html>'), null);
  assert.equal(readPrice('<script type="application/ld+json">{"@type":"Product","name":"Free","offers":{"price":"0"}}</script>'), null);
});

// ---------- Figures and words ----------

test('amounts as shops write them', () => {
  const cases: [unknown, number | undefined][] = [
    [54.99, 54.99],
    ['54.99', 54.99],
    ['54,99', 54.99],
    ['54,99 €', 54.99],
    ['€ 1,299.00', 1299],
    ['1.299,00 €', 1299],
    ['1 299,00', 1299],
    ['1.299', 1299],
    ['1,299', 1299],
    ['0,99', 0.99],
    ['0.999', 0.999],
    ['12.5', 12.5],
    ['2.000.000', 2000000],
    ['US$ 99', 99],
    ['', undefined],
    ['gratis', undefined],
    [0, undefined],
    [-3, undefined],
    [null, undefined],
  ];
  for (const [v, want] of cases) assert.equal(parseAmount(v), want, String(v));
});

test('currencies from codes and symbols', () => {
  assert.equal(currencyOf('eur'), 'EUR');
  assert.equal(currencyOf('€'), 'EUR');
  assert.equal(currencyOf('£'), 'GBP');
  assert.equal(currencyOf('US$'), 'USD');
  assert.equal(currencyOf('NT$'), 'TWD');
  assert.equal(currencyOf('HK$'), 'HKD');
  assert.equal(currencyOf('49,99 zł'), 'PLN');
  assert.equal(currencyOf(''), undefined);
  assert.equal(currencyOf(3), undefined);
});

test('availability in schema.org’s words and in shops’ own', () => {
  assert.equal(availabilityOf('https://schema.org/InStock'), 'in');
  assert.equal(availabilityOf('http://schema.org/OnlineOnly'), 'in');
  assert.equal(availabilityOf('InStoreOnly'), 'limited');
  assert.equal(availabilityOf('LimitedAvailability'), 'limited');
  assert.equal(availabilityOf('PreOrder'), 'later');
  assert.equal(availabilityOf('BackOrder'), 'later');
  assert.equal(availabilityOf('https://schema.org/OutOfStock'), 'out');
  assert.equal(availabilityOf('SoldOut'), 'out');
  assert.equal(availabilityOf('Discontinued'), 'out');
  assert.equal(availabilityOf('in stock'), 'in');
  assert.equal(availabilityOf(undefined), 'unknown');
  assert.equal(availabilityOf('whatever'), 'unknown');
});

test('a variant chosen by its name, or by the address pasted', () => {
  const offers = [
    { price: 90, currency: 'EUR', availability: 'in' as const, variant: '40 · black', urls: ['https://s.example/p?size=40'] },
    { price: 80, currency: 'EUR', availability: 'in' as const, variant: '38 · black', urls: ['https://s.example/p?size=38'] },
    { price: 95, currency: 'EUR', availability: 'in' as const, variant: '42 · black', urls: ['https://s.example/p?size=42'] },
  ];
  assert.equal(pickOffer(offers as never, {})?.offer.price, 80);
  assert.equal(pickOffer(offers as never, { variant: '42' })?.offer.price, 95);
  assert.equal(pickOffer(offers as never, { url: 'https://s.example/p?size=40' })?.offer.price, 90);
  const none = pickOffer(offers as never, { variant: '41' });
  assert.equal(none?.offer.price, 80, 'a size the page doesn’t have: the cheapest, saying so');
  assert.equal(none?.note?.missing, '41');
  assert.equal(pickOffer(offers as never, { variant: '42' })?.note?.missing, undefined);
});

test('a page’s title without the shop’s name', () => {
  assert.equal(titleWithoutShop('Taladro Bosch | Leroy Merlin', 'https://www.leroymerlin.es/p'), 'Taladro Bosch');
  assert.equal(titleWithoutShop('KALLAX Estantería - IKEA', 'https://www.ikea.com/es/es/p'), 'KALLAX Estantería');
  assert.equal(titleWithoutShop('Mochila - Montaña Shop', 'https://montana.example/p', 'Montaña Shop'), 'Mochila');
  assert.equal(titleWithoutShop('Sony WH-1000XM5 - Negro', 'https://www.fnac.es/a'), 'Sony WH-1000XM5 - Negro');
});

// ---------- Walls ----------

test('walls against programs, by status, header or body; a normal page is none', () => {
  assert.ok(isBlockedAnswer(403, {}, ''));
  assert.ok(isBlockedAnswer(401, {}, ''));
  assert.ok(isBlockedAnswer(200, { 'cf-mitigated': 'challenge' }, ''));
  assert.ok(isBlockedAnswer(200, { 'x-datadome': 'protected' }, ''));
  assert.ok(isBlockedAnswer(503, {}, '<html><title>Just a moment...</title><script>window._cf_chl_opt={}</script></html>'));
  assert.ok(isBlockedAnswer(200, {}, '<html><head><title>Amazon.es</title></head><form action="/errors/validateCaptcha"></form></html>'));
  assert.ok(isBlockedAnswer(200, {}, '<html><script src="https://ct.captcha-delivery.com/c.js"></script></html>'), 'a small page that is only the protection');
  const big = `<html>${'<p>product</p>'.repeat(20_000)}<script src="https://js.captcha-delivery.com/x.js"></script></html>`;
  assert.equal(isBlockedAnswer(200, {}, big), false, 'a big page that also loads the protection');
  assert.equal(isBlockedAnswer(200, {}, '<html><title>Kettle</title></html>'), false);
  assert.equal(isBlockedAnswer(404, {}, '<html><title>Not found</title></html>'), false);
});
