// 28x28 stroke icons in the style of TradingView's drawing toolbar.
const svg = (body, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;
const dot = (x, y, r = 2) => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--icon-bg, #1e222d)"/>`;

export const ICONS = {
  // cursors
  cross: svg('<path d="M14 4v7M14 17v7M4 14h7M17 14h7"/>'),
  dot: svg('<circle cx="14" cy="14" r="2.6" fill="currentColor" stroke="none"/>'),
  arrowcursor: svg('<path d="M9 5.5l11 8.2-5 1.2-2.6 5.2z"/><path d="M14.6 15l4.2 5.6"/>'),
  // lines
  trend: svg(`<path d="M8 20L20 8"/>${dot(8, 20)}${dot(20, 8)}`),
  ray: svg(`<path d="M7 20L23 6"/>${dot(7, 20)}${dot(15, 13)}`),
  extended: svg(`<path d="M4 23L24 5"/>${dot(10, 17.6)}${dot(18, 10.4)}`),
  hline: svg(`<path d="M4 14h20"/>${dot(14, 14)}`),
  hray: svg(`<path d="M7 14h17"/>${dot(7, 14)}`),
  crossline: svg('<path d="M4 14h20M14 4v20"/><circle cx="14" cy="14" r="2" fill="var(--icon-bg, #1e222d)"/>'),
  vline: svg(`<path d="M14 4v20"/>${dot(14, 14)}`),
  channel: svg(`<path d="M5 17L19 5M9 23L23 11"/>${dot(5, 17)}${dot(19, 5)}${dot(9, 23)}`),
  // fib
  fib: svg('<path d="M4 7h20M4 12h20M4 17h20M4 22h20"/><path d="M8 22L20 7" stroke-dasharray="2 2"/>'),
  // patterns
  xabcd: svg(`<path d="M5 20l4-11 6 8 3-9 5 10"/><path d="M9 9l6 8M15 17l-6-8" opacity="0"/>${dot(5, 20)}${dot(9, 9)}${dot(15, 17)}${dot(18, 8)}${dot(23, 18)}`),
  abcd: svg(`<path d="M5 20l7-12 6 11 5-12"/>${dot(5, 20)}${dot(12, 8)}${dot(18, 19)}${dot(23, 7)}`),
  hs: svg(`<path d="M3 19l4-6 4 5 3-11 3 11 4-5 4 6"/><path d="M3 19h22" stroke-dasharray="2 2"/>`),
  // forecasting
  long: svg('<rect x="5" y="5" width="18" height="9" fill="currentColor" fill-opacity=".18"/><rect x="5" y="14" width="18" height="9" fill="currentColor" fill-opacity=".08"/><path d="M5 14h18"/>'),
  short: svg('<rect x="5" y="5" width="18" height="9" fill="currentColor" fill-opacity=".08"/><rect x="5" y="14" width="18" height="9" fill="currentColor" fill-opacity=".18"/><path d="M5 14h18"/>'),
  measure: svg('<rect x="3" y="10" width="22" height="8" rx="1" transform="rotate(-45 14 14)"/><path d="M8.5 15.2l2 2M11.3 12.4l1.2 1.2M14 9.7l2 2M16.8 6.9l1.2 1.2" transform="translate(0 0)"/>'),
  // brushes
  brush: svg('<path d="M20 5l3 3-9.5 9.5-3-3z"/><path d="M10.5 14.5c-2.5.5-3 2.5-3.3 4.4-.2 1.3-1.2 2-2.2 2.4 3 1.3 7.7 1 8.6-3.3"/>'),
  highlighter: svg('<path d="M17 5l6 6-9 9-6-6z"/><path d="M8 14l-3 6 3 1.5 1-2.5"/><path d="M5 23h18" stroke-width="2.2" opacity=".55"/>'),
  // arrows
  arrowmarker: svg('<path d="M5 23l12-12"/><path d="M13 5h10v10l-3.5-3.5L16 15 13 12l3.5-3.5z" fill="currentColor" fill-opacity=".2"/>'),
  arrow: svg(`<path d="M6 22L22 6"/><path d="M14 6h8v8"/>`),
  arrowup: svg('<path d="M14 5l8 9h-5v9h-6v-9H6z"/>'),
  arrowdown: svg('<path d="M14 23l8-9h-5V5h-6v9H6z"/>'),
  // shapes
  rect: svg('<rect x="5" y="7" width="18" height="14"/><path d="M5 7h0M23 7h0M5 21h0M23 21h0" stroke-width="3.2"/>'),
  rrect: svg('<path d="M4 15l13-9 7 5-13 9z"/>'),
  path: svg(`<path d="M5 21l6-9 5 5 7-10"/><path d="M18 7h5v5"/>`),
  circle: svg('<circle cx="14" cy="14" r="9"/><circle cx="14" cy="14" r="1" fill="currentColor"/>'),
  ellipse: svg('<ellipse cx="14" cy="14" rx="10" ry="6.5"/>'),
  polyline: svg(`<path d="M5 20l5-11 6 6 7-9"/>${dot(5, 20)}${dot(10, 9)}${dot(16, 15)}${dot(23, 6)}`),
  triangle: svg('<path d="M14 5l10 17H4z"/>'),
  arc: svg(`<path d="M5 21C5 11 13 5 23 7"/>${dot(5, 21)}${dot(23, 7)}`),
  curve: svg(`<path d="M5 21C9 7 19 7 23 21"/>${dot(5, 21)}${dot(23, 21)}`),
  dcurve: svg(`<path d="M5 21C5 7 14 21 14 14S23 21 23 7"/>${dot(5, 21)}${dot(23, 7)}`),
  // annotation
  text: svg('<path d="M7 7h14M14 7v15M11 22h6"/>'),
  note: svg('<path d="M5 6h18v12H14l-5 4v-4H5z"/>'),
  label: svg('<path d="M4 14l5-5h15v10H9z"/><circle cx="9.5" cy="14" r="1.2" fill="currentColor" stroke="none"/>'),
  emoji: svg('<circle cx="14" cy="14" r="9.5"/><circle cx="10.6" cy="11.8" r="1.1" fill="currentColor" stroke="none"/><circle cx="17.4" cy="11.8" r="1.1" fill="currentColor" stroke="none"/><path d="M9.5 16.3c1.2 2.6 7.8 2.6 9 0"/>'),
  // utility
  zoom: svg('<circle cx="12" cy="12" r="6.5"/><path d="M17 17l6 6M12 9v6M9 12h6"/>'),
  magnet: svg('<path d="M8 6v8a6 6 0 0 0 12 0V6h-4v8a2 2 0 0 1-4 0V6z"/><path d="M8 9.5h4M16 9.5h4"/>'),
  keep: svg('<path d="M17 6l5 5-10 10-6 1 1-6z"/><path d="M15 8l5 5"/><rect x="17" y="17" width="7" height="5.5" rx="1" fill="var(--icon-bg, #1e222d)"/><path d="M18.7 17v-1.5a1.8 1.8 0 0 1 3.6 0V17"/>'),
  lock: svg('<rect x="6.5" y="13" width="15" height="10" rx="1.5"/><path d="M9.5 13V9.5a4.5 4.5 0 0 1 9 0V13"/>'),
  unlock: svg('<rect x="6.5" y="13" width="15" height="10" rx="1.5"/><path d="M9.5 13V9.5a4.5 4.5 0 0 1 8.7-1.6"/>'),
  eye: svg('<path d="M3 14c2.5-4.5 6.3-7 11-7s8.5 2.5 11 7c-2.5 4.5-6.3 7-11 7S5.500 18.500 3 14z"/><circle cx="14" cy="14" r="3.2"/>'),
  eyeoff: svg('<path d="M3 14c2.5-4.5 6.3-7 11-7s8.5 2.5 11 7c-2.5 4.5-6.3 7-11 7S5.500 18.500 3 14z"/><circle cx="14" cy="14" r="3.2"/><path d="M5 23L23 5"/>'),
  trash: svg('<path d="M6 8h16M11 8V5.5h6V8M8 8l1 15h10l1-15M12 12v7M16 12v7"/>'),
  // flyout / floating bar glyphs
  star: svg('<path d="M14 5.5l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.900-5.400 2.900 1-6.100-4.400-4.300 6.100-.9z"/>'),
  starfill: svg('<path d="M14 5.5l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.900-5.400 2.900 1-6.100-4.400-4.300 6.100-.9z" fill="currentColor"/>'),
  help: svg('<circle cx="14" cy="14" r="8"/><path d="M11.800 11.600a2.300 2.300 0 1 1 3.200 2.100c-.7.400-1 .8-1 1.600M14 18.200v.1"/>'),
  grip: svg('<g fill="currentColor" stroke="none"><circle cx="11" cy="9" r="1.1"/><circle cx="17" cy="9" r="1.1"/><circle cx="11" cy="14" r="1.1"/><circle cx="17" cy="14" r="1.1"/><circle cx="11" cy="19" r="1.1"/><circle cx="17" cy="19" r="1.1"/></g>'),
  template: svg('<rect x="5" y="5" width="7" height="7" rx="1"/><rect x="5" y="16" width="7" height="7" rx="1"/><rect x="16" y="5" width="7" height="7" rx="1"/><path d="M19.500 16v7M16 19.500h7"/>'),
  pen: svg('<path d="M17 6l5 5-11 11-6 1 1-6z"/><path d="M15 8l5 5"/>'),
  bucket: svg('<path d="M7 14l7-8 7 7-7 7z"/><path d="M5 13l8-8M22 17c1.500 2 1.500 3.500 0 4.500s-2.500-.5 0-4.500z" /><path d="M6 14h15" opacity=".4"/>'),
  settings: svg('<path d="M14 4.500l8 4.500v10l-8 4.500-8-4.500V9z"/><circle cx="14" cy="14" r="3"/>'),
  alert: svg('<circle cx="13" cy="15" r="8"/><path d="M13 10.500V15l3 2M5 7l3-2.500M21 7l-3-2.500"/>'),
  more: svg('<g fill="currentColor" stroke="none"><circle cx="7" cy="14" r="1.500"/><circle cx="14" cy="14" r="1.500"/><circle cx="21" cy="14" r="1.500"/></g>'),
  clone: svg('<rect x="9" y="9" width="12" height="12" rx="1.500"/><path d="M6 17V7a1 1 0 0 1 1-1h10"/>'),
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="1.500"/><path d="M6 17V7a1 1 0 0 1 1-1h10"/><path d="M12.500 15h5M15 12.500v5"/>'),
  front: svg('<rect x="9" y="9" width="12" height="12" rx="1.500" fill="currentColor" fill-opacity=".25"/><path d="M6 17V7a1 1 0 0 1 1-1h10"/>'),
  back: svg('<rect x="9" y="9" width="12" height="12" rx="1.500"/><path d="M6 17V7a1 1 0 0 1 1-1h10" fill="none"/><rect x="6" y="6" width="9" height="9" rx="1" fill="currentColor" fill-opacity=".25" stroke="none"/>'),
  close: svg('<path d="M8 8l12 12M20 8L8 20"/>'),
  chevron: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10" fill="currentColor"><path d="M3 1.500l4 3.500-4 3.500z"/></svg>',
  chevdown: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.300" stroke-linecap="round"><path d="M2 3.500l3 3 3-3"/></svg>',
  edit: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.200" stroke-linecap="round" stroke-linejoin="round"><path d="M11 3l4 4-8 8-4 1 1-4z"/></svg>',
};
