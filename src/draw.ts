/**
 * What the widgets share: the words (availability, problems, the footer's
 * pieces), the price history chart, and fitting text. Everything is sized
 * from the box; a figure is never cut: a line short of room takes shorter
 * forms or leaves a piece out whole.
 */
import { type Graphics, type Localized, type RenderContext, type Theme } from '@kiosko/sdk';
import { DAY } from './history.ts';
import { L } from './i18n.ts';
import { money, pct } from './format.ts';
import type { Avail, Item, Point, PricesData, Problem } from './types.ts';

export type Ctx = RenderContext<any, any>;
export type Box = { x: number; y: number; w: number; h: number };

export const SOURCE = 'prices/products';
/** The smallest text drawn, in px of the box: readable on a panel across the desk. */
export const MIN_PX = 11;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The source's data, if it has come. */
export const pricesOf = (sources: Record<string, unknown> | undefined) => sources?.[SOURCE] as PricesData | undefined;

// ---------- Words ----------

export const T = {
  waiting: L('Checking prices…', 'Comprobando precios…', 'Preise werden geprüft…', '正在检查价格…', '正在檢查價格…'),
  add: L('Add products in Settings → Data sources → Prices', 'Añade productos en Ajustes → Fuentes de datos → Precios', 'Füge Produkte hinzu unter Einstellungen → Datenquellen → Preise', '在 设置 → 数据源 → 价格 中添加商品', '在 設定 → 資料來源 → 價格 中加入商品'),
  notInList: L('Not in your list of products', 'No está en tu lista de productos', 'Nicht in deiner Produktliste', '不在你的商品列表中', '不在你的商品清單中'),
  firstCheck: L('Waiting for its first check', 'Pendiente de la primera comprobación', 'Wartet auf die erste Prüfung', '等待首次检查', '等待首次檢查'),
  atTarget: L('At your price', 'A tu precio', 'Zu deinem Preis', '已到目标价', '已到目標價'),
  sample: L('sample prices', 'precios de ejemplo', 'Beispielpreise', '示例价格', '示例價格'),
  restocked: L('Back in stock', 'De nuevo en stock', 'Wieder vorrätig', '已补货', '已補貨'),
};

/** When it will be asked again, for a product with a problem: "Next try in 10 h". */
export const nextTryText = (ctx: Pick<Ctx, 't' | 'fmt' | 'now'>, at: number) => {
  const ms = Math.max(60_000, at - ctx.now);
  const h = Math.round(ms / 3_600_000);
  const d = ms < 3_600_000 ? ctx.fmt.duration(ms) : ctx.t(L(`${h} h`, `${h} h`, `${h} Std.`, `${h} 小时`, `${h} 小時`));
  return ctx.t(L(`Next try in ${d}`, `Próximo intento en ${d}`, `Nächster Versuch in ${d}`, `${d}后重试`, `${d}後重試`));
};

/** Back in stock lately (three days). */
export const restockedLately = (item: Item, now: number) => item.restockedAt !== undefined && now - item.restockedAt < 3 * DAY && item.availability !== 'out';

export const AVAIL: Record<Avail, Localized | null> = {
  in: L('In stock', 'En stock', 'Auf Lager', '有货', '有貨'),
  limited: L('Few left', 'Pocas unidades', 'Nur wenige', '库存紧张', '庫存緊張'),
  later: L('Pre-order', 'En reserva', 'Vorbestellung', '可预订', '可預訂'),
  out: L('Out of stock', 'Agotado', 'Ausverkauft', '缺货', '缺貨'),
  unknown: null,
};

