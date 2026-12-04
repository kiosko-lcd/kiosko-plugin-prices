/**
 * `prices/product`: one product, big: its price, how it last moved (with an
 * arrow, against the price before), the chart of its history with your
 * target dashed across it, and below, its lows of 30 and 90 days, whether it
 * is in stock and when it was read. At or under your target it is framed and
 * keeps the tile. A tap shows the next product of the list (on screens that
 * take taps).
 */
import { defineWidget, t, type Graphics } from '@kiosko/sdk';
import { demoData, DEMO_KEYS } from './demo.ts';
import {
  arrow, AVAIL, changeColor, clamp, clipped, drawHistory, fitName, fitPieces, fitText, fromText, isLowest, lineHeight, lowestText, lowText, message, MIN_PX, missingText, nextTryText, offerText, pctText, priceText, pricesOf, problemText, restockedLately, sameText, SOURCE, T, targetText, tick, toGoText, wasText, widthOf, type Box, type Ctx, type Piece,
} from './draw.ts';
import { DAY } from './history.ts';
import { L } from './i18n.ts';
import type { Item, PricesData } from './types.ts';

export const productOptions = t.object({
  product: t.string({
    label: L('Product', 'Producto', 'Produkt', '商品', '商品'),
    choices: { source: SOURCE, list: 'products' },
    help: L(
      'One of your products (Settings → Data sources → Prices). Empty: the first. On a touch screen, a tap shows the next.',
      'Uno de tus productos (Ajustes → Fuentes de datos → Precios). Vacío: el primero. En una pantalla táctil, un toque muestra el siguiente.',
      'Eines deiner Produkte (Einstellungen → Datenquellen → Preise). Leer: das erste. Auf einem Touchscreen zeigt ein Tippen das nächste.',
      '你的商品之一（设置 → 数据源 → 价格）。留空：第一个。在触摸屏上，轻点显示下一个。',
      '你的商品之一（設定 → 資料來源 → 價格）。留空：第一個。在觸控螢幕上，輕點顯示下一個。',
    ),
  }),
  days: t.integer({ default: 90, min: 7, max: 90, label: L('Days in the chart', 'Días en la gráfica', 'Tage im Diagramm', '图表天数', '圖表天數') }),
  showChart: t.boolean({ default: true, label: L('The price history chart', 'La gráfica del historial de precios', 'Das Preisverlaufsdiagramm', '价格历史图表', '價格歷史圖表') }),
});
type Opts = { product: string; days: number; showChart: boolean };

/** The product shown, its place in the list, or what to say instead. The view is the key a tap moved to. */
export function pick(data: PricesData | undefined, product: string, view?: unknown): { item: Item; index: number; count: number; start: number } | { say: 'waiting' | 'add' | 'missing' } {
  if (!data) return { say: 'waiting' };
  const items = data.items;
  if (!items.length) return { say: 'add' };
  const want = (product ?? '').trim();
  const start = want ? items.findIndex((i) => i.key === want || i.url === want || i.name === want) : 0;
  if (start < 0) return { say: 'missing' };
  const viewed = typeof view === 'string' ? items.findIndex((i) => i.key === view) : -1;
  const index = viewed >= 0 ? viewed : start;
  return { item: items[index]!, index, count: items.length, start };
}

/** It needs you: at or under its target, and it can be bought. */
export const needsYou = (item: Item) => item.reached && item.availability !== 'out';

/** The footer's pieces, most important first. */
export function footerPieces(ctx: Pick<Ctx, 't' | 'fmt' | 'locale' | 'now'>, item: Item, sample?: boolean): Piece[] {
  const out: Piece[] = [];
  if (item.problem) out.push({ long: problemText(ctx, item.problem), short: problemText(ctx, item.problem, true) });
  const missing = missingText(ctx, item);
  if (missing) out.push({ long: missing });
  if (item.target && item.price !== undefined && !item.reached) {
    const left = priceText(ctx, item, item.price - item.target, true);
    out.push({ long: `${targetText(ctx, priceText(ctx, item, item.target, true))} (${toGoText(ctx, left)})`, short: toGoText(ctx, left) });
  }
  if (item.low30 !== undefined && item.price !== undefined && item.low30 < item.price) out.push({ long: lowText(ctx, 30, priceText(ctx, item, item.low30, true)), short: lowText(ctx, 30, priceText(ctx, item, item.low30, true), true) });
  if (item.low90 !== undefined && item.price !== undefined && item.low90 < item.price && item.low90 !== item.low30) out.push({ long: lowText(ctx, 90, priceText(ctx, item, item.low90, true)), short: lowText(ctx, 90, priceText(ctx, item, item.low90, true), true) });
  const avail = AVAIL[item.availability];
  if (avail && item.availability !== 'out') out.push({ long: ctx.t(avail) });
  if (item.offer?.from) out.push({ long: fromText(ctx) });
  const offer = offerText(ctx, item);
  if (offer) out.push({ long: offer });
  if (item.okAt) out.push({ long: ctx.fmt.ago(item.okAt) });
  if (sample) out.push({ long: ctx.t(T.sample) });
  if (item.shop) out.push({ long: item.shop });
  return out;
}

