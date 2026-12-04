/**
 * The shops the tests read a real product page of (recorded with
 * scripts/capture-fixtures.ts into <id>.html), and what the reader made of
 * each when it was recorded. Prices change: the tests check that the reader
 * finds one where the page has one, and says why where it hasn't.
 */
export interface Shop {
  id: string;
  name: string;
  url: string;
}

export const SHOPS: Shop[] = [
  { id: 'pccomponentes', name: 'PcComponentes', url: 'https://www.pccomponentes.com/auriculares-sony-inalambricos-bluetooth-52-con-cancelacion-activa-de-ruido-hi-res-rosas' },
  { id: 'mediamarkt', name: 'MediaMarkt', url: 'https://www.mediamarkt.es/es/product/_auriculares-inalambricos-sony-wh1000xm5sace7-circumaurales-bluetooth-negro-162758666.html' },
  { id: 'elcorteingles', name: 'El Corte Inglés', url: 'https://www.elcorteingles.es/electronica/A53023690-4548736132580-pr-sony-wh-1000xm5-bluetooth-auriculares-de-diadema-cancelacion-de-ruido-30-horas-de-bateria-microfono-para-ios-android-y-pc-negro/' },
  { id: 'fnac', name: 'Fnac', url: 'https://www.fnac.es/Auriculares-Noise-Cancelling-Sony-WH-1000XM5S-Negro-Auriculares-Auriculares-Bluetooth/a9349161' },
  { id: 'decathlon', name: 'Decathlon', url: 'https://www.decathlon.es/es/p/zapatillas-de-running-hombre-kiprun-kd500-2-negro/_/R-p-326068' },
  { id: 'ikea', name: 'IKEA', url: 'https://www.ikea.com/es/es/p/kallax-estanteria-blanco-80275887/' },
  { id: 'leroymerlin', name: 'Leroy Merlin', url: 'https://www.leroymerlin.es/productos/taladro-percutor-bosch-easyimpact-630-w-maletin-33-accesorios-85307000.html' },
  { id: 'zalando', name: 'Zalando', url: 'https://www.zalando.es/adidas-originals-samba-og-unisex-zapatillas-core-blackfootwear-white-ad116d1s8-q11.html' },
  { id: 'amazon', name: 'Amazon', url: 'https://www.amazon.es/dp/B09Y2MYL5C' },
];
