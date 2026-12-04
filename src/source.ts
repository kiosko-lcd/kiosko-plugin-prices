/**
 * `prices/products`: the user's list of products and what is known of each.
 * Read every few minutes, from the history file (cheap); a shop is asked only
 * for the products that are due (check.ts), so however often it is read,
 * each product's page is asked for at most once per period, the period the
 * user sets (six hours by default, never under one). The background job
 * keeps the same history going while no widget shows it.
 *
 * Alerts: a price at or under its target, a drop of at least the percentage
 * set, and a product back in stock. They also work with no widget, with the
 * source's own switch (Settings → Data sources → Prices → *Watch for alerts
 * without a widget*).
 */
import { defineSource, t, type Alert, type Localized, type Logger } from '@kiosko/sdk';
import { checkDue, ledgerOf } from './check.ts';
import { demoData } from './demo.ts';
import { SOURCE } from './draw.ts';
import { money, pct } from './format.ts';
import { DAY, HOUR, itemOf, saveWatch } from './history.ts';
import { L, LANGUAGES } from './i18n.ts';
import type { Item, PricesData, WatchItem } from './types.ts';
import { parseProductUrl, productKey } from './url.ts';

export { SOURCE };
export const MAX_PRODUCTS = 30;
export const DEFAULT_EVERY_MS = 6 * HOUR;
export const MIN_EVERY_MS = HOUR;

