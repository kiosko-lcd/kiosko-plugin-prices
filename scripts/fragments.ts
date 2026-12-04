/**
 * The parts of a product page the price reader looks at, in their order and
 * nothing else: the title, the canonical link, JSON-LD scripts (customer
 * reviews taken out: they carry people's names), meta tags about the page and
 * its product, and microdata tags with the text right after them. What the
 * tests keep of a real shop's page (src/fixtures).
 */
const META_KEYS = /^(og:|product:|twitter:(title|image)|price|itemprop|description$|title$)/i;

function withoutReviews(json: string): string {
  try {
    const strip = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(strip);
      if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) if (!/^reviews?$/i.test(k)) out[k] = strip(x);
        return out;
      }
      return v;
    };
    return JSON.stringify(strip(JSON.parse(json)), null, 1);
  } catch {
    return json.trim();
  }
}

export function fragmentsOf(html: string): string {
  const found: { at: number; text: string }[] = [];
  const add = (at: number, text: string) => found.push({ at, text });
  for (const m of html.matchAll(/<title[^>]*>[\s\S]*?<\/title>/gi)) add(m.index, m[0]);
  for (const m of html.matchAll(/<link\b[^>]*\brel=["']?canonical["']?[^>]*>/gi)) add(m.index, m[0]);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/type\s*=\s*["']?application\/ld\+json/i.test(m[1]!)) add(m.index, `<script${m[1]}>${withoutReviews(m[2]!)}</script>`);
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = /\b(?:property|name|itemprop)\s*=\s*["']?([^"'\s>]+)/i.exec(m[0])?.[1] ?? '';
    if (META_KEYS.test(key) || /\bitemprop=/i.test(m[0])) add(m.index, m[0]);
  }
  for (const m of html.matchAll(/<(?!meta\b|script\b)([a-z][a-z0-9]*)\b[^>]*\b(?:itemprop|itemscope|itemtype)\b[^>]*>/gi)) {
    let text = m[0];
    if (/\bitemprop=/i.test(m[0]) && !/\bcontent=/i.test(m[0])) {
      const after = html.slice(m.index + m[0].length, m.index + m[0].length + 300);
      const inner = /^[^<]*/.exec(after)![0].trim().slice(0, 200);
      text += `${inner}</${m[1]}>`;
    }
    add(m.index, text);
  }
  found.sort((a, b) => a.at - b.at);
  return found.map((f) => f.text).join('\n');
}
