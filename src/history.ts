/**
 * Each product's price history, in one small file of the plugin's `dataDir`
 * (it must survive a reboot: it is the history). Bounded:
 *
 * - a point per check, but a run of checks at the same price and stock keeps
 *   only its first and last point (a price that doesn't move costs two);
 * - after 90 days, one point a day (that day's lowest);
 * - after 400 days, nothing; and never more than 1200 points a product.
 *
 * Besides its points, each product remembers when it was last asked for, its
 * last problem and when to ask again: a shop that blocks or asks to wait is
 * left alone for longer and longer, and every product of a shop that asked
 * to wait waits with it.
 *
 * The source and the background job both read and write it, in the same
 * process (Kiosko's, or the plugin's own when isolated), one at a time.
 */
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Avail, Item, OfferNote, Point, Problem, ProblemCode, Reading, WatchItem } from './types.ts';
import { nameFromUrl, shopOf } from './url.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** Every check is kept this long; after it, a point a day. */
export const DETAIL_MS = 90 * DAY;
export const KEEP_MS = 400 * DAY;
export const MAX_POINTS = 1200;
/** The chart's span, and the most points it gets. */
export const SERIES_MS = 90 * DAY;
export const SERIES_POINTS = 160;

export interface Stored {
  t: number;
  p: number;
  /** Omitted when the page didn't say. */
  a?: Exclude<Avail, 'unknown'>;
}

export interface Track {
  url: string;
  name?: string;
  image?: string;
  currency?: string;
  avail?: Avail;
  offer?: OfferNote;
  via?: Reading['via'];
  points: Stored[];
  firstAt?: number;
  checkedAt?: number;
  okAt?: number;
  /** Failed checks in a row. */
  fails: number;
  /** Not asked for before this (a problem's back-off). */
  nextAt?: number;
  problem?: Problem;
}

export interface HostRest {
  until: number;
  code: ProblemCode;
  status?: number;
}

export interface Ledger {
  version: 1;
  tracks: Record<string, Track>;
  /** Shops left alone until a time, because one of their pages blocked or asked to wait. */
  hosts: Record<string, HostRest>;
}

export const emptyLedger = (): Ledger => ({ version: 1, tracks: {}, hosts: {} });

// ---------- Points ----------

const same = (a: Stored | undefined, b: Stored) => !!a && a.p === b.p && a.a === b.a;