const PROBLEM: Record<Problem['code'], { long: Localized; short: Localized }> = {
  blocked: {
    long: L('This shop blocks automatic reads', 'Esta tienda bloquea las lecturas automáticas', 'Dieser Shop blockiert automatische Abrufe', '该商店阻止自动读取', '該商店阻擋自動讀取'),
    short: L('blocks reads', 'bloquea lecturas', 'blockiert', '阻止读取', '阻擋讀取'),
  },
  'no-price': {
    long: L('This shop doesn’t publish the price in a readable format', 'Esta tienda no publica el precio en un formato legible', 'Dieser Shop veröffentlicht den Preis nicht in lesbarer Form', '该商店未以可读取的格式公布价格', '該商店未以可讀取的格式公布價格'),
    short: L('no readable price', 'sin precio legible', 'kein lesbarer Preis', '无可读价格', '無可讀價格'),
  },
  gone: {
    long: L('The page is gone: the product may have been withdrawn', 'La página ya no existe: puede que hayan retirado el producto', 'Die Seite gibt es nicht mehr: das Produkt wurde vielleicht entfernt', '页面已不存在：商品可能已下架', '頁面已不存在：商品可能已下架'),
    short: L('page gone', 'página retirada', 'Seite entfernt', '页面已删除', '頁面已刪除'),
  },
  'rate-limited': {
    long: L('The shop asked to wait; trying again later', 'La tienda ha pedido esperar; se volverá a intentar más tarde', 'Der Shop bittet zu warten; später neuer Versuch', '商店要求稍后再试，稍后重试', '商店要求稍後再試，稍後重試'),
    short: L('asked to wait', 'pide esperar', 'bittet zu warten', '要求等待', '要求等待'),
  },
  unavailable: {
    long: L('The shop’s site isn’t answering properly', 'La web de la tienda no responde bien', 'Die Website des Shops antwortet nicht richtig', '商店网站响应异常', '商店網站回應異常'),
    short: L('site failing', 'web con fallos', 'Website gestört', '网站异常', '網站異常'),
  },
  unreachable: {
    long: L('Can’t reach the shop', 'No se puede contactar con la tienda', 'Shop nicht erreichbar', '无法连接商店', '無法連線商店'),
    short: L('unreachable', 'sin conexión', 'nicht erreichbar', '无法连接', '無法連線'),
  },
  timeout: {
    long: L('The shop took too long to answer', 'La tienda ha tardado demasiado en responder', 'Der Shop hat zu lange gebraucht', '商店响应超时', '商店回應逾時'),
    short: L('too slow', 'muy lenta', 'zu langsam', '超时', '逾時'),
  },
  'too-big': {
    long: L('The page is too large to read', 'La página es demasiado grande para leerla', 'Die Seite ist zu groß zum Lesen', '页面太大，无法读取', '頁面太大，無法讀取'),
    short: L('page too large', 'página enorme', 'Seite zu groß', '页面过大', '頁面過大'),
  },
  'not-html': {
    long: L('The link is not a web page', 'El enlace no es una página web', 'Der Link ist keine Webseite', '该链接不是网页', '該連結不是網頁'),
    short: L('not a page', 'no es una página', 'keine Webseite', '不是网页', '不是網頁'),
  },
  private: {
    long: L('Only shops on the internet are read, not the local network', 'Solo se leen tiendas de internet, no la red local', 'Nur Shops im Internet werden gelesen, nicht das lokale Netz', '只读取互联网上的商店，不读取局域网', '只讀取網際網路上的商店，不讀取區域網路'),
    short: L('local network', 'red local', 'lokales Netz', '局域网', '區域網路'),
  },
  'bad-url': {
    long: L('Not a valid link (http or https)', 'No es un enlace válido (http o https)', 'Kein gültiger Link (http oder https)', '不是有效的链接（http 或 https）', '不是有效的連結（http 或 https）'),
    short: L('bad link', 'enlace no válido', 'ungültiger Link', '链接无效', '連結無效'),
  },
  redirects: {
    long: L('The page redirects too many times', 'La página redirige demasiadas veces', 'Die Seite leitet zu oft weiter', '页面重定向次数过多', '頁面重新導向次數過多'),
    short: L('redirect loop', 'redirige en bucle', 'Weiterleitungen', '重定向过多', '重新導向過多'),
  },
  http: {
    long: L('The shop answered with an error', 'La tienda ha respondido con un error', 'Der Shop antwortete mit einem Fehler', '商店返回错误', '商店回傳錯誤'),
    short: L('error', 'error', 'Fehler', '错误', '錯誤'),
  },
};

/** What is wrong, said so the user knows what it means: long for a message, short for a row. */
export function problemText(ctx: Pick<Ctx, 't'>, p: Problem, short = false): string {
  const words = PROBLEM[p.code] ?? PROBLEM.http;
  const text = ctx.t(short ? words.short : words.long);
  return p.code === 'http' && p.status ? `${text} (HTTP ${p.status})` : text;
}

/** `30 d`, `90 d` in the user's language. */
const days = (n: number): Localized => L(`${n} d`, `${n} d`, `${n} T.`, `${n} 天`, `${n} 天`);

export const lowText = (ctx: Pick<Ctx, 't'>, n: number, amount: string, short = false): string =>
  short ? ctx.t(L(`low ${n} d ${amount}`, `mín. ${n} d ${amount}`, `Tief ${n} T. ${amount}`, `${n}天低 ${amount}`, `${n}天低 ${amount}`)) : ctx.t(L(`${n}-day low ${amount}`, `mínimo ${n} días ${amount}`, `${n}-Tage-Tief ${amount}`, `${n}天最低 ${amount}`, `${n}天最低 ${amount}`));
