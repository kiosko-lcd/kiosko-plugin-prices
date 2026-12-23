/**
 * `prices/list`: all your products, a row each: name, price and its last
 * move; with two lines, the shop, how far it is from your target and its
 * 90-day low. Ordered by how close each is to its target (the ones already
 * there first), by the biggest drop, or as in your list. A product at its
 * target gets a mark and keeps the tile.
 */
import { defineWidget, drawEmpty, drawMore, listLayout, listOptions, matchFilter, t, type Graphics } from '@kiosko/sdk';
import { demoData } from './demo.ts';
import { arrow, changeColor, clamp, clipped, fitName, lowText, message, missingText, pctText, priceText, pricesOf, problemText, restockedLately, SOURCE, T, tick, toGoText, widthOf, type Box, type Ctx } from './draw.ts';
import { DAY } from './history.ts';
import { L } from './i18n.ts';
import { needsYou } from './product.ts';
import type { Item, PricesData } from './types.ts';

export const listOpts = t.object({
  ...listOptions({ layouts: ['one-line', 'detailed'] }),
  products: t.filter({
    label: L('Products', 'Productos', 'Produkte', '商品', '商品'),
    choices: { source: SOURCE, list: 'products' },
    help: L('Which of your products (by name or shop); empty: all of them.', 'Cuáles de tus productos (por nombre o tienda); vacío: todos.', 'Welche deiner Produkte (nach Name oder Shop); leer: alle.', '显示哪些商品（按名称或商店）；留空：全部。', '顯示哪些商品（依名稱或商店）；留空：全部。'),
  }),
  sort: t.enum(['target', 'drop', 'list'] as const, {
    default: 'target',
    label: L('Order', 'Orden', 'Reihenfolge', '排序', '排序'),
    labels: {
      target: L('Closest to its target first', 'Los más cerca de su objetivo primero', 'Am nächsten am Ziel zuerst', '最接近目标价的在前', '最接近目標價的在前'),
      drop: L('Biggest drop first', 'Las mayores rebajas primero', 'Größte Senkung zuerst', '降幅最大的在前', '降幅最大的在前'),
      list: L('As in your list', 'Como en tu lista', 'Wie in deiner Liste', '按列表顺序', '依清單順序'),
    },
  }),
});
type Opts = { rows: number; layout: 'auto' | 'one-line' | 'detailed'; products: string[]; sort: 'target' | 'drop' | 'list' };

/** A move that still counts for "biggest drop": the last change, if it was in the last 30 days. */
const recentChange = (i: Item, now: number) => (i.changePct !== undefined && i.changedAt !== undefined && now - i.changedAt < 30 * DAY ? i.changePct : 0);

/** How far over its target (0 or less: there), as a share of the target; Infinity without one. */
const overTarget = (i: Item) => (i.target && i.price !== undefined ? (i.price - i.target) / i.target : Infinity);

/** The products the list shows, in its order. */
export function itemsOf(data: PricesData | undefined, o: Pick<Opts, 'products' | 'sort'>, now: number): Item[] {
  const items = (data?.items ?? []).filter((i) => matchFilter([i.name, i.shop, i.key], o.products ?? []));
  if (o.sort === 'list') return items;
  const priced = items.filter((i) => i.price !== undefined);
  const rest = items.filter((i) => i.price === undefined);
  const byDrop = (a: Item, b: Item) => recentChange(a, now) - recentChange(b, now);
  if (o.sort === 'drop') return [...priced.sort(byDrop), ...rest];
  return [...priced.sort((a, b) => overTarget(a) - overTarget(b) || byDrop(a, b)), ...rest];
}