/** A run of equal points keeps its first and last. */
function squeeze(points: Stored[]): Stored[] {
  const out: Stored[] = [];
  for (const p of points) {
    if (out.length >= 2 && same(out[out.length - 1], p) && same(out[out.length - 2], p)) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/** Old points thinned to a day each (its lowest), the oldest dropped, and never more than MAX_POINTS. */
export function compact(points: Stored[], now: number): Stored[] {
  const keepFrom = now - KEEP_MS;
  const detailFrom = now - DETAIL_MS;
  const old: Stored[] = [];
  const recent: Stored[] = [];
  for (const p of points) {
    if (p.t < keepFrom) continue;
    (p.t < detailFrom ? old : recent).push(p);
  }
  const days = new Map<number, Stored>();
  for (const p of old) {
    const day = Math.floor(p.t / DAY);
    const had = days.get(day);
    if (!had || p.p < had.p) days.set(day, { ...p, ...(had && (had.a === 'in' || p.a === 'in') ? { a: 'in' as const } : {}) });
  }
  const out = squeeze([...[...days.values()].sort((a, b) => a.t - b.t), ...recent]);
  return out.length > MAX_POINTS ? out.slice(out.length - MAX_POINTS) : out;
}

// ---------- Results into the history ----------

const storedAvail = (a: Avail): Stored['a'] => (a === 'unknown' ? undefined : a);

/** A good read into a product's history (a new object). */
export function recordReading(prev: Track | undefined, url: string, r: Reading, now: number): Track {
  const point: Stored = { t: now, p: r.price, ...(storedAvail(r.availability) ? { a: storedAvail(r.availability)! } : {}) };
  const track: Track = {
    url,
    ...(r.name ? { name: r.name } : prev?.name ? { name: prev.name } : {}),
    ...(r.image ? { image: r.image } : prev?.image ? { image: prev.image } : {}),
    ...(r.currency ? { currency: r.currency } : prev?.currency ? { currency: prev.currency } : {}),
    avail: r.availability,
    ...(r.offer ? { offer: r.offer } : {}),
    via: r.via,
    points: compact([...(prev?.points ?? []), point], now),
    firstAt: prev?.firstAt ?? now,
    checkedAt: now,
    okAt: now,
    fails: 0,
  };
  return track;
}

/**
 * How long to leave a product alone after a problem, by what it was and how many in a row: a shop that
 * blocks programs is asked again after half a day, then a day, then every three; one that asked to wait,
 * when it said (never sooner than an hour); a page with no price, at the usual pace and then slower; a
 * network hiccup, within the hour, then slower; an address that can't be read, in a week (a new address is
 * a new product anyway).
 */
export function backoffMs(code: ProblemCode, fails: number, everyMs: number, retryInMs?: number): number {
  const grow = (base: number, cap: number) => Math.min(cap, base * 2 ** Math.max(0, fails - 1));
  switch (code) {
    case 'blocked':
      return Math.max(everyMs, grow(12 * HOUR, 72 * HOUR));
    case 'rate-limited':
      return Math.min(48 * HOUR, Math.max(HOUR, retryInMs ?? grow(everyMs, 24 * HOUR)));
    case 'private':
    case 'bad-url':
      return 7 * DAY;
    case 'gone':
      return Math.max(everyMs, grow(24 * HOUR, 72 * HOUR));
    case 'no-price':
    case 'not-html':
    case 'too-big':
    case 'redirects':
      return Math.max(everyMs, grow(everyMs, 48 * HOUR));
    default:
      return Math.min(Math.max(everyMs, 24 * HOUR), grow(HOUR, 24 * HOUR));
  }
}

/** A failed check into a product's history: its points stay, its problem and back-off change. */
export function recordProblem(prev: Track | undefined, url: string, problem: Omit<Problem, 'at'>, now: number, everyMs: number, retryInMs?: number): Track {
  const fails = (prev?.fails ?? 0) + 1;
  return {
    ...(prev ?? { url, points: [] }),
    url,
    fails,
    checkedAt: now,
    nextAt: now + backoffMs(problem.code, fails, everyMs, retryInMs),
    problem: { ...problem, at: now },
  };
}

/** Whether a product is to be asked for now: never asked, its back-off is over, or its period has passed (with a little slack). */
export function isDue(track: Track | undefined, now: number, everyMs: number): boolean {
  if (!track?.checkedAt) return true;
  if (track.nextAt !== undefined) return now >= track.nextAt;
  return now - track.checkedAt >= everyMs - Math.min(10 * 60_000, everyMs * 0.05);
}

/** Until when a shop is left alone, if it is. */
export function hostResting(ledger: Ledger, host: string, now: number): HostRest | undefined {
  const r = ledger.hosts[host];
  return r && r.until > now ? r : undefined;
}

// ---------- What the widgets get ----------

/** The price at time `t`: the last point at or before it. */
function priceAt(points: Stored[], t: number): Stored | undefined {
  let found: Stored | undefined;
  for (const p of points) {
    if (p.t > t) break;
    found = p;
  }
  return found;
}

/** The lowest price since `from` (the one that held at `from` included). */
function lowSince(points: Stored[], from: number): number | undefined {
  let low = priceAt(points, from)?.p;
  for (const p of points) if (p.t >= from && (low === undefined || p.p < low)) low = p.p;
  return low;
}

/** The chart's points: the span's prices, a point per change, thinned to `max` keeping each stretch's lowest. */
export function seriesOf(points: Stored[], now: number, spanMs = SERIES_MS, max = SERIES_POINTS): Point[] {
  const from = now - spanMs;
  const start = priceAt(points, from);
  const inside = points.filter((p) => p.t >= from);
  const all: Point[] = [...(start && (!inside[0] || inside[0].t > from) ? [{ t: from, p: start.p }] : []), ...inside.map((p) => ({ t: p.t, p: p.p }))];
  if (all.length <= max) return all;
  const t0 = all[0]!.t;
  const t1 = all[all.length - 1]!.t;
  const width = (t1 - t0) / (max - 1) || 1;
  const buckets = new Map<number, Point>();
  for (const p of all) {
    const b = Math.floor((p.t - t0) / width);
    const had = buckets.get(b);
    if (!had || p.p < had.p) buckets.set(b, p);
  }
  const out = [...buckets.values()].sort((a, b) => a.t - b.t);
  // The latest price is always the last point.
  const last = all[all.length - 1]!;
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

/** One product as the widgets get it. */
export function itemOf(w: WatchItem, track: Track | undefined, ledger: Ledger, now: number): Item {
  const shop = shopOf(w.url);
  const points = track?.points ?? [];
  const last = points[points.length - 1];
  const item: Item = {
    key: w.key,
    url: w.url,
    shop,
    name: w.name || track?.name || nameFromUrl(w.url),
    availability: track?.avail ?? last?.a ?? 'unknown',
    reached: false,
    series: seriesOf(points, now),
  };
  const currency = track?.currency ?? (w.currency || undefined);
  if (currency) item.currency = currency;
  if (last) {
    item.price = last.p;
    // The change: the run the current price is in, and the price before it.
    let i = points.length - 1;
    while (i > 0 && points[i - 1]!.p === last.p) i--;
    if (i > 0) {
      item.prev = points[i - 1]!.p;
      item.changedAt = points[i]!.t;
      item.changePct = ((last.p - item.prev) / item.prev) * 100;
    }
    item.low30 = lowSince(points, now - 30 * DAY);
    item.low90 = lowSince(points, now - 90 * DAY);
  }
  // A target says nothing of a price in another currency, nor of another size than the one asked for.
  const comparable = (!w.currency || !track?.currency || w.currency === track.currency) && !track?.offer?.missing;
  if (w.target > 0) {
    item.target = w.target;
    if (last && comparable && last.p <= w.target) {
      item.reached = true;
      let j = points.length - 1;
      while (j > 0 && points[j - 1]!.p <= w.target) j--;
      item.reachedAt = points[j]!.t;
    }
  }
  // Back in stock: the latest move from "out" to something that can be bought, within the week.
  if (item.availability === 'in' || item.availability === 'limited') {
    for (let k = points.length - 1; k > 0; k--) {
      if (points[k - 1]!.a === 'out' && points[k]!.a !== 'out' && points[k]!.a !== undefined) {
        if (points[k]!.t >= now - 7 * DAY) item.restockedAt = points[k]!.t;
        break;
      }
    }
  }
  if (track?.offer) item.offer = track.offer;
  if (track?.checkedAt) item.checkedAt = track.checkedAt;
  if (track?.okAt) item.okAt = track.okAt;
  if (track?.firstAt) item.firstAt = track.firstAt;
  if (track?.nextAt) item.nextAt = track.nextAt;
  if (track?.problem && track.fails > 0) item.problem = track.problem;
  else if (!track?.checkedAt) {
    // Never asked: its shop may be resting because of another of its pages.
    const rest = hostResting(ledger, new URL(w.url).hostname, now);
    if (rest) {
      item.problem = { code: rest.code, ...(rest.status ? { status: rest.status } : {}), at: now };
      item.nextAt = rest.until;
    }
  }
  return item;
}

// ---------- On disk ----------

export const HISTORY_FILE = 'history.json';
export const WATCH_FILE = 'watch.json';

/** The history as saved; empty when there is none or it can't be read. */
export async function loadLedger(dir: string): Promise<Ledger> {
  try {
    const raw = JSON.parse(await readFile(join(dir, HISTORY_FILE), 'utf8')) as Partial<Ledger>;
    if (raw?.version !== 1 || !raw.tracks || typeof raw.tracks !== 'object') return emptyLedger();
    return { version: 1, tracks: raw.tracks, hosts: raw.hosts && typeof raw.hosts === 'object' ? raw.hosts : {} };
  } catch {
    return emptyLedger();
  }
}

/** Saved whole and at once: written beside, then renamed over the old one. */
export async function saveLedger(dir: string, ledger: Ledger): Promise<void> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, HISTORY_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(ledger));
  await rename(tmp, file);
}

/** The list the source last saw, for the job (which gets no options of its own). */
export interface WatchFile {
  version: 1;
  everyMs: number;
  items: WatchItem[];
}

export async function loadWatch(dir: string): Promise<WatchFile | undefined> {
  try {
    const raw = JSON.parse(await readFile(join(dir, WATCH_FILE), 'utf8')) as Partial<WatchFile>;
    return raw?.version === 1 && Array.isArray(raw.items) && typeof raw.everyMs === 'number' ? (raw as WatchFile) : undefined;
  } catch {
    return undefined;
  }
}

/** Written only when it changed. */
export async function saveWatch(dir: string, watch: WatchFile): Promise<void> {
  const text = JSON.stringify(watch);
  const file = join(dir, WATCH_FILE);
  try {
    if ((await readFile(file, 'utf8')) === text) return;
  } catch {
    /* not there yet */
  }
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, file);
}

/** When the history file last changed (0 when there is none). */
export async function ledgerStamp(dir: string): Promise<number> {
  try {
    return (await stat(join(dir, HISTORY_FILE))).mtimeMs;
  } catch {
    return 0;
  }
}