export const targetText = (ctx: Pick<Ctx, 't'>, amount: string) => ctx.t(L(`Target ${amount}`, `Objetivo ${amount}`, `Ziel ${amount}`, `目标 ${amount}`, `目標 ${amount}`));
export const toGoText = (ctx: Pick<Ctx, 't'>, amount: string) => ctx.t(L(`${amount} to go`, `faltan ${amount}`, `noch ${amount}`, `还差 ${amount}`, `還差 ${amount}`));
export const wasText = (ctx: Pick<Ctx, 't'>, amount: string) => ctx.t(L(`was ${amount}`, `antes ${amount}`, `vorher ${amount}`, `之前 ${amount}`, `之前 ${amount}`));
export const lowestText = (ctx: Pick<Ctx, 't'>, n: number) => ctx.t(L(`lowest in ${n} days`, `el más bajo en ${n} días`, `tiefster seit ${n} Tagen`, `${n}天最低`, `${n}天最低`));
export const sameText = (ctx: Pick<Ctx, 't' | 'fmt'>, since: number) => ctx.t(L(`unchanged for ${ctx.fmt.ago(since, { suffix: false })}`, `sin cambios desde hace ${ctx.fmt.ago(since, { suffix: false })}`, `unverändert seit ${ctx.fmt.ago(since, { suffix: false })}`, `${ctx.fmt.ago(since, { suffix: false })}未变`, `${ctx.fmt.ago(since, { suffix: false })}未變`));
export const fromText = (ctx: Pick<Ctx, 't'>) => ctx.t(L('from', 'desde', 'ab', '起', '起'));

/** The size asked for is not on the page (the price shown is the cheapest one's). */
export const missingText = (ctx: Pick<Ctx, 't'>, item: Item): string | undefined => {
  const v = item.offer?.missing;
  return v ? ctx.t(L(`no ${v} on the page`, `sin ${v} en la página`, `${v} nicht auf der Seite`, `页面上没有 ${v}`, `頁面上沒有 ${v}`)) : undefined;
};

/** Which offer the price is, when the page had several: "cheapest of 4 · Ofertas3B", "refurbished", "size 38". */
export function offerText(ctx: Pick<Ctx, 't'>, item: Item): string | undefined {
  const o = item.offer;
  if (!o) return undefined;
  const parts: string[] = [];
  if (o.variant) parts.push(ctx.t(L(`option ${o.variant}`, `opción ${o.variant}`, `Variante ${o.variant}`, `规格 ${o.variant}`, `規格 ${o.variant}`)));
  else if (o.count > 1) parts.push(ctx.t(L(`cheapest of ${o.count}`, `la más barata de ${o.count}`, `günstigstes von ${o.count}`, `${o.count} 个报价中最低`, `${o.count} 個報價中最低`)));
  if (o.condition) parts.push(ctx.t(o.condition === 'refurbished' ? L('refurbished', 'reacondicionado', 'generalüberholt', '翻新', '翻新') : L('used', 'de segunda mano', 'gebraucht', '二手', '二手')));
  if (o.seller) parts.push(o.seller);
  return parts.length ? parts.join(' · ') : undefined;
}

export const priceText = (ctx: Pick<Ctx, 'locale'>, item: Item, amount: number, short = false) => money(ctx.locale, amount, item.currency, { short });
export const pctText = (ctx: Pick<Ctx, 'locale'>, v: number) => pct(ctx.locale, v);

/** The price is the lowest of the last 90 days, and there are enough days to say so. */
export const isLowest = (item: Item, now: number) => item.price !== undefined && item.low90 !== undefined && item.price <= item.low90 && item.firstAt !== undefined && now - item.firstAt >= 30 * DAY && (item.changedAt ?? 0) > 0;

/** The price changed in the last day (an alert's or a fresh change's time). */
export const changedLately = (item: Item, now: number) => item.changedAt !== undefined && now - item.changedAt < DAY;

// ---------- Text ----------

/** Paints inside the box only. */
export function clipped(g: Graphics, box: Box, paint: () => void): void {
  g.save();
  g.beginPath();
  g.rect(box.x, box.y, box.w, box.h);
  g.clip();
  try {
    paint();
  } finally {
    g.restore();
  }
}

export const widthOf = (ctx: Pick<Ctx, 'kit'>, g: Graphics, text: string, font: { size: number; family: string }) => ctx.kit.measureTracked(g, text, font);