/** The change line's pieces: the move and what it was before, or how long it hasn't moved. */
function changePieces(ctx: Ctx, item: Item): Piece[] {
  const out: Piece[] = [];
  if (item.changePct !== undefined && item.prev !== undefined) {
    out.push({ long: pctText(ctx, item.changePct) });
    out.push({ long: wasText(ctx, priceText(ctx, item, item.prev)), short: wasText(ctx, priceText(ctx, item, item.prev, true)) });
  } else if (item.firstAt) out.push({ long: sameText(ctx, item.firstAt) });
  if (isLowest(item, ctx.now)) out.push({ long: lowestText(ctx, 90) });
  return out;
}

/** The corner tag: at your target, out of stock, or which of how many on a touch screen. */
function tagOf(ctx: Ctx, item: Item, index: number, count: number): { text: string; color: string; tick?: boolean } | null {
  const c = ctx.theme.colors;
  if (needsYou(item)) return { text: ctx.t(T.atTarget), color: c.ok, tick: true };
  if (item.availability === 'out') return { text: ctx.t(AVAIL.out!), color: c.warn };
  if (restockedLately(item, ctx.now)) return { text: ctx.t(T.restocked), color: c.ok };
  if (ctx.touch && count > 1) return { text: `${index + 1}/${count}`, color: c.inkFaint };
  return null;
}

/** The price and its move, right-aligned to `right` on the baseline: what is left of the line for the name. */
function priceAndMove(g: Graphics, ctx: Ctx, item: Item, right: number, base: number, size: number, room: number): number {
  const { theme, kit } = ctx;
  const c = theme.colors;
  const bold = { size, family: theme.fonts.sansBold };
  let x = right;
  if (item.price !== undefined) {
    if (item.changePct !== undefined) {
      const color = changeColor(theme, item.changePct);
      const p = pctText(ctx, item.changePct);
      const pw = widthOf(ctx, g, p, bold);
      if (pw + size * 5.5 < room) {
        kit.drawTracked(g, p, x, base, { ...bold, color, align: 'right' });
        arrow(g, x - pw - size * 0.45, base - size * 0.34, size * 0.7, item.changePct, color);
        x -= pw + size * 1.1;
      }
    }
    let price = priceText(ctx, item, item.price);
    if (widthOf(ctx, g, price, bold) > x - (right - room)) price = priceText(ctx, item, item.price, true);
    if (widthOf(ctx, g, price, bold) <= x - (right - room)) x -= kit.drawTracked(g, price, x, base, { ...bold, color: item.problem ? c.inkDim : c.ink, align: 'right' }) + size * 0.5;
  } else if (item.problem) {
    const p = problemText(ctx, item.problem, true);
    const font = { size: Math.round(size * 0.8), family: theme.fonts.sans };
    if (widthOf(ctx, g, p, font) <= room) x -= kit.drawTracked(g, p, x, base, { ...font, color: c.warn, align: 'right' }) + size * 0.5;
  }
  return x;
}

/**
 * A tile too short for the full layout: the name over the price and its move
 * when there is height for two lines, else all three on one line (the name
 * giving way first).
 */
