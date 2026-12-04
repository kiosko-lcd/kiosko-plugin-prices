/**
 * The pictures of the README and the store (docs/*.png), painted by Kiosko's
 * own compositor with the sample data: invented products in invented shops
 * (`.example`), so no picture passes for a real offer.
 *
 *   node --conditions=source scripts/screenshots.ts [out folder]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Registry, composeWidget, normalize } from '@kiosko/core';
import { themeById } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';
import { DEMO_KEYS, demoData } from '../src/demo.ts';
import plugin from '../src/index.ts';
import { SOURCE } from '../src/source.ts';

const out = process.argv[2] ? new URL(`file://${process.argv[2].replace(/\/?$/, '/')}`) : new URL('../docs/', import.meta.url);
mkdirSync(out, { recursive: true });
const registry = new Registry();
registry.add(core);
registry.add(plugin);
const now = Date.parse('2026-12-04T17:05:00+01:00');
const theme = themeById('midnight');
const [headphones, , shoes, drill, , tv] = DEMO_KEYS;
const chart = (product: string | undefined) => ({ product, days: 90, showChart: true });

const shots: [string, string, number, number, Record<string, unknown>, string?][] = [
  ['product.png', 'product', 480, 240, chart(headphones)],
  ['product-bar.png', 'product', 900, 220, chart(drill)],
  ['product-small.png', 'product', 320, 160, chart(shoes)],
  ['product-es.png', 'product', 480, 240, chart(headphones), 'es'],
  ['product-zh.png', 'product', 480, 240, chart(drill), 'zh-Hant'],
  ['product-blocked.png', 'product', 480, 240, chart(tv), 'es'],
  ['list.png', 'list', 480, 300, {}],
  ['list-detailed.png', 'list', 480, 300, { layout: 'detailed' }, 'es'],
  ['list-bar.png', 'list', 900, 440, { layout: 'detailed' }],
  ['list-small.png', 'list', 320, 160, {}],
];
for (const [file, w, width, height, options, locale] of shots) {
  const def = plugin.widgets!.find((x) => x.id === w)!;
  const lang = locale ?? 'en';
  const cfg = normalize({ locale: lang, theme: 'midnight' });
  const sources = { [SOURCE]: demoData(now, lang) };
  const title = typeof def.name === 'string' ? def.name : (def.name[lang as 'en'] ?? def.name.en ?? '');
  const r = composeWidget({ cfg, registry, theme, type: `prices/${w}`, width, height, now, options, sources, data: {}, title });
  writeFileSync(new URL(file, out), r.canvas.toBuffer('image/png'));
  console.log(file);
}