/** The largest size, up to `font.size`, at which `text` fits in `maxW` (never under `min`). */
export function fitText(ctx: Pick<Ctx, 'kit'>, g: Graphics, text: string, maxW: number, font: { size: number; family: string }, min = MIN_PX): number {
  const w = ctx.kit.measureTracked(g, text, { ...font, size: 100 });
  let size = w > 0 ? Math.min(font.size, Math.floor((100 * maxW) / w)) : font.size;
  while (size > min && ctx.kit.measureTracked(g, text, { ...font, size }) > maxW) size--;
  return Math.max(min, size);
}

export interface Piece {
  long: string;
  short?: string;
}

/**
 * As many whole pieces as fit in `w`, joined by " · ", most important first: all of them long, else all
 * short, else without the last one, and so on. Empty when not even the first fits.
 */
export function fitPieces(g: Graphics, ctx: Pick<Ctx, 'kit'>, pieces: Piece[], w: number, font: { size: number; family: string }): string {
  const fits = (s: string) => ctx.kit.measureTracked(g, s, font) <= w;
  for (let n = pieces.length; n > 0; n--) {
    const take = pieces.slice(0, n);
    const long = take.map((p) => p.long).join(' · ');
    if (fits(long)) return long;
    const short = take.map((p) => p.short ?? p.long).join(' · ');
    if (fits(short)) return short;
  }
  return '';
}

/** A name made to fit, with "…" when shortened. */
export function fitName(ctx: Pick<Ctx, 'kit'>, g: Graphics, name: string, maxW: number, font: { size: number; family: string }): string {
  if (maxW <= font.size) return '';
  const cut = ctx.kit.truncate(g, name, maxW, font);
  // Never half a figure ("77×14…" reads as a size): cut before it, or say nothing.
  if (!/\d…$/.test(cut)) return cut;
  const before = cut.slice(0, -1).replace(/[\d.,×x\/-]*\d$/i, '').replace(/[\s,;:·(\-–]+$/, '');
  return before ? `${before}…` : '';
}

/** Chinese lines need the height Kiosko paints small CJK text at. */
export const lineHeight = (locale: string, size: number) => Math.round(/^zh/i.test(locale) ? Math.max(size * 1.45, 19) : size * 1.36);

/**
 * A message in the middle of the box, wrapped and fitted; an optional first line above it, bolder.
 * `text` may be a few versions, longest first: the first that fits whole is said.
 */
export function message(g: Graphics, ctx: Ctx, text: string | string[], o: { color?: string; title?: string } = {}): void {
  const { box, kit, theme } = ctx;
  const size = clamp(Math.round(Math.min(box.h * 0.15, box.w / 16)), MIN_PX, 20);
  const lh = lineHeight(ctx.locale, size);
  const font = { size, family: theme.fonts.sans, color: o.color ?? theme.colors.inkDim };
  const titleFont = { size, family: theme.fonts.sansBold, color: theme.colors.ink };
  const maxLines = Math.max(1, Math.floor((box.h - 8) / lh));
  const title = o.title && maxLines >= 2 ? kit.truncate(g, o.title, box.w - 16, titleFont) : '';
  const versions = Array.isArray(text) ? text : [text];
  const wrap = (t: string) => kit.wrapLines(g, t, box.w - 16, maxLines - (title ? 1 : 0), font);
  let lines = wrap(versions[0] ?? '');
  for (const v of versions.slice(1)) {
    if (!lines.some((l) => l.endsWith('…'))) break;
    lines = wrap(v);
  }
  let y = box.y + (box.h - (lines.length + (title ? 1 : 0)) * lh) / 2 + size * 0.95;
  if (title) {
    kit.drawTracked(g, title, box.x + 8, y, titleFont);
    y += lh;
  }
  for (const line of lines) {
    kit.drawTracked(g, line, box.x + 8, y, font);
    y += lh;
  }
}

// ---------- Colours and shapes ----------

const hexToRgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const short = /^#?([0-9a-f]{3})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1]!, 16) : short ? parseInt([...short[1]!].map((d) => d + d).join(''), 16) : 0x888888;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const rgba = (hex: string, a: number) => `rgba(${hexToRgb(hex).join(',')},${a})`;

/**
 * The colour of a price's move, for the buyer: a drop is good news (the
 * theme's "ok"), a rise a caution ("warn"); not the theme's market up/down,
 * which some users swap (red for up). One-ink themes leave it to the arrow.
 */
export const changeColor = (theme: Theme, change: number | undefined) => {
  const c = theme.colors;
  if (!change) return c.inkDim;
  if (c.ok === c.alert) return c.ink;
  return change < 0 ? c.ok : c.warn;
};

/** A small triangle pointing up or down (or a dash for no change), its centre at (x, y). */
export function arrow(g: Graphics, x: number, y: number, size: number, change: number | undefined, color: string): void {
  g.fillStyle = color;
  g.beginPath();
  const h = size * 0.5;
  if (!change) {
    g.rect(x - h, y - size * 0.08, size, size * 0.16);
  } else if (change > 0) {
    g.moveTo(x - h, y + h * 0.75);
    g.lineTo(x + h, y + h * 0.75);
    g.lineTo(x, y - h * 0.85);
  } else {
    g.moveTo(x - h, y - h * 0.75);
    g.lineTo(x + h, y - h * 0.75);
    g.lineTo(x, y + h * 0.85);
  }
  g.closePath();
  g.fill();
}

/** A tick, for a price at its target (drawn: fonts have no symbols to rely on). */
export function tick(g: Graphics, x: number, y: number, size: number, color: string): void {
  g.save();
  g.strokeStyle = color;
  g.lineWidth = Math.max(1.5, size / 6);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x - size * 0.4, y);
  g.lineTo(x - size * 0.1, y + size * 0.3);
  g.lineTo(x + size * 0.45, y - size * 0.35);
  g.stroke();
  g.restore();
}

