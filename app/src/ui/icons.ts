// Shared 24 px line icons for the viewer controls and room picker.
const paths = {
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
  back: 'M9 5l-7 7 7 7M3 12h12c4 0 6 2 6 6',
  pan: 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
  cabinet: 'M4 3h16v17H4ZM4 11h16M12 11v9M10 7h4M9 14v2m6-2v2M6 20v1m12-1v1',
  home: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  cube: 'M12 2 2.8 7v10L12 22l9.2-5V7L12 2Zm0 20V12L2.8 7M12 12l9.2-5',
  plan: 'M3 3h18v18H3ZM12 3v7h3m6 0h-2M3 14h5v3m0 4v-1',
  tag: 'M3 4a1 1 0 0 1 1-1h7l10 10-8 8L3 11V4Zm5 3a1 1 0 1 0 0 2 1 1 0 1 0 0-2Z',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  fit: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M12 8l4 4-4 4-4-4z',
  wall: 'M3 20V8l9-5 9 5v12l-9-5-9 5ZM12 3v12',
  focus: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  close: 'M6 6l12 12M6 18 18 6',
  edit: 'M14 5 19 10M3 21l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L4 16ZM13 21h8',
  layers: 'M2 7l10-5 10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5',
  archive: 'M3 7h18v14H3ZM2 3h20v4H2Zm7 9h6',
  entry: 'M3 21h18M6 21V3h12v18m-4-9h1',
  living: 'M5 11V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v4M4 18h16a2 2 0 0 0 2-2v-4a2 2 0 0 0-4 0v2H6v-2a2 2 0 0 0-4 0v4a2 2 0 0 0 2 2Zm1 0v2m14-2v2',
  kitchen: 'M4 11h16v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3ZM2 14h2m16 0h2M3 8h18m-11 0V6h4v2M7 4V2m10 2V2',
  master_bedroom: 'M3 18v2m18-2v2M2 18v-5a1 1 0 0 1 1-1h18a1 1 0 0 1 1 1v5ZM4 12V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6M7 12V9h4v3m2 0V9h4v3',
  bedroom_b: 'M3 5v15m18 0v-8a2 2 0 0 0-2-2h-8v5M3 15h18M6 9h2v3H6z',
  study: 'M3 13h18m-16 0v8m14-8v8M7 13l3-5m-4-1 3-4 4 4-3 3Zm8 3h5m-5-3h5',
  bath_main: 'M2 12h20m-18 0 1 5a3 3 0 0 0 3 2h8a3 3 0 0 0 3-2l1-5M7 19l-1 2m11-2 1 2M5 12V6a3 3 0 0 1 6 0m-2 1h4',
  bath_second_wet: 'M4 21V7a4 4 0 0 1 8 0m-4 5h8a4 4 0 0 0-8 0Zm2 3v1m4-1v1m-6 3v1m4-1v1m4-1v1',
  bath_second_dry: 'M3 12h18l-1 2a6 6 0 0 1-6 4h-4a6 6 0 0 1-6-4ZM8 21h8m-4-3v3m0-9V6a3 3 0 0 1 6 0m-1 1h2',
  balcony_living: 'M12 17C5 17 3 13 3 8c5 0 9 3 9 9Zm0-3c0-7 4-10 9-11 0 6-2 11-9 11ZM5 21h14m-7 0v-7'
};

export function icon(name: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'symbol');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[name as keyof typeof paths] ?? paths.home);
  svg.append(path);
  return svg;
}