function paintLine(g: Graphics, ctx: Ctx, item: Item): void {
  const { box, theme, kit } = ctx;
  const c = theme.colors;
  const reached = needsYou(item);
  if (reached) {
    g.fillStyle = c.ok;
    g.fillRect(box.x, box.y, 3, box.h);
  }
  const two = box.h >= 44;
  const size = two ? clamp(Math.round(box.h * 0.4), MIN_PX, 40) : clamp(Math.round(box.h * 0.46), MIN_PX, 40);
  const pad = Math.round(clamp(size * 0.5, 6, 14));
  const right = box.x + box.w - pad;
  if (two) {
    const nameSize = clamp(Math.round(box.h * 0.22), MIN_PX, 18);
    const gap = Math.max(2, Math.round((box.h - nameSize * 1.1 - size * 1.05) / 3));
    const nameBase = box.y + gap + nameSize * 0.95;
    const base = box.y + box.h - gap - size * 0.18;
    const nameFont = { size: nameSize, family: theme.fonts.sansBold, color: c.inkDim };
    let nameRight = right;
    if (reached) {
      const tw = nameSize * 1.1;
      tick(g, right - tw / 2, nameBase - nameSize * 0.35, nameSize * 0.9, c.ok);
      nameRight -= tw + 4;
    }
    const name = fitName(ctx, g, item.name, nameRight - box.x - pad, nameFont);
    if (name) kit.drawTracked(g, name, box.x + pad, nameBase, nameFont);
    // The price on the left, its move on the right when both fit.
    const bold = { size, family: theme.fonts.sansBold };
    const room = box.w - 2 * pad;
    if (item.price === undefined) {
      if (item.problem) kit.drawTracked(g, fitName(ctx, g, problemText(ctx, item.problem, true), room, { ...bold, size: Math.round(size * 0.7) }), box.x + pad, base, { size: Math.round(size * 0.7), family: theme.fonts.sans, color: c.warn });
      return;
    }
    const font = { size: Math.round(size * 0.62), family: theme.fonts.sansBold };
    const p = item.changePct !== undefined ? pctText(ctx, item.changePct) : '';
    const moveW = p ? widthOf(ctx, g, p, font) + font.size * 1.6 : 0;
    // The full price, or the short one when that leaves room for the move.
    let price = priceText(ctx, item, item.price);
    if (widthOf(ctx, g, price, bold) + moveW > room) price = priceText(ctx, item, item.price, true);
    const pw = kit.drawTracked(g, price, box.x + pad, base, { ...bold, color: item.problem ? c.inkDim : c.ink });
    if (p && item.changePct !== undefined) {
      const color = changeColor(theme, item.changePct);
      const w = moveW - font.size * 1.6;
      if (pw + moveW <= room) {
        kit.drawTracked(g, p, right, base, { ...font, color, align: 'right' });
        arrow(g, right - w - font.size * 0.5, base - font.size * 0.34, font.size * 0.7, item.changePct, color);
      }
    }
    return;
  }
  const x = priceAndMove(g, ctx, item, right, box.y + box.h / 2 + size * 0.36, size, box.w - 2 * pad);
  const nameFont = { size, family: theme.fonts.sans, color: c.inkDim };
  const name = fitName(ctx, g, item.name, x - box.x - pad, nameFont);
  if (name && name.length >= 4) kit.drawTracked(g, name, box.x + pad, box.y + box.h / 2 + size * 0.36, nameFont);
}

