/**
 * Sample products for the gallery, the editor before anything is set up and
 * the screenshots. Invented: no shop's real product or price (the shops are
 * `.example` addresses), so a picture of the panel never passes for an offer.
 * Their histories are made the way the source makes them (history.ts), so
 * the lows, changes and targets are worked out as for real ones.
 */
import { DAY, HOUR, emptyLedger, itemOf, type Stored, type Track } from './history.ts';
import type { Avail, PricesData, ProblemCode, WatchItem } from './types.ts';

type Names = Record<'en' | 'es' | 'de' | 'zh-Hans' | 'zh-Hant', string>;

interface Sample {
  id: string;
  shop: string;
  name: Names;
  target: number;
  /** [days ago, price, availability]: the price from then on. */
  steps: [number, number, Avail?][];
  offer?: Track['offer'];
  problem?: ProblemCode;
}

const SAMPLES: Sample[] = [
  {
    id: 'headphones',
    shop: 'sonido.example',
    name: { en: 'Noise-cancelling headphones', es: 'Auriculares con cancelación de ruido', de: 'Kopfhörer mit Geräuschunterdrückung', 'zh-Hans': '降噪耳机', 'zh-Hant': '降噪耳機' },
    target: 280,
    steps: [[90, 379, 'in'], [61, 349, 'in'], [33, 329, 'in'], [12, 299, 'in'], [24, 319, 'in'], [0.1, 279, 'in']],
    offer: { count: 3, seller: 'Sonido Directo' },
  },
  {
    id: 'bookcase',
    shop: 'muebles.example',
    name: { en: 'Bookcase, white, 77×147 cm', es: 'Estantería blanca, 77×147 cm', de: 'Regal, weiß, 77×147 cm', 'zh-Hans': '白色书架 77×147 cm', 'zh-Hant': '白色書架 77×147 cm' },
    target: 50,
    steps: [[90, 59.99, 'in'], [44, 54.99, 'in']],
  },
  {
    id: 'shoes',
    shop: 'deportes.example',
    name: { en: 'Running shoes, size 42', es: 'Zapatillas de running, talla 42', de: 'Laufschuhe, Größe 42', 'zh-Hans': '跑鞋 42 码', 'zh-Hant': '跑鞋 42 號' },
    target: 70,
    steps: [[80, 89.95, 'in'], [40, 74.95, 'in'], [20, 74.95, 'out'], [6, 84.95, 'out'], [0.3, 84.95, 'in']],
    offer: { count: 9, variant: '42' },
  },
  {
    id: 'drill',
    shop: 'bricolaje.example',
    name: { en: 'Cordless drill 18 V', es: 'Taladro sin cable 18 V', de: 'Akkubohrschrauber 18 V', 'zh-Hans': '18V 无线电钻', 'zh-Hant': '18V 無線電鑽' },
    target: 90,
    steps: [[90, 115.99, 'in'], [50, 99.99, 'in'], [15, 109.99, 'limited'], [3, 104.99, 'limited']],
  },
  {
    id: 'coffee',
    shop: 'hogar.example',
    name: { en: 'Espresso machine', es: 'Cafetera espresso', de: 'Espressomaschine', 'zh-Hans': '意式咖啡机', 'zh-Hant': '義式咖啡機' },
    target: 0,
    steps: [[70, 249, 'in'], [30, 229, 'in'], [9, 239, 'in']],
  },
  {
    id: 'tv',
    shop: 'tele.example',
    name: { en: '55-inch TV', es: 'Televisor de 55 pulgadas', de: '55-Zoll-Fernseher', 'zh-Hans': '55 英寸电视', 'zh-Hant': '55 吋電視' },
    target: 500,
    steps: [],
    problem: 'blocked',
  },
];

/** A history as the source keeps it: the steps, with a check every six hours between them. */
function trackOf(s: Sample, now: number): Track {
  const steps = [...s.steps].sort((a, b) => b[0] - a[0]);
  const points: Stored[] = [];
  const at = (daysAgo: number) => Math.round((now - daysAgo * DAY) / 60_000) * 60_000;
  steps.forEach(([ago, p, a], i) => {
    const from = at(ago);
    const until = i + 1 < steps.length ? at(steps[i + 1]![0]) : now - HOUR;
    for (let t = from; t <= until; t += 6 * HOUR) {
      const point: Stored = { t, p, ...(a && a !== 'unknown' ? { a } : {}) };
      const last = points[points.length - 1];
      const before = points[points.length - 2];
      if (last && before && last.p === p && before.p === p && last.a === point.a) points[points.length - 1] = point;
      else points.push(point);
    }
  });
  const last = points[points.length - 1];
  return {
    url: `https://${s.shop}/${s.id}`,
    currency: 'EUR',
    ...(last?.a ? { avail: last.a } : {}),
    ...(s.offer ? { offer: s.offer } : {}),
    via: 'json-ld',
    points,
    ...(points[0] ? { firstAt: points[0].t } : {}),
    checkedAt: s.problem ? now - 2 * HOUR : (last?.t ?? now),
    ...(last ? { okAt: last.t } : {}),
    fails: s.problem ? 1 : 0,
    ...(s.problem ? { problem: { code: s.problem, status: 403, at: now - 2 * HOUR }, nextAt: now + 10 * HOUR } : {}),
  };
}

const langOf = (locale: string): keyof Names => (/^zh-(hant|tw|hk|mo)/i.test(locale) ? 'zh-Hant' : /^zh/i.test(locale) ? 'zh-Hans' : /^es/i.test(locale) ? 'es' : /^de/i.test(locale) ? 'de' : 'en');

export function demoData(now: number, locale = 'en'): PricesData {
  const ledger = emptyLedger();
  const items = SAMPLES.map((s) => {
    const w: WatchItem = { key: `https://${s.shop}/${s.id}`, url: `https://${s.shop}/${s.id}`, name: s.name[langOf(locale)], target: s.target, currency: '', variant: '' };
    return itemOf(w, trackOf(s, now), ledger, now);
  });
  return { items, everyMs: 6 * HOUR, at: now, sample: true };
}

/** The sample products' keys, for widget demos that pick one. */
export const DEMO_KEYS = SAMPLES.map((s) => `https://${s.shop}/${s.id}`);