export const CURRENCIES = ['auto', 'EUR', 'USD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'JPY', 'CNY', 'TWD', 'HKD'] as const;

const productItem = t.object({
  url: t.string({
    format: 'url',
    risk: 'network',
    label: L('Product page', 'Página del producto', 'Produktseite', '商品页面', '商品頁面'),
    placeholder: 'https://www.ikea.com/es/es/p/…',
    help: L(
      'The link of the product’s page in the shop, as you see it in your browser.',
      'El enlace de la página del producto en la tienda, tal como lo ves en el navegador.',
      'Der Link zur Produktseite im Shop, so wie du ihn im Browser siehst.',
      '商店中商品页面的链接，即浏览器里看到的地址。',
      '商店中商品頁面的連結，即瀏覽器裡看到的網址。',
    ),
  }),
  name: t.string({
    label: L('Name', 'Nombre', 'Name', '名称', '名稱'),
    help: L('Empty: the one the page gives.', 'Vacío: el que da la página.', 'Leer: der, den die Seite angibt.', '留空：使用页面上的名称。', '留空：使用頁面上的名稱。'),
  }),
  target: t.number({
    default: 0,
    min: 0,
    label: L('Target price', 'Precio objetivo', 'Zielpreis', '目标价', '目標價'),
    help: L('Tell me when it costs this or less. 0 = no target.', 'Avisar cuando cueste esto o menos. 0 = sin objetivo.', 'Melden, wenn es so viel oder weniger kostet. 0 = kein Ziel.', '价格不高于此值时提醒。0 = 不设目标。', '價格不高於此值時提醒。0 = 不設目標。'),
  }),
  currency: t.enum(CURRENCIES, {
    default: 'auto',
    label: L('Currency', 'Moneda', 'Währung', '货币', '貨幣'),
    labels: { auto: L('The page’s', 'La de la página', 'Die der Seite', '页面所用货币', '頁面所用貨幣') },
    help: L(
      'The currency of your target. A page that offers several picks this one; one that says none is taken to be in it.',
      'La moneda de tu objetivo. Si la página ofrece varias, se elige esta; si no dice ninguna, se entiende que es esta.',
      'Die Währung deines Ziels. Bietet die Seite mehrere an, wird diese genommen; nennt sie keine, gilt diese.',
      '目标价所用货币。页面提供多种货币时选用此货币；页面未注明时按此货币处理。',
      '目標價所用貨幣。頁面提供多種貨幣時選用此貨幣；頁面未註明時按此貨幣處理。',
    ),
  }),
  variant: t.string({
    advanced: true,
    label: L('Size or variant', 'Talla o variante', 'Größe oder Variante', '尺码或规格', '尺碼或規格'),
    help: L(
      'For a page with sizes or colours at different prices (shoes, clothes): the one you want, as the shop writes it (42, XL). Empty: the cheapest.',
      'Para una página con tallas o colores a distintos precios (zapatillas, ropa): la que quieres, como la escribe la tienda (42, XL). Vacío: la más barata.',
      'Für eine Seite mit Größen oder Farben zu verschiedenen Preisen (Schuhe, Kleidung): die gewünschte, wie der Shop sie schreibt (42, XL). Leer: die günstigste.',
      '适用于不同尺码或颜色价格不同的页面（鞋、服装）：填写你要的那个，按商店的写法（42、XL）。留空：最便宜的。',
      '適用於不同尺碼或顏色價格不同的頁面（鞋、服飾）：填寫你要的那個，依商店的寫法（42、XL）。留空：最便宜的。',
    ),
  }),
});

export const productsOptions = t.object({
  products: t.list(productItem, { max: MAX_PRODUCTS, default: [], label: L('Your products', 'Tus productos', 'Deine Produkte', '你的商品', '你的商品') }),
  checkEveryMs: t.duration({
    default: DEFAULT_EVERY_MS,
    min: MIN_EVERY_MS,
    label: L('Check each product every', 'Comprobar cada producto cada', 'Jedes Produkt prüfen alle', '每件商品的检查间隔', '每件商品的檢查間隔'),
    help: L(
      'At least an hour: shops don’t like being asked often, and prices seldom change more than a few times a day.',
      'Como poco una hora: a las tiendas no les gusta que se les pregunte a menudo, y los precios rara vez cambian más de unas pocas veces al día.',
      'Mindestens eine Stunde: Shops mögen keine häufigen Abfragen, und Preise ändern sich selten öfter als ein paar Mal am Tag.',
      '至少一小时：商店不喜欢被频繁访问，价格一天内也很少变动几次以上。',
      '至少一小時：商店不喜歡被頻繁存取，價格一天內也很少變動幾次以上。',
    ),
  }),
  notifyTarget: t.boolean({ default: true, label: L('Tell me when a price reaches its target', 'Avisar cuando un precio llegue a su objetivo', 'Melden, wenn ein Preis sein Ziel erreicht', '价格达到目标时提醒', '價格達到目標時提醒') }),
  notifyDrop: t.integer({
    default: 10,
    min: 0,
    max: 100,
    unit: '%',
    label: L('Tell me when a price drops at least', 'Avisar cuando un precio baje al menos', 'Melden, wenn ein Preis mindestens fällt um', '价格降幅达到此值时提醒', '價格降幅達到此值時提醒'),
    help: L('0 = never.', '0 = nunca.', '0 = nie.', '0 = 不提醒。', '0 = 不提醒。'),
  }),
  notifyRestock: t.boolean({ default: true, label: L('Tell me when one is back in stock', 'Avisar cuando vuelva a haber existencias', 'Melden, wenn etwas wieder vorrätig ist', '补货时提醒', '補貨時提醒') }),
});

export interface ProductsOptions {
  products: { url: string; name: string; target: number; currency: string; variant?: string }[];
  checkEveryMs: number;
  notifyTarget: boolean;
  notifyDrop: number;
  notifyRestock: boolean;
}

/** The list as the user wrote it, checked: good addresses (one line each), and the lines that aren't. */
export function readList(o: Pick<ProductsOptions, 'products'>): { items: WatchItem[]; invalid: { url: string; name: string }[] } {
  const items: WatchItem[] = [];
  const invalid: { url: string; name: string }[] = [];
  const seen = new Set<string>();
  for (const p of (o.products ?? []).slice(0, MAX_PRODUCTS)) {
    const url = String(p?.url ?? '').trim();
    if (!url) continue;
    const key = productKey(url);
    if (!key || !parseProductUrl(url)) {
      invalid.push({ url, name: String(p?.name ?? '').trim() });
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    const currency = p.currency && p.currency !== 'auto' ? p.currency : '';
    items.push({ key, url: parseProductUrl(url)!.toString(), name: String(p.name ?? '').trim(), target: Number(p.target) > 0 ? Number(p.target) : 0, currency, variant: String(p.variant ?? '').trim() });
  }
  return { items, invalid };
}

export const everyOf = (o: Pick<ProductsOptions, 'checkEveryMs'>) => Math.max(MIN_EVERY_MS, Number(o.checkEveryMs) || DEFAULT_EVERY_MS);

/** What the widgets get: every product of the list, in its order, from the history. */
export async function readProducts(o: ProductsOptions, env: { dataDir: string; locale: string; signal?: AbortSignal; timeoutMs: number; now?: () => number; check?: typeof checkDue; log?: Logger }): Promise<PricesData> {
  const { items, invalid } = readList(o);
  const everyMs = everyOf(o);
  await saveWatch(env.dataDir, { version: 1, everyMs, items });
  // The shops: what is due, within three quarters of the read's time (the rest waits for the next read).
  await (env.check ?? checkDue)(items, everyMs, { dataDir: env.dataDir, locale: env.locale, ...(env.signal ? { signal: env.signal } : {}), budgetMs: env.timeoutMs * 0.75, ...(env.now ? { now: env.now } : {}), ...(env.log ? { log: env.log } : {}) });
  const ledger = await ledgerOf(env.dataDir);
  const now = (env.now ?? Date.now)();
  const out: Item[] = items.map((w) => itemOf(w, ledger.tracks[w.key], ledger, now));
  invalid.forEach((x, i) => out.push({ key: `invalid-${i}`, url: x.url, shop: '', name: x.name || x.url, availability: 'unknown', reached: false, series: [], problem: { code: 'bad-url', at: now } }));
  return { items: out, everyMs, at: now };
}

// ---------- Alerts ----------

/** A short id for a product, for alert ids. */
function idOf(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

/** A text made in each of the plugin's languages (alerts are asked without one). */
const perLang = (f: (lang: string) => string): Localized => Object.fromEntries(LANGUAGES.map((l) => [l, f(l)])) as Localized;
const WORDS: Record<'target' | 'drop' | 'stock' | 'yours', Record<string, string>> = {
  target: { en: 'At your price', es: 'A tu precio', de: 'Zu deinem Preis', 'zh-Hans': '已到目标价', 'zh-Hant': '已到目標價' },
  drop: { en: 'Price drop', es: 'Bajada de precio', de: 'Preissenkung', 'zh-Hans': '降价', 'zh-Hant': '降價' },
  stock: { en: 'Back in stock', es: 'De nuevo en stock', de: 'Wieder vorrätig', 'zh-Hans': '已补货', 'zh-Hant': '已補貨' },
  yours: { en: 'Your target', es: 'Tu objetivo', de: 'Dein Ziel', 'zh-Hans': '你的目标', 'zh-Hant': '你的目標' },
};
const word = (w: keyof typeof WORDS, l: string) => WORDS[w][l] ?? WORDS[w].en!;
/** "At your price: 285,90 €": the price in the title, where a panel never cuts it. */
const headline = (w: keyof typeof WORDS, item: Item, extra?: (l: string) => string) => perLang((l) => `${word(w, l)}: ${money(l, item.price!, item.currency)}${extra ? ` ${extra(l)}` : ''}`);

/** The alerts the data asks for, as the options say. */
export function alertsOf(data: PricesData | undefined, o: Pick<ProductsOptions, 'notifyTarget' | 'notifyDrop' | 'notifyRestock'>, now: number): Alert[] {
  if (!data || data.sample) return [];
  const out: Alert[] = [];
  for (const item of data.items) {
    if (item.price === undefined) continue;
    const name = item.name.length > 80 ? `${item.name.slice(0, 79)}…` : item.name;
    const buyable = item.availability !== 'out';
    const atTarget = o.notifyTarget && item.reached && buyable && item.reachedAt !== undefined;
    if (atTarget) {
      out.push({
        id: `target-${idOf(item.key)}-${item.reachedAt}`,
        level: 'info',
        title: headline('target', item),
        text: name,
        detail: perLang((l) => `${word('yours', l)}: ${money(l, item.target!, item.currency)}`),
        source: item.shop,
        icon: 'bell-ring',
        sound: 'chime',
      });
    }
    const drop = item.changePct !== undefined && item.changedAt !== undefined && o.notifyDrop > 0 && -item.changePct >= o.notifyDrop && now - item.changedAt < DAY;
    // A drop that reached the target is already said.
    if (drop && buyable && !(atTarget && item.reachedAt === item.changedAt))
      out.push({
        id: `drop-${idOf(item.key)}-${item.changedAt}`,
        level: 'info',
        title: headline('drop', item, (l) => `(${pct(l, item.changePct!)})`),
        text: name,
        ...(item.prev !== undefined ? { detail: perLang((l) => `${money(l, item.prev!, item.currency)} → ${money(l, item.price!, item.currency)}`) } : {}),
        source: item.shop,
        icon: 'bell',
        ttlMs: 12 * HOUR,
      });
    if (o.notifyRestock && item.restockedAt !== undefined && now - item.restockedAt < DAY)
      out.push({ id: `stock-${idOf(item.key)}-${item.restockedAt}`, level: 'info', title: headline('stock', item), text: name, source: item.shop, icon: 'bell', ttlMs: 12 * HOUR });
  }
  return out;
}

export const products = defineSource({
  id: 'products',
  name: L('Prices', 'Precios', 'Preise', '价格', '價格'),
  description: L(
    'Your list of products in online shops: each one’s price, read from its page a few times a day, kept as a history on this machine.',
    'Tu lista de productos de tiendas online: el precio de cada uno, leído de su página unas pocas veces al día y guardado como historial en este equipo.',
    'Deine Liste von Produkten aus Onlineshops: der Preis jedes einzelnen, ein paar Mal am Tag von seiner Seite gelesen und als Verlauf auf diesem Rechner gespeichert.',
    '你在网店关注的商品列表：每天从商品页面读取几次价格，并在本机保存历史记录。',
    '你在網店關注的商品清單：每天從商品頁面讀取幾次價格，並在本機保存歷史紀錄。',
  ),
  options: productsOptions,
  // Read from the history file; the shops are asked only when a product is due (checkEveryMs).
  intervalMs: 10 * 60_000,
  minIntervalMs: 60_000,
  timeoutMs: 4 * 60_000,
  background: true,
  choices: {
    products: (data: PricesData) => (data?.items ?? []).filter((i) => !i.key.startsWith('invalid-')).map((i) => ({ value: i.key, label: i.name, group: i.shop })),
  },
  read: (ctx) => readProducts(ctx.options as ProductsOptions, { dataDir: ctx.dataDir, locale: ctx.locale, signal: ctx.signal, timeoutMs: ctx.timeoutMs ?? 4 * 60_000, log: ctx.log }),
  alerts: ({ data, options, now }) => alertsOf(data as PricesData | undefined, options as ProductsOptions, now),
  demo: ({ now, locale }) => demoData(now ?? Date.now(), locale),
});
