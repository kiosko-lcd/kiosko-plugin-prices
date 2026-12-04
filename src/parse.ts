/**
 * The price a product page publishes for programs, in the shop's own
 * structured data, in this order:
 *
 * 1. JSON-LD (schema.org): a `Product` (or `ProductGroup` with its variants,
 *    or anything else with `offers`) and its `Offer`s or `AggregateOffer`:
 *    `price`, `lowPrice` or a `priceSpecification` (never the struck-through
 *    or list price), `priceCurrency`, `availability`; inside `@graph` too.
 * 2. Microdata: `itemprop="price"`, `priceCurrency`, `availability`.
 * 3. Meta tags: `product:price:amount` (and `product:sale_price:amount`),
 *    `og:price:amount`, with their currency and availability.
 *
 * Of several offers it takes, in this order, the size or variant asked for,
 * the currency expected, new rather than second-hand, one that can be bought
 * rather than one that can't, and then the lowest, saying which it took. The
 * name and picture come from the same data (or the page's title and
 * `og:image`). What the page shows only to people, in its own HTML, is not
 * read: that is a shop's design, which changes without notice, not data it
 * publishes.
 */
import { attrsOf, canonicalOf, clean, decodeEntities, metaTags, titleOf } from './html.ts';
import type { Avail, OfferNote, Reading } from './types.ts';

export interface ReadOptions {
  /** The page's address (after redirects): picks the product it is about and resolves relative links. */
  url?: string;
  /** The currency expected, ISO code: preferred among offers, and assumed when the page says none. */
  currency?: string;
  /** A size or variant to prefer ('' for the cheapest). */
  variant?: string;
  /** For prices valid only for a while (epoch ms). */
  now?: number;
}

// ---------- Figures ----------

/**
 * An amount as shops write it: a number, or text with a comma or a point as the decimal mark, with or
 * without thousands separators and a currency around it: `54.99`, `"1.299,00 €"`, `"1,299.00"`,
 * `"1 299,00"`. A single separator followed by exactly three digits is taken for thousands (`1.299` is
 * one thousand two hundred and ninety-nine: prices have cents, not thousandths). None for 0 or less.
 */