/**
 * The price history as steps (a price holds until it changes), over a soft fill, from the first point of
 * the span to the latest check, with the target as a dashed line when it is near enough to be seen.
 */
export function drawHistory(g: Graphics, box: Box, points: Point[], o: { color: string; theme: Theme; target?: number; targetColor?: string; from: number; to: number }): void {
  if (!points.length || box.w < 12 || box.h < 8) return;
  const pts = points.filter((p) => p.t >= o.from - 1);
  if (!pts.length) return;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    lo = Math.min(lo, p.p);
    hi = Math.max(hi, p.p);
  }
  const target = o.target && o.target > 0 ? o.target : undefined;
  if (target !== undefined) {
    const span = hi - lo || hi * 0.1 || 1;
    if (target >= lo - span * 1.5 && target <= hi + span * 0.5) {
      lo = Math.min(lo, target);
      hi = Math.max(hi, target);
    }
  }
  const pad = (hi - lo) * 0.12 || Math.max(hi * 0.04, 0.5);
  lo -= pad;
  hi += pad;
  const t0 = Math.max(o.from, pts[0]!.t);
  const t1 = Math.max(o.to, t0 + 1);
  const x = (t: number) => box.x + clamp((t - t0) / (t1 - t0), 0, 1) * box.w;
  const y = (v: number) => box.y + (1 - (v - lo) / (hi - lo)) * box.h;
  const last = pts[pts.length - 1]!;
  const end = x(Math.max(last.t, t0));
  const path = () => {
    g.moveTo(x(pts[0]!.t), y(pts[0]!.p));
    for (let i = 1; i < pts.length; i++) {
      g.lineTo(x(pts[i]!.t), y(pts[i - 1]!.p));
      g.lineTo(x(pts[i]!.t), y(pts[i]!.p));
    }
    if (pts.length === 1) g.lineTo(box.x + box.w, y(last.p));
  };
  g.save();
  // The fill.
  const fill = g.createLinearGradient(0, box.y, 0, box.y + box.h);
  fill.addColorStop(0, rgba(o.color, 0.26));
  fill.addColorStop(1, rgba(o.color, 0));
  g.beginPath();
  path();
  g.lineTo(pts.length === 1 ? box.x + box.w : end, box.y + box.h);
  g.lineTo(x(pts[0]!.t), box.y + box.h);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  // The target.
  if (target !== undefined && target >= lo && target <= hi) {
    g.strokeStyle = rgba(o.targetColor ?? o.theme.colors.inkDim, 0.9);
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(box.x, Math.round(y(target)) + 0.5);
    g.lineTo(box.x + box.w, Math.round(y(target)) + 0.5);
    g.stroke();
    g.setLineDash([]);
  }
  // The steps.
  g.strokeStyle = o.color;
  g.lineWidth = clamp(box.h / 40, 1.5, 3);
  g.lineJoin = 'round';
  g.beginPath();
  path();
  g.stroke();
  // Where it is now.
  g.fillStyle = o.color;
  g.beginPath();
  g.arc(pts.length === 1 ? box.x + box.w - 3 : end, y(last.p), clamp(box.h / 26, 2, 4), 0, Math.PI * 2);
  g.fill();
  g.restore();
}