function paintLines(g: Graphics, ctx: Ctx, item: Item, o: Opts & { index: number; count: number; sample?: boolean }): void {
  const { box, theme, kit } = ctx;
  const c = theme.colors;
  const fam = theme.fonts;
  const pad = clamp(Math.round(Math.min(box.w, box.h) * 0.06), 6, 16);
  const inner: Box = { x: box.x + pad, y: box.y + pad, w: box.w - 2 * pad, h: box.h - 2 * pad };
  const series = o.showChart && item.series.length ? item.series : undefined;
  const wide = inner.w >= inner.h * 1.9;
  const textW = wide && series ? Math.round(inner.w * 0.5) : inner.w;
  const reached = needsYou(item);

  if (reached) {
    g.strokeStyle = c.ok;
    g.lineWidth = clamp(Math.round(Math.min(box.w, box.h) / 60), 2, 4);
    g.strokeRect(box.x + g.lineWidth / 2, box.y + g.lineWidth / 2, box.w - g.lineWidth, box.h - g.lineWidth);
  }

  // Sizes from the box: the price is the thing.
  const nameSize = clamp(Math.round(inner.h * (wide ? 0.12 : 0.085)), MIN_PX, 24);
  const priceMax = clamp(Math.round(inner.h * (wide ? 0.32 : series ? 0.21 : 0.3)), 14, 120);
  const price = item.price!;
  let priceStr = priceText(ctx, item, price);
  let priceSize = fitText(ctx, g, priceStr, textW, { size: priceMax, family: fam.sansBold });
  if (widthOf(ctx, g, priceStr, { size: priceSize, family: fam.sansBold }) > textW) {
    priceStr = priceText(ctx, item, price, true);
    priceSize = fitText(ctx, g, priceStr, textW, { size: priceMax, family: fam.sansBold });
  }
  const changeSize = clamp(Math.round(priceSize * 0.36), MIN_PX, 28);
  const footSize = clamp(Math.round(changeSize * 0.85), MIN_PX, 20);
  const nameLh = lineHeight(ctx.locale, nameSize);
  const changeLh = lineHeight(ctx.locale, changeSize);
  const footLh = lineHeight(ctx.locale, footSize);
  const priceLh = Math.round(priceSize * 1.1);
  const textBlock = nameLh + priceLh + changeLh;

  // Where the chart goes: beside the figures on wide tiles (the name across the top), under them on the rest.
  let chart: Box | null = null;
  let top = inner.y;
  const side = !!(series && wide);
  if (side) {
    chart = { x: inner.x + textW + pad, y: inner.y + nameLh, w: inner.w - textW - pad, h: inner.h - nameLh - 2 };
  } else if (series) {
    const room = inner.h - textBlock - footLh - 6;
    if (room >= 22) chart = { x: inner.x, y: inner.y + textBlock + 2, w: inner.w, h: room };
    else top = inner.y + Math.max(0, (inner.h - textBlock - footLh) / 2);
  } else top = inner.y + Math.max(0, (inner.h - textBlock - footLh) / 2);

  // The name, and the corner tag at the end of its line.
  let y = top + nameSize * 0.95;
  const lineW = side ? inner.w : textW;
  let nameW = lineW;
  const tag = tagOf(ctx, item, o.index, o.count);
  if (tag) {
    const font = { size: nameSize, family: fam.sansBold };
    const tw = widthOf(ctx, g, tag.text, font) + (tag.tick ? nameSize * 1.2 : 0);
    const right = inner.x + lineW;
    if (tw <= lineW * 0.55) {
      kit.drawTracked(g, tag.text, right, y, { ...font, color: tag.color, align: 'right' });
      if (tag.tick) tick(g, right - tw + nameSize * 0.45, y - nameSize * 0.35, nameSize * 0.9, tag.color);
      nameW = lineW - tw - nameSize;
    }
  }
  const nameFont = { size: nameSize, family: fam.sansBold, color: c.inkDim };
  kit.drawTracked(g, fitName(ctx, g, item.name, nameW, nameFont), inner.x, y, nameFont);

  // The price: under the name, or in the middle of what is left beside the chart.
  if (side) {
    const rest = inner.h - nameLh;
    y = inner.y + nameLh + Math.max(0, (rest - priceLh - changeLh - footLh) / 2) + priceSize * 0.95;
  } else y += priceLh * 0.92;
  kit.drawTracked(g, priceStr, inner.x, y, { size: priceSize, family: fam.sansBold, color: item.problem ? c.inkDim : c.ink });

  // How it moved.
  y += changeLh;
  const pieces = changePieces(ctx, item);
  if (pieces.length) {
    const color = changeColor(theme, item.changePct);
    const font = { size: changeSize, family: fam.sansBold };
    const moved = item.changePct !== undefined;
    const aw = moved ? changeSize * 0.9 : 0;
    if (moved) arrow(g, inner.x + aw / 2, y - changeSize * 0.34, aw * 0.9, item.changePct, color);
    const text = fitPieces(g, ctx, pieces, textW - aw - (moved ? 6 : 0), font);
    if (text) {
      const first = pieces[0]!.long;
      const x0 = inner.x + aw + (moved ? 6 : 0);
      if (moved && text.startsWith(first)) {
        // The percentage in the colour of the move, the rest quieter.
        const w = kit.drawTracked(g, first, x0, y, { ...font, color });
        const rest = text.slice(first.length);
        if (rest) kit.drawTracked(g, rest, x0 + w, y, { size: changeSize, family: fam.sans, color: c.inkDim });
      } else kit.drawTracked(g, text, x0, y, { size: changeSize, family: fam.sans, color: c.inkDim });
    }
  }

  // The chart.
  if (chart && series) {
    const to = Math.max(ctx.now, item.okAt ?? 0);
    drawHistory(g, chart, series, { color: reached ? c.ok : c.accent, theme, ...(item.target ? { target: item.target } : {}), targetColor: reached ? c.ok : c.inkDim, from: to - o.days * DAY, to });
  }

  // The footer.
  const footY = side || !chart ? Math.min(inner.y + inner.h - footSize * 0.3, y + footLh) : inner.y + inner.h - footSize * 0.3;
  const foot = fitPieces(g, ctx, footerPieces(ctx, item, o.sample), textW, { size: footSize, family: fam.sans });
  if (foot) kit.drawTracked(g, foot, inner.x, footY, { size: footSize, family: fam.sans, color: item.problem || item.offer?.missing ? c.warn : c.inkDim });
}

