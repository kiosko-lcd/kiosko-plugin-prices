/** What the prices source hands the widgets, and what the reader makes of a page. */

/** Whether it can be bought: in stock, few left (or only in shops), later (pre-order, back order), not now, or the page doesn't say. */
export type Avail = 'in' | 'limited' | 'later' | 'out' | 'unknown';

/** Which offer a price is, when the page had more than one. */
export interface OfferNote {
  /** How many offers (or sizes, colours) the page had for the product. */
  count: number;
  /** Who sells this one, when the page says and it is not the only seller. */
  seller?: string;
  /** Second-hand or refurbished: only when no new one was offered. */
  condition?: 'used' | 'refurbished';
  /** The size or variant it is (the cheapest, or the one asked for). */
  variant?: string;
  /** A "from" price: the lowest of a range the page gives. */
  from?: boolean;
  /** The size or variant asked for, when the page doesn't have it (the price is then the cheapest). */
  missing?: string;
}

/** What one product page says about its price. */
export interface Reading {
  price: number;
  /** ISO 4217 code, when the page says (or its symbol does). */
  currency?: string;
  availability: Avail;
  name?: string;
  image?: string;
  offer?: OfferNote;
  /** Where on the page it was found. */
  via: 'json-ld' | 'microdata' | 'meta';
}

/**
 * Why a product has no fresh price: the shop blocks programs, its page has no
 * price a program can read, the page is gone, it asked to wait, it didn't
 * answer, or the address can't be read (not http, on the local network…).
 */
export type ProblemCode = 'blocked' | 'no-price' | 'gone' | 'rate-limited' | 'unavailable' | 'unreachable' | 'timeout' | 'too-big' | 'not-html' | 'private' | 'bad-url' | 'redirects' | 'http';

export interface Problem {
  code: ProblemCode;
  /** The HTTP status, when there was an answer. */
  status?: number;
  /** When it was seen (epoch ms). */
  at: number;
}

/** One line of the user's list, as the source's options have it (checked). */
export interface WatchItem {
  /** The product's key: its address, tidied (url.ts). */
  key: string;
  url: string;
  /** The user's name for it; empty: the page's. */
  name: string;
  /** Tell me at or under this price; 0: no target. */
  target: number;
  /** The currency the user expects (ISO code), or '' for the page's. */
  currency: string;
  /** For pages with sizes or variants at different prices: the one wanted ('' for the cheapest). */
  variant: string;
}

export interface Point {
  /** Epoch ms. */
  t: number;
  /** The price then. */
  p: number;
}

/** One product, as the widgets get it: plain data, ready to paint. */
export interface Item {
  key: string;
  url: string;
  /** The shop, as people write it: `ikea.com`. */
  shop: string;
  name: string;
  currency?: string;
  /** The latest price read; none before the first good read. */
  price?: number;
  availability: Avail;
  /** The price before the last change, and when it changed to the current one. */
  prev?: number;
  changedAt?: number;
  /** The last change in percent (−7.5 = 7.5 % cheaper). */
  changePct?: number;
  /** The lowest price seen in the last 30 and 90 days (the current one included). */
  low30?: number;
  low90?: number;
  /** The user's target, if any, and whether the price is at or under it, and since when. */
  target?: number;
  reached: boolean;
  reachedAt?: number;
  /** When it came back in stock, if that was in the last week. */
  restockedAt?: number;
  offer?: OfferNote;
  /** The last 90 days of prices, a point per change at most (and thinned), for the chart. */
  series: Point[];
  /** When it was last asked for, last read well, and first read well. */
  checkedAt?: number;
  okAt?: number;
  firstAt?: number;
  /** Why the last check failed, if it did. */
  problem?: Problem;
  /** When it is asked for next. */
  nextAt?: number;
}

export interface PricesData {
  items: Item[];
  /** How often each product is checked (the source's option). */
  everyMs: number;
  at: number;
  /** Sample figures (the gallery, the demo): said on screen. */
  sample?: boolean;
}
