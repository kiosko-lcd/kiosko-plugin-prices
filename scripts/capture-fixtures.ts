/**
 * Reads one product page of each shop the tests know, with the plugin's own
 * reader (its User-Agent, its limits, no cookies), and keeps in
 * src/fixtures/<shop>.html only what the price reader looks at: the page's
 * title and canonical link, its JSON-LD scripts (without their customer
 * reviews), its meta tags about the product and its microdata tags. Nothing
 * else of the page, and nothing of the answer's headers (no cookies).
 *
 * One request per shop, one after another, three seconds apart.
 *
 *   node --conditions=source scripts/capture-fixtures.ts [--raw <folder>] [shop…]
 *
 * --raw also saves each whole page there (for working on the reader; never
 * committed).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FetchProblem, fetchPage } from '../src/net.ts';
import { fragmentsOf } from './fragments.ts';
import { SHOPS } from '../src/fixtures/shops.ts';

const args = process.argv.slice(2);
const rawAt = args.indexOf('--raw');
const rawDir = rawAt >= 0 ? args[rawAt + 1] : undefined;
const only = args.filter((a, i) => !a.startsWith('--') && (rawAt < 0 || i !== rawAt + 1));
const root = new URL('../src/fixtures/', import.meta.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
if (rawDir) mkdirSync(rawDir, { recursive: true });

let first = true;
for (const shop of SHOPS.filter((s) => !only.length || only.includes(s.id))) {
  if (!first) await sleep(3000);
  first = false;
  const day = new Date().toISOString().slice(0, 10);
  try {
    const page = await fetchPage(shop.url, { locale: 'es-ES' });
    const head = `<!-- ${shop.id}: ${shop.url}\n     answered ${page.status}${page.url !== shop.url ? ` from ${page.url}` : ''} on ${day}; only the parts the price reader looks at -->\n`;
    writeFileSync(new URL(`${shop.id}.html`, root), `${head}${fragmentsOf(page.body)}\n`);
    if (rawDir) writeFileSync(join(rawDir, `${shop.id}.html`), page.body);
    console.log(`${shop.id}: HTTP ${page.status}, ${page.body.length} chars`);
  } catch (err) {
    const what = err instanceof FetchProblem ? `${err.code}: ${err.message}` : String(err);
    writeFileSync(new URL(`${shop.id}.html`, root), `<!-- ${shop.id}: ${shop.url}\n     could not be read on ${day}: ${what} -->\n`);
    console.log(`${shop.id}: ${what}`);
  }
}
