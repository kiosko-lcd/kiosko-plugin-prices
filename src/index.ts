/**
 * Prices: a watch on products in online shops. Paste a product's link and
 * the panel shows its price, how it moved and its history, and tells you
 * when it reaches your target, drops sharply or is back in stock. Prices are
 * read a few times a day from what the shop publishes for programs in its
 * page (schema.org data: JSON-LD, microdata, meta tags), and kept as a
 * history on this machine. A shop that blocks programs, or publishes no
 * price they can read, is said to do so; its protections are never got
 * round. The sample products and prices are invented.
 */
import * as sdk from '@kiosko/sdk';
import { definePlugin } from '@kiosko/sdk';
import { L, LANGUAGES } from './i18n.ts';
import { checkJob } from './job.ts';
import { list } from './list.ts';
import { product } from './product.ts';
import { products } from './source.ts';
import { VERSION } from './version.ts';

export { checkJob } from './job.ts';
export { list } from './list.ts';
export { product } from './product.ts';
export { products } from './source.ts';

const can = (c: string) => !!(sdk as { hasCapability?: (c: string) => boolean }).hasCapability?.(c);

export default definePlugin({
  id: 'prices',
  name: L('Prices', 'Precios', 'Preise', '价格', '價格'),
  version: VERSION,
  description: L(
    'A watch on products in online shops: paste a product’s link and see its price, how it moved, its lowest in 30 and 90 days and a chart of its history, and be told when it reaches your target, drops sharply or is back in stock. Read a few times a day from the price the shop publishes in its page’s structured data (schema.org); a shop that blocks programs is said to, never got round.',
    'Vigila productos de tiendas online: pega el enlace de un producto y verás su precio, cómo se ha movido, su mínimo de 30 y 90 días y una gráfica de su historial, con avisos cuando llegue a tu precio objetivo, baje mucho o vuelva a haber existencias. Se lee unas pocas veces al día del precio que la tienda publica en los datos estructurados de su página (schema.org); si una tienda bloquea los programas, se dice, nunca se esquiva.',
    'Behält Produkte in Onlineshops im Blick: Füge den Link eines Produkts ein und sieh seinen Preis, wie er sich bewegt hat, das Tief der letzten 30 und 90 Tage und ein Diagramm seines Verlaufs; du wirst benachrichtigt, wenn er dein Ziel erreicht, stark fällt oder das Produkt wieder vorrätig ist. Ein paar Mal am Tag aus dem Preis gelesen, den der Shop in den strukturierten Daten seiner Seite veröffentlicht (schema.org); ein Shop, der Programme blockiert, wird als solcher genannt, nie umgangen.',
    '关注网店商品的价格：粘贴商品链接，即可看到价格、涨跌、30 天和 90 天最低价以及价格历史图表；价格达到目标、大幅下降或恢复有货时提醒你。每天从商店在页面结构化数据（schema.org）中公布的价格读取几次；如果商店阻止程序读取，会如实说明，绝不绕过。',
    '關注網店商品的價格：貼上商品連結，即可看到價格、漲跌、30 天和 90 天最低價以及價格歷史圖表；價格達到目標、大幅下降或恢復有貨時提醒你。每天從商店在頁面結構化資料（schema.org）中公布的價格讀取幾次；如果商店阻擋程式讀取，會如實說明，絕不繞過。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-prices#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-prices',
  icon: 'tag',
  sdk: '^0.2.0',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  // The product pages the user pastes, and nothing else (never the local network: see net.ts).
  permissions: { network: ['user'] },
  resources: {
    memoryMb: 40,
    cpu: 'low',
    note: L(
      'About 20 MB painting; a little more while it reads a shop’s page (up to a few MB each, one at a time per shop).',
      'Unos 20 MB al pintar; algo más mientras lee la página de una tienda (hasta unos pocos MB cada una, de una en una por tienda).',
      'Etwa 20 MB beim Zeichnen; etwas mehr, während es die Seite eines Shops liest (bis zu ein paar MB, pro Shop eine nach der anderen).',
      '绘制时约 20 MB；读取商店页面时会稍多一些（每页最多几 MB，每家商店一次一页）。',
      '繪製時約 20 MB；讀取商店頁面時會稍多一些（每頁最多幾 MB，每家商店一次一頁）。',
    ),
  },
  widgets: [product, list],
  sources: [products],
  jobs: can('jobs') ? [checkJob] : [],
  templates: [
    {
      id: 'prices',
      name: L('Prices', 'Precios', 'Preise', '价格', '價格'),
      icon: 'tag',
      wide: [
        { x: 0, y: 0, w: 0.5, h: 1, widgets: ['product'] },
        { x: 0.5, y: 0, w: 0.5, h: 1, widgets: ['list'] },
      ],
      square: [
        { x: 0, y: 0, w: 1, h: 0.5, widgets: ['product'] },
        { x: 0, y: 0.5, w: 1, h: 0.5, widgets: ['list'] },
      ],
    },
  ],
});
