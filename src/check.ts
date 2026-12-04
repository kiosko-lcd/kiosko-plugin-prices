/**
 * Asking the shops: the products that are due (never asked, their period
 * over, their back-off over), one page each, politely:
 *
 * - one request at a time to each shop, a few seconds apart, and at most
 *   three shops at once;
 * - a shop that blocks or asks to wait is left alone (history.ts says how
 *   long), and so are its other products while it rests;
 * - nothing is asked again before its time, however often the source is
 *   read or the job runs: both come here, one at a time, and the history
 *   file says what was asked when.
 */
import type { Logger } from '@kiosko/sdk';
import { DAY, emptyLedger, hostResting, isDue, ledgerStamp, loadLedger, recordProblem, recordReading, saveLedger, type Ledger } from './history.ts';
import { FetchProblem, fetchPage as realFetch, type FetchOptions, type Page } from './net.ts';
import { isBlockedAnswer, readPrice } from './parse.ts';
import type { Problem, ProblemCode, Reading, WatchItem } from './types.ts';

/** Between two requests to the same shop. */
export const GAP_MS = 3_000;
/** Shops asked at once. */
export const SHOPS_AT_ONCE = 3;
/** A product off the list is forgotten this long after its last check. */
export const FORGET_MS = 60 * DAY;

export interface CheckEnv {
  dataDir: string;
  locale: string;
  signal?: AbortSignal;
  /** Stop starting new requests this long after starting (what is left waits for the next run). */
  budgetMs: number;
  now?: () => number;
  fetchPage?: (url: string, o: FetchOptions) => Promise<Page>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  gapMs?: number;
  log?: Logger;
}

export interface CheckSummary {
  asked: number;
  read: number;
  problems: Partial<Record<ProblemCode, number>>;
  /** Due but left for the next run (out of time, or the shop resting). */
  left: number;
}

export type Verdict = { reading: Reading } | { problem: Omit<Problem, 'at'>; retryInMs?: number };

/** `Retry-After` in milliseconds from now: seconds, or a date. */
export function retryInMs(headers: Record<string, string>, now: number): number | undefined {
  const v = headers['retry-after'];
  if (!v) return undefined;
  const s = Number(v);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** What an answer means for the product: its price, or why there is none. */
export function verdictOf(page: Page, w: Pick<WatchItem, 'currency' | 'variant'>, now: number): Verdict {
  if (page.status < 400) {
    const reading = readPrice(page.body, { url: page.url, ...(w.currency ? { currency: w.currency } : {}), variant: w.variant, now });
    if (reading) return { reading };
  }
  const status = page.status;
  const retry = retryInMs(page.headers, now);
  if (status === 429) return { problem: { code: 'rate-limited', status }, ...(retry !== undefined ? { retryInMs: retry } : {}) };
  if (isBlockedAnswer(status, page.headers, page.body)) return { problem: { code: 'blocked', status } };
  if (status === 503 && retry !== undefined) return { problem: { code: 'rate-limited', status }, retryInMs: retry };
  if (status === 404 || status === 410) return { problem: { code: 'gone', status } };
  if (status >= 500) return { problem: { code: 'unavailable', status } };
  if (status >= 400) return { problem: { code: 'http', status } };
  return { problem: { code: 'no-price', status } };
}

// ---------- One at a time, with the history in memory ----------

let chain: Promise<unknown> = Promise.resolve();
/** Runs `fn` after whatever check is running (the source's and the job's never overlap). */
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

const memory = new Map<string, { ledger: Ledger; stamp: number }>();

/** The history of a `dataDir`, from memory unless the file changed. */
export async function ledgerOf(dir: string): Promise<Ledger> {
  const stamp = await ledgerStamp(dir);
  const had = memory.get(dir);
  if (had && had.stamp === stamp) return had.ledger;
  const ledger = stamp ? await loadLedger(dir) : emptyLedger();
  memory.set(dir, { ledger, stamp });
  return ledger;
}

async function keep(dir: string, ledger: Ledger): Promise<void> {
  await saveLedger(dir, ledger);
  memory.set(dir, { ledger, stamp: await ledgerStamp(dir) });
}

/** Tests: every `dataDir` read again from disk. */
export function forgetMemory(): void {
  memory.clear();
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });

