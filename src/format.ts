/** Prices and percentages in the user's language, with the shop's currency. */
const cache = new Map<string, Intl.NumberFormat>();
function nf(locale: string, o: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(o)}`;
  let f = cache.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(locale, o);
    } catch {
      f = new Intl.NumberFormat('en', { ...o, ...(o.style === 'currency' ? { style: 'decimal' } : {}) });
    }
    cache.set(key, f);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return f;
}

const validCurrency = (c: string | undefined): c is string => !!c && /^[A-Z]{3}$/.test(c);

/**
 * `285,90 €`, `$1,299.00`; `short`: without cents when there are none or from 1,000 up (`1.299 €`), for rows and footers. A price
 * without a currency is a plain number with two decimals.
 */
export function money(locale: string, amount: number, currency?: string, o: { short?: boolean } = {}): string {
  const whole = o.short && (amount >= 1000 || Number.isInteger(amount));
  const digits: Intl.NumberFormatOptions = whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {};
  if (validCurrency(currency)) {
    try {
      return nf(locale, { style: 'currency', currency, ...digits }).format(amount);
    } catch {
      /* a code Intl doesn't know */
    }
  }
  const n = nf(locale, whole ? digits : { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
  return currency ? `${n} ${currency}` : n;
}

/** `−7.5 %`, `+12 %`: a sign always, a decimal under 10. */
export function pct(locale: string, v: number): string {
  const digits = Math.abs(v) < 10 ? 1 : 0;
  return nf(locale, { style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 0, maximumFractionDigits: digits }).format(v / 100).replace(/^-/, '−');
}