export function paintProduct(g: Graphics, ctx: Ctx, data: PricesData, o: Opts, view?: unknown): void {
  const got = pick(data, o.product, view);
  if ('say' in got) return message(g, ctx, ctx.t(got.say === 'add' ? T.add : got.say === 'missing' ? T.notInList : T.waiting));
  const { item } = got;
  if (item.price === undefined) {
    if (item.problem) {
      const said = problemText(ctx, item.problem);
      const next = item.nextAt && item.nextAt > ctx.now ? `${said}. ${nextTryText(ctx, item.nextAt)}.` : said;
      return message(g, ctx, [next, said, problemText(ctx, item.problem, true)], { color: ctx.theme.colors.warn, title: item.name });
    }
    return message(g, ctx, ctx.t(T.firstCheck), { title: item.name });
  }
  clipped(g, ctx.box, () => (ctx.box.h < 70 ? paintLine(g, ctx, item) : paintLines(g, ctx, item, { ...o, index: got.index, count: got.count, ...(data.sample ? { sample: true } : {}) })));
}

const shown = (sources: Record<string, unknown>, options: unknown, view: unknown) => {
  const got = pick(pricesOf(sources), (options as Opts).product, view);
  return 'item' in got ? got.item : undefined;
};

export const product = defineWidget<typeof productOptions, undefined, string>({
  id: 'product',
  name: L('Price', 'Precio', 'Preis', '价格', '價格'),
  description: L(
    'One product, big: its price, how it last moved, the chart of its history with your target, its lowest in 30 and 90 days and whether it is in stock. Framed, and keeping the tile, when it reaches your target. A tap shows the next product.',
    'Un producto, en grande: su precio, cómo se ha movido, la gráfica de su historial con tu objetivo, su mínimo de 30 y 90 días y si hay existencias. Enmarcado, y quedándose la tesela, cuando llega a tu objetivo. Un toque muestra el siguiente producto.',
    'Ein Produkt, groß: sein Preis, wie er sich zuletzt bewegt hat, das Diagramm seines Verlaufs mit deinem Ziel, das Tief der letzten 30 und 90 Tage und ob es vorrätig ist. Umrahmt, und es behält die Kachel, wenn es dein Ziel erreicht. Ein Tippen zeigt das nächste Produkt.',
    '大字显示一件商品：价格、最近的涨跌、带目标价的历史图表、30 天和 90 天最低价以及是否有货。达到目标价时加框并占用方块。轻点显示下一件商品。',
    '大字顯示一件商品：價格、最近的漲跌、帶目標價的歷史圖表、30 天和 90 天最低價以及是否有貨。達到目標價時加框並占用方塊。輕點顯示下一件商品。',
  ),
  icon: 'tag',
  category: 'info',
  tags: ['prices', 'shopping', 'price-tracker', 'deals', 'history'],
  size: { min: { w: 180, h: 90 }, preferred: { w: 480, h: 240 } },
  sources: [SOURCE],
  options: productOptions,
  redraw: 'minute',
  viewMs: 60_000,
  tap: ({ sources, options, view }) => {
    const got = pick(pricesOf(sources), (options as Opts).product, view);
    if (!('item' in got) || got.count < 2) return { pass: true };
    const data = pricesOf(sources)!;
    const next = (got.index + 1) % got.count;
    return { view: next === got.start ? null : data.items[next]!.key };
  },
  render(g, ctx) {
    const c = ctx as unknown as Ctx;
    const data = pricesOf(ctx.sources);
    if (!data) return message(g, c, c.t(T.waiting));
    paintProduct(g, c, data, ctx.options as Opts, ctx.view);
  },
  urgent: ({ sources, options, view }) => {
    const item = shown(sources, options, view);
    return !!item && needsYou(item);
  },
  idle: ({ sources, options, view, now }) => {
    const item = shown(sources, options, view);
    return !!item && !needsYou(item) && !(item.changedAt !== undefined && now - item.changedAt < DAY) && !(item.restockedAt !== undefined && now - item.restockedAt < DAY);
  },
  empty: ({ sources, options }) => {
    const got = pick(pricesOf(sources), (options as Opts).product);
    return 'say' in got && got.say === 'missing';
  },
  demo: ({ now, locale }) => ({ sources: { [SOURCE]: demoData(now, locale) }, options: { product: DEMO_KEYS[0]!, days: 90, showChart: true } }),
});
