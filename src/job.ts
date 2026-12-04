/**
 * `prices/check`: keeps the price history going while no widget shows it
 * (the panel off, another page, Kiosko in the background). Off until you
 * turn it on (Settings → Plugins → Prices). Once an hour it asks for the
 * products that are due, exactly as the source does: the same period, the
 * same history, the same politeness, so with a widget on screen it mostly
 * finds nothing to do. A job gets no options: it checks the list as the
 * source last saw it (saved beside the history).
 */
import { defineJob, type Localized } from '@kiosko/sdk';
import { checkDue } from './check.ts';
import { loadWatch } from './history.ts';
import { L } from './i18n.ts';

const MIN = 60_000;

export const checkJob = defineJob({
  id: 'check',
  name: L('Check prices in the background', 'Comprobar precios en segundo plano', 'Preise im Hintergrund prüfen', '在后台检查价格', '在背景檢查價格'),
  description: L(
    'Keeps each product’s price history even when no widget shows it: once an hour, reads the pages of the products that are due (at the pace you set for the source, six hours by default), and nothing else. Alerts still come from the source: with a widget, or with its switch to watch for alerts without one.',
    'Mantiene el historial de precios aunque ningún widget lo muestre: una vez por hora, lee las páginas de los productos a los que les toca (al ritmo que pongas en la fuente, cada seis horas por defecto), y nada más. Los avisos siguen saliendo de la fuente: con un widget, o con su interruptor de vigilar avisos sin widget.',
    'Führt den Preisverlauf jedes Produkts weiter, auch wenn kein Widget ihn zeigt: einmal pro Stunde liest es die Seiten der fälligen Produkte (im Takt, den du bei der Quelle einstellst, standardmäßig alle sechs Stunden), sonst nichts. Hinweise kommen weiter von der Quelle: mit einem Widget oder mit ihrem Schalter für Hinweise ohne Widget.',
    '即使没有小组件显示，也持续记录每件商品的价格历史：每小时读取一次到期商品的页面（按你在数据源中设置的频率，默认每六小时），不做其他事。提醒仍由数据源发出：需要有小组件，或打开其无小组件时也提醒的开关。',
    '即使沒有小工具顯示，也持續記錄每件商品的價格歷史：每小時讀取一次到期商品的頁面（依你在資料來源中設定的頻率，預設每六小時），不做其他事。提醒仍由資料來源發出：需要有小工具，或開啟其無小工具時也提醒的開關。',
  ),
  everyMs: 60 * MIN,
  timeoutMs: 5 * MIN,
  async run(ctx): Promise<Localized> {
    const watch = await loadWatch(ctx.dataDir);
    if (!watch || !watch.items.length)
      return L(
        'Nothing to check yet: add products in Settings → Data sources → Prices',
        'Nada que comprobar aún: añade productos en Ajustes → Fuentes de datos → Precios',
        'Noch nichts zu prüfen: füge Produkte hinzu unter Einstellungen → Datenquellen → Preise',
        '暂无可检查的商品：请在 设置 → 数据源 → 价格 中添加',
        '暫無可檢查的商品：請在 設定 → 資料來源 → 價格 中加入',
      );
    const r = await checkDue(watch.items, watch.everyMs, { dataDir: ctx.dataDir, locale: ctx.locale, signal: ctx.signal, budgetMs: ctx.timeoutMs * 0.8, log: ctx.log });
    if (!r.asked) return L('Nothing was due', 'No tocaba ninguno', 'Nichts war fällig', '没有到期的商品', '沒有到期的商品');
    const failed = r.asked - r.read;
    const read = ctx.plural(r.read, { en: { one: '{n} price read', other: '{n} prices read' }, es: { one: '{n} precio leído', other: '{n} precios leídos' }, de: { one: '{n} Preis gelesen', other: '{n} Preise gelesen' }, 'zh-Hans': { other: '读取了 {n} 个价格' }, 'zh-Hant': { other: '讀取了 {n} 個價格' } });
    if (!failed) return read;
    const bad = ctx.plural(failed, { en: { one: '{n} could not be read', other: '{n} could not be read' }, es: { one: '{n} no se pudo leer', other: '{n} no se pudieron leer' }, de: { one: '{n} nicht lesbar', other: '{n} nicht lesbar' }, 'zh-Hans': { other: '{n} 个无法读取' }, 'zh-Hant': { other: '{n} 個無法讀取' } });
    return `${read} · ${bad}`;
  },
});