export function parseAmount(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : undefined;
  if (typeof v !== 'string') return undefined;
  let s = v.replace(/[\s  '’]/g, '');
  const m = /\d[\d.,]*/.exec(s);
  if (!m) return undefined;
  s = m[0].replace(/[.,]+$/, '');
  const dots = s.split('.').length - 1;
  const commas = s.split(',').length - 1;
  let decimal: '.' | ',' | null = null;
  if (dots && commas) decimal = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
  else if (dots + commas === 1) {
    const [int, frac] = s.split(dots ? '.' : ',') as [string, string];
    decimal = frac.length === 3 && int !== '0' && int !== '' ? null : dots ? '.' : ',';
  }
  const thousands = decimal === '.' ? ',' : decimal === ',' ? '.' : null;
  if (thousands) s = s.split(thousands).join('');
  else if (!decimal) s = s.replace(/[.,]/g, '');
  if (decimal === ',') s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** In this order: the dollars with a prefix before the bare one. */
const SYMBOLS: [RegExp, string][] = [
  [/€/, 'EUR'],
  [/£/, 'GBP'],
  [/NT\$/, 'TWD'],
  [/HK\$/, 'HKD'],
  [/US\$|\$/, 'USD'],
  [/CHF|Fr\./, 'CHF'],
  [/zł/i, 'PLN'],
  [/Kč/, 'CZK'],
  [/¥|￥|円/, 'JPY'],
  [/元/, 'CNY'],
];

/** An ISO 4217 code from a code (`eur`), or from the symbol in a text (`€`, `£`). */
export function currencyOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (/^[A-Za-z]{3}$/.test(t)) return t.toUpperCase();
  const code = /\b([A-Z]{3})\b/.exec(t)?.[1];
  if (code && /^(EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|JPY|CNY|TWD|HKD|MXN|BRL|CAD|AUD)$/.test(code)) return code;
  for (const [re, iso] of SYMBOLS) if (re.test(t)) return iso;
  return undefined;
}

/** schema.org's availability (`https://schema.org/InStock`, `InStock`) or a shop's own word, in five. */
export function availabilityOf(v: unknown): Avail {
  const raw = Array.isArray(v) ? v[0] : v;
  if (typeof raw !== 'string') return 'unknown';
  const s = raw.trim().toLowerCase().replace(/^https?:\/\/(www\.)?schema\.org\//, '').replace(/^schema:/, '').replace(/[\s_-]+/g, '');
  if (!s) return 'unknown';
  if (/^(instock|onlineonly|available|yes|true|1|instockonline)$/.test(s)) return 'in';
  if (/^(limitedavailability|instoreonly|lowstock|fewleft)$/.test(s)) return 'limited';
  if (/^(preorder|presale|backorder|madetoorder)$/.test(s)) return 'later';
  if (/^(outofstock|soldout|discontinued|oos|unavailable|no|false|0|notavailable)$/.test(s)) return 'out';
  return 'unknown';
}

const conditionOf = (v: unknown): 'used' | 'refurbished' | undefined => {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  if (/refurbished|reacondicionado|renewed/.test(s)) return 'refurbished';
  if (/used|damaged|segunda/.test(s)) return 'used';
  return undefined;
};

// ---------- JSON-LD ----------

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? clean(decodeEntities(v)) || undefined : typeof v === 'number' ? String(v) : undefined);

/** A JSON-LD script's text as data, forgiving what pages get wrong (comments, CDATA, raw line breaks, trailing commas). */
export function parseJsonLoose(text: string): unknown {
  let t = text.trim().replace(/^<!--/, '').replace(/-->$/, '').trim();
  t = t.replace(/^\/\*\s*<!\[CDATA\[\s*\*\//, '').replace(/\/\*\s*\]\]>\s*\*\/$/, '').replace(/^\/\/\s*<!\[CDATA\[/, '').replace(/\/\/\s*\]\]>$/, '').trim();
  try {
    return JSON.parse(t);
  } catch {
    try {
      return JSON.parse(t.replace(/[\u0000-\u001f]+/g, ' ').replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return undefined;
    }
  }
}

/** The page's JSON-LD blocks, parsed (the ones that parse). */
export function jsonLdOf(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const type = attrsOf(`<script${m[1]}>`).type ?? '';
    if (!/application\/ld\+json/i.test(type)) continue;
    const data = parseJsonLoose(m[2]!);
    if (data !== undefined) out.push(data);
  }
  return out;
}

const typesOf = (n: Node): string[] => list(n['@type']).filter((t): t is string => typeof t === 'string').map((t) => t.replace(/^.*[/:#]/, '').toLowerCase());
const PRODUCT_TYPES = new Set(['product', 'productgroup', 'individualproduct', 'productmodel', 'someproducts', 'vehicle', 'car', 'motorcycle']);
/** Keys under which a product is another one than the page's (accessories, "you may also like"). */
const ASIDE = /^(itemlistelement|isrelatedto|issimilarto|isaccessoryorsparepartfor|isconsumablefor|related|recommendations?|mentions|offers|hasvariant|itemoffered|review|reviews)$/i;

interface Candidate {
  node: Node;
  /** Order in the page: the first is usually the page's own product. */
  order: number;
  /** It sits in a list or among related products. */
  aside: boolean;
}

function collect(data: unknown, out: Candidate[], aside = false): void {
  for (const v of list(data)) {
    if (!isNode(v)) continue;
    const types = typesOf(v);
    const product = types.some((t) => PRODUCT_TYPES.has(t));
    if (product || (v.offers !== undefined && !types.includes('offer') && !types.includes('aggregateoffer'))) out.push({ node: v, order: out.length, aside });
    else if (types.includes('offer') && isNode(v.itemOffered)) out.push({ node: { ...(v.itemOffered as Node), offers: { ...v, itemOffered: undefined } }, order: out.length, aside });
    for (const [k, x] of Object.entries(v)) {
      if (k === 'offers' || k === 'hasVariant' || k === 'itemOffered') continue;
      if (x && typeof x === 'object') collect(x, out, aside || ASIDE.test(k));
    }
  }
}

interface RawOffer {
  price: number;
  currency?: string;
  availability: Avail;
  seller?: string;
  condition?: 'used' | 'refurbished';
  variant?: string;
  /** Addresses of the variant it belongs to (its url and @id). */
  urls: string[];
  from?: boolean;
}

/** Struck-through, list and suggested retail prices are what it was or would be, not what it costs. */
const NOT_THE_PRICE = /strikethrough|listprice|srp|msrp|rrp|invoice|minimumadvertised/i;

/** Not a price announced for later. (A price "valid through" a past day still counts: shops seldom update that date.) */
function validNow(spec: Node, now: number | undefined): boolean {
  const from = Date.parse(String(spec.validFrom ?? ''));
  return now === undefined || !Number.isFinite(from) || from <= now;
}

/** The price of a price specification, or of the best of several (the one valid now, not a struck-through one). */
function specPrice(v: unknown, now: number | undefined): { price: number; currency?: string } | undefined {
  const specs = list(v).filter(isNode).filter((s) => !NOT_THE_PRICE.test(String(s.priceType ?? '')));
  const valid = specs.filter((s) => validNow(s, now));
  for (const s of [...valid, ...specs]) {
    const price = parseAmount(s.price ?? s.minPrice);
    if (price !== undefined) return { price, ...(currencyOf(s.priceCurrency ?? s.price) ? { currency: currencyOf(s.priceCurrency ?? s.price)! } : {}) };
  }
  return undefined;
}

function sellerOf(v: unknown): string | undefined {
  const s = list(v)[0];
  return isNode(s) ? str(s.name) : str(s);
}

function variantNameOf(n: Node): string | undefined {
  const parts = [n.size, n.color, n.material, n.pattern].map((x) => (isNode(x) ? str(x.name) : str(x))).filter(Boolean);
  return parts.length ? parts.join(' · ') : str(n.name);
}

function offersOf(offers: unknown, now: number | undefined, variant?: { name?: string; urls: string[] }, depth = 0): RawOffer[] {
  if (depth > 3) return [];
  const out: RawOffer[] = [];
  for (const o of list(offers)) {
    if (!isNode(o)) continue;
    const types = typesOf(o);
    const availability = availabilityOf(o.availability);
    const currency = currencyOf(o.priceCurrency);
    const base = { availability, ...(sellerOf(o.seller) ? { seller: sellerOf(o.seller)! } : {}), ...(conditionOf(o.itemCondition) ? { condition: conditionOf(o.itemCondition)! } : {}), ...(variant?.name ? { variant: variant.name } : {}), urls: variant?.urls ?? [] };
    if (types.includes('aggregateoffer') || o.lowPrice !== undefined) {
      const inner = offersOf(o.offers, now, variant, depth + 1);
      if (inner.length) {
        out.push(...inner);
        continue;
      }
      const low = parseAmount(o.lowPrice) ?? parseAmount(o.price) ?? specPrice(o.priceSpecification, now)?.price;
      const high = parseAmount(o.highPrice);
      if (low !== undefined) out.push({ ...base, price: low, ...(currency ? { currency } : {}), ...(high !== undefined && high > low ? { from: true } : {}) });
      continue;
    }
    // An offer that starts later (a sale announced ahead) is not today's price.
    if (!validNow(o, now)) continue;
    const direct = parseAmount(o.price);
    const spec = specPrice(o.priceSpecification, now);
    const price = direct ?? spec?.price;
    if (price === undefined) continue;
    const cur = currency ?? spec?.currency ?? currencyOf(o.price);
    out.push({ ...base, price, ...(cur ? { currency: cur } : {}) });
  }
  return out;
}

/** Every offer of a product: its own and, for a group, those of its variants (with which variant). */
function allOffers(n: Node, now: number | undefined): RawOffer[] {
  const own = offersOf(n.offers, now);
  const variants = list(n.hasVariant).filter(isNode);
  const fromVariants = variants.flatMap((v) => offersOf(v.offers, now, { name: variantNameOf(v), urls: [str(v.url), str(v['@id'])].filter((u): u is string => !!u) }));
  return [...own, ...fromVariants];
}

const samePage = (a: string | undefined, b: string | undefined) => {
  if (!a || !b) return false;
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.hostname.replace(/^www\./, '') === y.hostname.replace(/^www\./, '') && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '');
  } catch {
    return false;
  }
};
const sameAddress = (a: string, b: string | undefined) => {
  if (!b) return false;
  try {
    const x = new URL(a);
    const y = new URL(b);
    return samePage(a, b) && x.search === y.search;
  } catch {
    return false;
  }
};

/** Of several offers, the one to watch, and what to say about it. */
export function pickOffer(offers: RawOffer[], o: ReadOptions): { offer: RawOffer; note?: OfferNote } | undefined {
  if (!offers.length) return undefined;
  let pool = offers;
  const narrow = (keep: (x: RawOffer) => boolean) => {
    const kept = pool.filter(keep);
    if (kept.length) pool = kept;
    return kept.length > 0;
  };
  // The variant asked for, by its name, or the one whose address was pasted.
  const want = (o.variant ?? '').trim().toLowerCase();
  let missing: string | undefined;
  if (want) {
    const words = (x: RawOffer) => (x.variant ?? '').toLowerCase().split(/\s*·\s*/);
    if (!narrow((x) => words(x).includes(want)) && !narrow((x) => (x.variant ?? '').toLowerCase().includes(want))) missing = (o.variant ?? '').trim();
  } else if (o.url) narrow((x) => x.urls.some((u) => sameAddress(o.url!, u) && /[?]/.test(u)));
  if (o.currency) narrow((x) => !x.currency || x.currency === o.currency);
  else {
    // The currency most offers are in.
    const counts = new Map<string, number>();
    for (const x of pool) if (x.currency) counts.set(x.currency, (counts.get(x.currency) ?? 0) + 1);
    const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (main) narrow((x) => !x.currency || x.currency === main);
  }
  narrow((x) => !x.condition);
  narrow((x) => x.availability !== 'out');
  const offer = pool.reduce((a, b) => (b.price < a.price ? b : a));
  const sellers = new Set(offers.map((x) => x.seller).filter(Boolean));
  const variants = new Set(offers.map((x) => x.variant).filter(Boolean));
  const count = Math.max(offers.length, 1);
  const note: OfferNote = { count };
  if (offer.seller && sellers.size > 1) note.seller = offer.seller;
  if (offer.condition) note.condition = offer.condition;
  if (offer.variant && variants.size > 1) note.variant = offer.variant;
  if (offer.from) note.from = true;
  if (missing) note.missing = missing;
  const said = note.count > 1 || note.seller || note.condition || note.variant || note.from || note.missing;
  return { offer, ...(said ? { note } : {}) };
}

function imageOf(v: unknown, base: string | undefined): string | undefined {
  for (const x of list(v)) {
    const u = isNode(x) ? str(x.url) ?? str(x.contentUrl) : str(x);
    if (!u) continue;
    try {
      const abs = new URL(u, base);
      if (abs.protocol === 'https:' || abs.protocol === 'http:') return abs.toString();
    } catch {
      /* not an address */
    }
  }
  return undefined;
}

function fromJsonLd(html: string, o: ReadOptions): Reading | undefined {
  const candidates: Candidate[] = [];
  for (const block of jsonLdOf(html)) collect(block, candidates);
  if (!candidates.length) return undefined;
  const canonical = canonicalOf(html);
  const scored = candidates
    .map((c) => {
      const offers = allOffers(c.node, o.now);
      const here = [str(c.node.url), str(c.node['@id'])].some((u) => samePage(u, o.url) || samePage(u, canonical));
      const product = typesOf(c.node).some((t) => PRODUCT_TYPES.has(t));
      return { c, offers, score: (here ? 4 : 0) + (product ? 2 : 0) + (offers.length ? 1 : 0) - (c.aside ? 5 : 0) };
    })
    .filter((x) => x.offers.length)
    .sort((a, b) => b.score - a.score || a.c.order - b.c.order);
  const best = scored[0];
  if (!best) return undefined;
  const picked = pickOffer(best.offers, o);
  if (!picked) return undefined;
  const n = best.c.node;
  const name = str(n.name);
  const image = imageOf(n.image, o.url) ?? imageOf(list(n.hasVariant).filter(isNode)[0]?.image, o.url);
  const currency = picked.offer.currency ?? o.currency;
  return {
    price: picked.offer.price,
    ...(currency ? { currency } : {}),
    availability: picked.offer.availability,
    ...(name ? { name } : {}),
    ...(image ? { image } : {}),
    ...(picked.note ? { offer: picked.note } : {}),
    via: 'json-ld',
  };
}

// ---------- Microdata ----------

function fromMicrodata(html: string, o: ReadOptions): Reading | undefined {
  if (!/itemtype\s*=\s*["']?https?:\/\/(www\.)?schema\.org\/(Product|Offer|AggregateOffer|IndividualProduct|ProductModel)\b/i.test(html)) return undefined;
  const props = new Map<string, string>();
  for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b[^>]*\bitemprop\s*=[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    const value =
      a.content ??
      (/^(link|a)$/i.test(m[1]!) ? a.href : undefined) ??
      (/^meta$/i.test(m[1]!) ? undefined : clean(decodeEntities(/^[^<]*/.exec(html.slice(m.index + m[0].length, m.index + m[0].length + 200))![0])));
    for (const prop of (a.itemprop ?? '').split(/\s+/)) {
      const key = prop.toLowerCase();
      if (key && value && !props.has(key)) props.set(key, value);
    }
  }
  const price = parseAmount(props.get('price')) ?? parseAmount(props.get('lowprice'));
  if (price === undefined) return undefined;
  const currency = currencyOf(props.get('pricecurrency')) ?? currencyOf(props.get('price')) ?? o.currency;
  const name = props.get('name');
  return {
    price,
    ...(currency ? { currency } : {}),
    availability: availabilityOf(props.get('availability')),
    ...(name ? { name } : {}),
    ...(props.get('image') ? { image: imageOf(props.get('image'), o.url)! } : {}),
    ...(props.has('lowprice') && !props.has('price') ? { offer: { count: 1, from: true } } : {}),
    via: 'microdata',
  };
}

// ---------- Meta tags ----------

function fromMeta(html: string, o: ReadOptions): Reading | undefined {
  const meta = new Map<string, string>();
  for (const m of metaTags(html)) if (!meta.has(m.key)) meta.set(m.key, m.content);
  const regular = parseAmount(meta.get('product:price:amount')) ?? parseAmount(meta.get('og:price:amount'));
  const sale = parseAmount(meta.get('product:sale_price:amount'));
  const price = sale !== undefined && (regular === undefined || sale < regular) ? sale : regular;
  if (price === undefined) return undefined;
  const currency = currencyOf(sale === price ? meta.get('product:sale_price:currency') ?? meta.get('product:price:currency') : meta.get('product:price:currency')) ?? currencyOf(meta.get('og:price:currency')) ?? o.currency;
  return {
    price,
    ...(currency ? { currency } : {}),
    availability: availabilityOf(meta.get('product:availability') ?? meta.get('og:availability')),
    via: 'meta',
  };
}

// ---------- The page ----------

/** The page's title without the shop's name after it (`Taladro … | Leroy Merlin` → `Taladro …`). */
export function titleWithoutShop(title: string, url: string | undefined, siteName?: string): string {
  let host = '';
  try {
    host = new URL(url ?? '').hostname.replace(/^www\./, '').split('.')[0] ?? '';
  } catch {
    /* no address */
  }
  const squash = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  const brands = [squash(host), siteName ? squash(siteName) : ''].filter((b) => b.length >= 3);
  let t = title;
  for (let i = 0; i < 3; i++) {
    const m = /^(.*\S)\s+[|\-–—:·]\s+([^|\-–—:·]+)$/.exec(t);
    if (!m || !brands.some((b) => squash(m[2]!).includes(b) || b.includes(squash(m[2]!)))) break;
    t = m[1]!;
  }
  return t;
}

/** What the page publishes about its price, or nothing when it publishes none a program can read. */
export function readPrice(html: string, o: ReadOptions = {}): Reading | null {
  const found = fromJsonLd(html, o) ?? fromMicrodata(html, o) ?? fromMeta(html, o);
  if (!found) return null;
  const meta = new Map<string, string>();
  for (const m of metaTags(html)) if (!meta.has(m.key)) meta.set(m.key, m.content);
  if (!found.name) {
    const title = meta.get('og:title') ?? titleOf(html);
    if (title) found.name = titleWithoutShop(clean(title), o.url, meta.get('og:site_name'));
  }
  if (!found.image) {
    const image = imageOf(meta.get('og:image'), o.url);
    if (image) found.image = image;
  }
  if (found.name) found.name = found.name.slice(0, 200);
  return found;
}

// ---------- Pages that are not the product ----------

/**
 * Pages a shop's protection answers instead of the product: Cloudflare's "Just a moment", Akamai's "Access
 * Denied", DataDome, PerimeterX, Imperva, AWS WAF, Kasada, Amazon's robot check. Only looked at when there
 * is no price: a product page may load a captcha script for its login form. The strong signs count in any
 * page; the weak ones (a protection's script, which normal pages of the same shop load too) only in a page
 * as small as those walls are.
 */
const STRONG = [
  /<title>\s*(just a moment|attention required|access denied|robot check|are you a robot|security check|verify you are human|pardon our interruption|one more step|un momento)/i,
  /cf_chl_opt|cf-browser-verification|cf-chl-bypass/i,
  /Incapsula incident|_Incapsula_Resource\?SWJIYLWA/i,
  /errors\.edgesuite\.net|sec-if-cpt-container|\/_sec\/cp_challenge/i,
  /api-services-support@amazon\.com|\/errors\/validateCaptcha|opfcaptcha/i,
];
const WEAK = [/challenge-platform|cf-chl-/i, /captcha-delivery\.com|datadome/i, /px-captcha|_pxAppId|perimeterx/i, /awswaf|AwsWafIntegration/i, /KPSDK/];
/** Walls are small: a product page is hundreds of kilobytes. */
const WALL_SIZE = 150_000;

/** Whether an answer is a shop's wall against programs rather than its page. */
export function isBlockedAnswer(status: number, headers: Record<string, string>, body: string): boolean {
  if (status === 401 || status === 403 || status === 451) return true;
  if ((headers['cf-mitigated'] ?? '').includes('challenge') || headers['x-datadome'] !== undefined) return true;
  const head = body.slice(0, 300_000);
  return STRONG.some((re) => re.test(head)) || (body.length < WALL_SIZE && WEAK.some((re) => re.test(body)));
}