function paintRow(g: Graphics, ctx: Ctx, item: Item, row: Box, layout: 'one-line' | 'detailed', textSize: number, detailSize: number): void {
  const { kit, theme, now } = ctx;
  const c = theme.colors;
  const fam = theme.fonts;
  const gap = Math.max(6, Math.round(textSize * 0.6));
  const font = { size: textSize, family: fam.sansBold };
  const reached = needsYou(item);
  if (reached) {
    g.fillStyle = c.ok;
    g.fillRect(row.x, row.y + row.h * 0.15, 3, row.h * 0.7);
  }
  const lx = row.x + (reached ? 9 : 0);
  const right = row.x + row.w;
  const moved = item.changePct !== undefined && item.changedAt !== undefined && now - item.changedAt < 30 * DAY;
  const color = changeColor(theme, moved ? item.changePct : 0);
  const pct = moved ? pctText(ctx, item.changePct!) : '';
  const aw = textSize * 0.75;
  const minName = Math.min(row.w * 0.25, textSize * 4);
  // The right side: the move, then the price (long, short, or out whole); or the problem.
  let rightW = 0;
  let priceStr = '';
  // The move shares the line with the price in one line, and goes below it in two.
  const pctW = pct && layout === 'one-line' ? widthOf(ctx, g, pct, font) + aw + 4 : 0;
  if (item.price !== undefined) {
    priceStr = priceText(ctx, item, item.price);
    if (widthOf(ctx, g, priceStr, font) + pctW + gap * 2 + minName > row.w) priceStr = priceText(ctx, item, item.price, true);
    if (widthOf(ctx, g, priceStr, font) + pctW + gap * 2 + minName > row.w) priceStr = '';
  }

  if (layout === 'one-line') {
    const base = row.y + row.h / 2 + textSize * 0.36;
    if (item.price === undefined) {
      const p = item.problem ? problemText(ctx, item.problem, true) : '…';
      const pf = { size: textSize, family: fam.sans };
      const pw = widthOf(ctx, g, p, pf);
      if (pw + minName + gap <= row.w) {
        kit.drawTracked(g, p, right, base, { ...pf, color: item.problem ? c.warn : c.inkFaint, align: 'right' });
        rightW = pw + gap;
      }
    } else {
      if (pct && pctW + minName + gap <= row.w) {
        kit.drawTracked(g, pct, right, base, { ...font, color, align: 'right' });
        arrow(g, right - pctW + aw / 2, base - textSize * 0.34, aw * 0.85, item.changePct, color);
        rightW = pctW + gap;
      }
      if (priceStr) {
        rightW += kit.drawTracked(g, priceStr, right - rightW, base, { ...font, color: item.problem ? c.inkDim : c.ink, align: 'right' }) + gap;
      }
    }
    const nameFont = { size: textSize, family: fam.sans, color: c.ink };
    const name = fitName(ctx, g, item.name, right - rightW - lx, nameFont);
    if (name) kit.drawTracked(g, name, lx, base, nameFont);
    return;
  }

  // Detailed: the name and the price above; the shop, the target or the low, and the move below.
  const lh = row.h / 2;
  const base1 = row.y + lh * 0.5 + textSize * 0.42;
  const base2 = row.y + lh + lh * 0.5 + detailSize * 0.42;
  const dfont = { size: detailSize, family: fam.sans };
  let priceW = 0;
  if (priceStr) priceW = kit.drawTracked(g, priceStr, right, base1, { ...font, color: item.problem ? c.inkDim : c.ink, align: 'right' }) + gap;
  const nameFont = { size: textSize, family: fam.sansBold, color: c.ink };
  kit.drawTracked(g, fitName(ctx, g, item.name, right - lx - priceW, nameFont), lx, base1, nameFont);
  // Below, right: the move.
  let below = 0;
  if (pct) {
    const w = widthOf(ctx, g, pct, dfont);
    kit.drawTracked(g, pct, right, base2, { ...dfont, color, align: 'right' });
    arrow(g, right - w - 4 - aw / 2, base2 - detailSize * 0.34, aw * 0.8, item.changePct, color);
    below = w + aw + 10;
  }
  // Below, left: the problem, or how far from the target, or the 90-day low; then the shop.
  const parts: { text: string; color: string }[] = [];
  const missing = missingText(ctx, item);
  if (item.problem) parts.push({ text: problemText(ctx, item.problem, true), color: c.warn });
  else if (missing) parts.push({ text: missing, color: c.warn });
  else if (reached) parts.push({ text: ctx.t(T.atTarget), color: c.ok });
  else if (restockedLately(item, now)) parts.push({ text: ctx.t(T.restocked), color: c.ok });
  else if (item.target && item.price !== undefined) parts.push({ text: toGoText(ctx, priceText(ctx, item, item.price - item.target, true)), color: c.inkDim });
  else if (item.low90 !== undefined && item.price !== undefined && item.low90 < item.price) parts.push({ text: lowText(ctx, 90, priceText(ctx, item, item.low90, true), true), color: c.inkDim });
  if (item.shop) parts.push({ text: item.shop, color: c.inkFaint });
  let x = lx;
  const limit = right - below;
  for (const [i, p] of parts.entries()) {
    const lead = i === 0 && reached ? detailSize * 1.1 : 0;
    const text = i ? ` · ${p.text}` : p.text;
    if (x + lead + widthOf(ctx, g, text, dfont) > limit) {
      const cut = i === 0 ? fitName(ctx, g, p.text, limit - x - lead, dfont) : '';
      if (cut) {
        if (lead) tick(g, x + detailSize * 0.45, base2 - detailSize * 0.35, detailSize * 0.85, c.ok);
        kit.drawTracked(g, cut, x + lead, base2, { ...dfont, color: p.color });
      }
      break;
    }
    if (lead) tick(g, x + detailSize * 0.45, base2 - detailSize * 0.35, detailSize * 0.85, c.ok);
    x += lead + kit.drawTracked(g, text, x + lead, base2, { ...dfont, color: p.color });
  }
}