const hostOf = (url: string) => new URL(url).hostname;

/** Asks for every product of `watch` that is due, and keeps what it learns. */
export function checkDue(watch: WatchItem[], everyMs: number, env: CheckEnv): Promise<CheckSummary> {
  return exclusive(async () => {
    const now = env.now ?? Date.now;
    const fetchPage = env.fetchPage ?? realFetch;
    const sleep = env.sleep ?? defaultSleep;
    const gap = env.gapMs ?? GAP_MS;
    const started = now();
    const deadline = started + env.budgetMs;
    const ledger = await ledgerOf(env.dataDir);
    const summary: CheckSummary = { asked: 0, read: 0, problems: {}, left: 0 };
    let changed = false;
    // Products taken off the list are forgotten two months after their last check (put back sooner, their history is still there).
    const listed = new Set(watch.map((w) => w.key));
    for (const [key, t] of Object.entries(ledger.tracks)) {
      if (!listed.has(key) && (t.checkedAt ?? 0) < started - FORGET_MS) {
        delete ledger.tracks[key];
        changed = true;
      }
    }
    const due = watch.filter((w) => isDue(ledger.tracks[w.key], started, everyMs));
    if (!due.length) {
      if (changed) await keep(env.dataDir, ledger);
      return summary;
    }
    const byHost = new Map<string, WatchItem[]>();
    for (const w of due) byHost.set(hostOf(w.url), [...(byHost.get(hostOf(w.url)) ?? []), w]);

    const one = async (w: WatchItem) => {
      const at = now();
      let verdict: Verdict;
      try {
        const page = await fetchPage(w.url, { ...(env.signal ? { signal: env.signal } : {}), locale: env.locale });
        verdict = verdictOf(page, w, at);
      } catch (err) {
        if (env.signal?.aborted) throw err;
        const code: ProblemCode = err instanceof FetchProblem ? err.code : 'unreachable';
        verdict = { problem: { code } };
      }
      summary.asked++;
      changed = true;
      const prev = ledger.tracks[w.key];
      if ('reading' in verdict) {
        ledger.tracks[w.key] = recordReading(prev, w.url, verdict.reading, at);
        summary.read++;
        return;
      }
      const track = recordProblem(prev, w.url, verdict.problem, at, everyMs, verdict.retryInMs);
      ledger.tracks[w.key] = track;
      summary.problems[verdict.problem.code] = (summary.problems[verdict.problem.code] ?? 0) + 1;
      env.log?.(`${hostOf(w.url)}: ${verdict.problem.code}${verdict.problem.status ? ` (HTTP ${verdict.problem.status})` : ''}`);
      // The whole shop rests when it blocks or asks to wait.
      if ((verdict.problem.code === 'blocked' || verdict.problem.code === 'rate-limited') && track.nextAt)
        ledger.hosts[hostOf(w.url)] = { until: track.nextAt, code: verdict.problem.code, ...(verdict.problem.status ? { status: verdict.problem.status } : {}) };
    };

    const shop = async (host: string, items: WatchItem[]) => {
      for (let i = 0; i < items.length; i++) {
        if (env.signal?.aborted || now() >= deadline || hostResting(ledger, host, now())) {
          summary.left += items.length - i;
          return;
        }
        if (i > 0) await sleep(gap, env.signal);
        if (env.signal?.aborted || now() >= deadline) {
          summary.left += items.length - i;
          return;
        }
        await one(items[i]!);
      }
    };

    const queue = [...byHost.entries()];
    try {
      await Promise.all(
        Array.from({ length: Math.min(SHOPS_AT_ONCE, queue.length) }, async () => {
          for (let next = queue.shift(); next; next = queue.shift()) await shop(next[0], next[1]);
        }),
      );
    } finally {
      // Old shops' rests let go.
      for (const [host, rest] of Object.entries(ledger.hosts)) if (rest.until <= now()) delete ledger.hosts[host];
      if (changed) await keep(env.dataDir, ledger);
    }
    return summary;
  });
}
