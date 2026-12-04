/**
 * The addresses the user pastes: checked before anything is asked (http or
 * https only, no user and password in them, not too long), tidied into one
 * key per product (the tracking parameters shops and newsletters add are
 * dropped, so the same product pasted twice is one), and shown by their
 * shop's name.
 */

/** The longest address taken: a product page needs far less. */
export const MAX_URL = 2048;

/** Parameters that only say where a click came from: they don't change the page. */
const TRACKING = /^(utm_[a-z]+|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|mc_cid|mc_eid|_ga|_gl|srsltid|igshid|ref_?|tag|ascsubtag|linkcode|psc|th|smid|spm|scm|cmpid|campaign|affiliate_id|aff_id|awc|zanpid|ranmid|ranEAID|ranSiteID|siteID|cjevent|cjdata)$/i;

export type UrlProblem = 'bad-url';

/** The address as a URL, or why it can't be one: only http and https, with a host, without credentials. */
export function parseProductUrl(raw: string): URL | null {
  const text = (raw ?? '').trim();
  if (!text || text.length > MAX_URL) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || url.username || url.password) return null;
  return url;
}

/** One key per product: lower-case host, no fragment, no tracking parameters, the rest in its order. */
export function productKey(raw: string): string | null {
  const url = parseProductUrl(raw);
  if (!url) return null;
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  url.hostname = url.hostname.toLowerCase();
  return url.toString();
}

/** The shop's name as people write it: `pccomponentes.com`, `ikea.com` (no `www.`). */
export function shopOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^(www\d?|m|shop|tienda)\./, '');
  } catch {
    return '';
  }
}

/** A name for a product the page didn't name: the last readable piece of its path. */
export function nameFromUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    const words = parts
      .reverse()
      .map((p) => p.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').trim())
      .find((p) => /[a-zà-ÿ]{3}/i.test(p) && !/^(p|dp|product|products|productos|es|en|item|gp)$/i.test(p));
    if (!words) return shopOf(raw);
    const clean = words.replace(/\s+[a-z]?\d{5,}[a-z0-9]*$/i, '').replace(/\s+/g, ' ').trim();
    return (clean || words).charAt(0).toUpperCase() + (clean || words).slice(1);
  } catch {
    return raw;
  }
}