export const list = defineWidget<typeof listOpts, undefined>({
  id: 'list',
  name: L('Prices', 'Precios', 'Preise', '价格列表', '價格清單'),
  description: L(
    'All your products, a row each: name, price and its last move, and with two lines the shop and how far it is from your target. The ones closest to their target first, or the biggest drops; one at its target gets a mark and keeps the tile.',
    'Todos tus productos, uno por fila: nombre, precio y su último movimiento, y con dos líneas la tienda y cuánto le falta para tu objetivo. Primero los más cerca de su objetivo, o las mayores rebajas; uno que llega a su objetivo lleva una marca y se queda la tesela.',
    'Alle deine Produkte, je eine Zeile: Name, Preis und seine letzte Bewegung, mit zwei Zeilen auch der Shop und wie weit es vom Ziel entfernt ist. Die nächsten am Ziel zuerst, oder die größten Senkungen; eines am Ziel bekommt eine Markierung und behält die Kachel.',
    '你所有的商品，每行一件：名称、价格和最近的涨跌；两行时还有商店和距目标价还差多少。最接近目标价的在前，或降幅最大的在前；达到目标价的会有标记并占用方块。',
    '你所有的商品，每行一件：名稱、價格和最近的漲跌；兩行時還有商店和距目標價還差多少。最接近目標價的在前，或降幅最大的在前；達到目標價的會有標記並占用方塊。',
  ),
  icon: 'tags',
  category: 'info',
  tags: ['prices', 'shopping', 'price-tracker', 'deals', 'list'],
  size: { min: { w: 200, h: 90 }, preferred: { w: 480, h: 300 } },
  sources: [SOURCE],
  options: listOpts,
  redraw: 'minute',
  render(g, ctx) {
    const c = ctx as unknown as Ctx;
    const o = ctx.options as Opts;
    const data = pricesOf(ctx.sources);
    if (!data) return message(g, c, c.t(T.waiting));
    if (!data.items.length) return message(g, c, c.t(T.add));
    const items = itemsOf(data, o, ctx.now);
    if (!items.length) return drawEmpty(g, ctx, ctx.t(T.notInList));
    const plan = listLayout(ctx.box, items.length, o, {
      sizes: { 'one-line': { min: 22, max: 46 }, detailed: { min: 42, max: 84 } },
      auto: (box, n) => (box.h / n >= 60 && box.w >= 260 && box.w < box.h * 3.2 ? 'detailed' : 'one-line'),
    });
    // Not so big on a narrow tile that the name has no room beside the figures.
    // 30 px in a tile of a panel; in a big one the rows grow, and the text with them.
    const textSize = clamp(Math.min(plan.textSize, ctx.box.w / 13), 11, Math.max(30, plan.textSize * 0.85));
    const detailSize = clamp(plan.detailSize, 11, Math.max(22, plan.detailSize * 0.85));
    // Inside the tile only: names start at its very edge, and a letter like the "T" of
    // DejaVu Sans reaches a pixel to the left of where it is drawn.
    clipped(g, ctx.box, () => {
      plan.rows.forEach((row, i) => paintRow(g, c, items[i]!, row, plan.layout, textSize, detailSize));
      drawMore(g, ctx, plan, {});
    });
  },
  urgent: ({ sources, options, now }) => itemsOf(pricesOf(sources), options as Opts, now).some(needsYou),
  idle: ({ sources, options, now }) => {
    const items = itemsOf(pricesOf(sources), options as Opts, now);
    return items.length > 0 && !items.some((i) => needsYou(i) || (i.changedAt !== undefined && now - i.changedAt < DAY) || (i.restockedAt !== undefined && now - i.restockedAt < DAY));
  },
  empty: ({ sources, options, now }) => {
    const data = pricesOf(sources);
    return !!data && data.items.length > 0 && !itemsOf(data, options as Opts, now).length;
  },
  demo: ({ now, locale }) => ({ sources: { [SOURCE]: demoData(now, locale) } }),
});
