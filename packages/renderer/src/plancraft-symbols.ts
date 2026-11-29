/**
 * Brochure & CAD Architectural Furniture Symbols (Stage J Overhaul).
 * Crisp high-contrast architectural CAD linework (#334155) + warm fills (#FFFFFF / #F8FAFC)
 * with complete Living, Dining, Bedroom, Kitchen, Utility, Bath & Balcony fixtures.
 */

export interface PlancraftSymbolDefinition {
  readonly viewBox: string;
  readonly viewBoxWidth: number;
  readonly viewBoxHeight: number;
  readonly inner: string;
}

const S = '#334155';
const SD = '#1e293b';
const F1 = '#ffffff';
const F2 = '#f1f5f9';
const F3 = '#e2e8f0';

export const PLANCRAFT_SVG_SYMBOLS: Record<string, PlancraftSymbolDefinition> = {
  bathtub: {
    viewBox: '0 0 700 1700',
    viewBoxWidth: 700,
    viewBoxHeight: 1700,
    inner: `<rect x="0" y="0" width="700" height="1700" rx="60" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <rect x="65" y="75" width="570" height="1550" rx="55" fill="${F2}" stroke="${S}" stroke-width="12"/>
  <circle cx="350" cy="1480" r="32" fill="${F3}" stroke="${S}" stroke-width="8"/>
  <circle cx="350" cy="140" r="32" fill="${S}"/>`,
  },
  bed: {
    viewBox: '0 0 1400 2000',
    viewBoxWidth: 1400,
    viewBoxHeight: 2000,
    inner: `<rect x="0" y="0" width="1400" height="2000" rx="28" fill="${F1}" stroke="${S}" stroke-width="20"/>
  <rect x="0" y="0" width="1400" height="145" rx="18" fill="${F3}" stroke="${S}" stroke-width="20"/>
  <rect x="95" y="210" width="550" height="350" rx="55" fill="${F2}" stroke="${S}" stroke-width="14"/>
  <rect x="755" y="210" width="550" height="350" rx="55" fill="${F2}" stroke="${S}" stroke-width="14"/>
  <path d="M 30 680 L 1370 680 L 1370 1970 L 30 1970 Z" fill="#f8fafc" stroke="${S}" stroke-width="12"/>
  <path d="M 30 680 Q 340 830 700 720 T 1370 700" fill="none" stroke="${S}" stroke-width="14"/>`,
  },
  bookshelf: {
    viewBox: '0 0 800 350',
    viewBoxWidth: 800,
    viewBoxHeight: 350,
    inner: `<rect x="0" y="0" width="800" height="350" fill="${F1}" stroke="${S}" stroke-width="14"/>
  <line x1="0" y1="175" x2="800" y2="175" stroke="${S}" stroke-width="10"/>
  <line x1="400" y1="0" x2="400" y2="350" stroke="${S}" stroke-width="10"/>`,
  },
  car: {
    viewBox: '0 0 1800 4200',
    viewBoxWidth: 1800,
    viewBoxHeight: 4200,
    inner: `<rect x="0" y="0" width="1800" height="4200" rx="300" fill="${F2}" stroke="${SD}" stroke-width="22"/>
  <rect x="160" y="650" width="1480" height="520" rx="60" fill="${F3}" stroke="${S}" stroke-width="14"/>
  <rect x="200" y="3050" width="1400" height="420" rx="50" fill="${F3}" stroke="${S}" stroke-width="14"/>`,
  },
  chair: {
    viewBox: '0 0 450 450',
    viewBoxWidth: 450,
    viewBoxHeight: 450,
    inner: `<rect x="35" y="95" width="380" height="335" rx="45" fill="${F1}" stroke="${S}" stroke-width="14"/>
  <path d="M 55 95 C 55 15 395 15 395 95 Z" fill="${F3}" stroke="${S}" stroke-width="14"/>`,
  },
  patio_chair: {
    viewBox: '0 0 550 550',
    viewBoxWidth: 550,
    viewBoxHeight: 550,
    inner: `<circle cx="275" cy="295" r="215" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <path d="M 75 265 A 210 210 0 0 1 475 265" fill="none" stroke="${SD}" stroke-width="28" stroke-linecap="round"/>`,
  },
  bistro_table: {
    viewBox: '0 0 700 700',
    viewBoxWidth: 700,
    viewBoxHeight: 700,
    inner: `<circle cx="350" cy="350" r="320" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <circle cx="350" cy="350" r="245" fill="none" stroke="${S}" stroke-width="8" stroke-dasharray="20,16"/>
  <circle cx="350" cy="350" r="50" fill="${F3}" stroke="${S}" stroke-width="10"/>`,
  },
  coffee_table: {
    viewBox: '0 0 1200 600',
    viewBoxWidth: 1200,
    viewBoxHeight: 600,
    inner: `<rect x="0" y="0" width="1200" height="600" rx="48" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <rect x="90" y="90" width="1020" height="420" rx="28" fill="none" stroke="${S}" stroke-width="8"/>`,
  },
  conference_table: {
    viewBox: '0 0 2400 1200',
    viewBoxWidth: 2400,
    viewBoxHeight: 1200,
    inner: `<rect x="0" y="0" width="2400" height="1200" rx="100" fill="${F1}" stroke="${S}" stroke-width="18"/>`,
  },
  counter: {
    viewBox: '0 0 3000 600',
    viewBoxWidth: 3000,
    viewBoxHeight: 600,
    inner: `<rect x="0" y="0" width="3000" height="600" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <rect x="220" y="90" width="760" height="420" rx="30" fill="${F2}" stroke="${S}" stroke-width="12"/>
  <circle cx="420" cy="210" r="68" fill="none" stroke="${SD}" stroke-width="12"/>
  <circle cx="780" cy="210" r="68" fill="none" stroke="${SD}" stroke-width="12"/>
  <circle cx="420" cy="395" r="55" fill="none" stroke="${SD}" stroke-width="12"/>
  <circle cx="780" cy="395" r="55" fill="none" stroke="${SD}" stroke-width="12"/>
  <rect x="1950" y="100" width="680" height="400" rx="35" fill="${F2}" stroke="${S}" stroke-width="12"/>
  <rect x="2000" y="140" width="580" height="320" rx="22" fill="${F1}" stroke="${S}" stroke-width="8"/>
  <circle cx="2290" cy="300" r="24" fill="${SD}"/>`,
  },
  desk: {
    viewBox: '0 0 1200 600',
    viewBoxWidth: 1200,
    viewBoxHeight: 600,
    inner: `<rect x="0" y="0" width="1200" height="600" rx="18" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <rect x="780" y="55" width="365" height="490" fill="${F2}" stroke="${S}" stroke-width="10"/>
  <rect x="280" y="130" width="360" height="220" rx="14" fill="${F3}" stroke="${S}" stroke-width="10"/>`,
  },
  executive_desk: {
    viewBox: '0 0 1800 900',
    viewBoxWidth: 1800,
    viewBoxHeight: 900,
    inner: `<rect x="0" y="0" width="1800" height="900" rx="24" fill="${F1}" stroke="${S}" stroke-width="18"/>`,
  },
  filing_cabinet: {
    viewBox: '0 0 400 600',
    viewBoxWidth: 400,
    viewBoxHeight: 600,
    inner: `<rect x="0" y="0" width="400" height="600" fill="${F1}" stroke="${S}" stroke-width="14"/>`,
  },
  floor_lamp: {
    viewBox: '0 0 300 300',
    viewBoxWidth: 300,
    viewBoxHeight: 300,
    inner: `<circle cx="150" cy="150" r="130" fill="${F1}" stroke="${S}" stroke-width="14"/>
  <circle cx="150" cy="150" r="65" fill="#fef08a" stroke="${S}" stroke-width="10"/>`,
  },
  indoor_plant: {
    viewBox: '0 0 450 450',
    viewBoxWidth: 450,
    viewBoxHeight: 450,
    inner: `<circle cx="225" cy="225" r="195" fill="#dcfce7" stroke="#15803d" stroke-width="14"/>
  <circle cx="225" cy="225" r="115" fill="#86efac" stroke="#166534" stroke-width="10"/>
  <path d="M 225 40 L 250 185 L 395 150 L 265 235 L 350 380 L 225 265 L 100 380 L 185 235 L 55 150 L 200 185 Z" fill="#22c55e" fill-opacity="0.7" stroke="#166534" stroke-width="10"/>`,
  },
  area_rug: {
    viewBox: '0 0 2400 1600',
    viewBoxWidth: 2400,
    viewBoxHeight: 1600,
    inner: `<rect x="0" y="0" width="2400" height="1600" rx="24" fill="#f5efe6" fill-opacity="0.55" stroke="#94a3b8" stroke-width="16" stroke-dasharray="32,18"/>
  <rect x="110" y="110" width="2180" height="1380" rx="16" fill="none" stroke="#cbd5e1" stroke-width="10"/>`,
  },
  fridge: {
    viewBox: '0 0 700 700',
    viewBoxWidth: 700,
    viewBoxHeight: 700,
    inner: `<rect x="0" y="0" width="700" height="700" rx="30" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <line x1="0" y1="220" x2="700" y2="220" stroke="${S}" stroke-width="12"/>
  <line x1="590" y1="75" x2="590" y2="175" stroke="${SD}" stroke-width="14" stroke-linecap="round"/>
  <line x1="590" y1="275" x2="590" y2="440" stroke="${SD}" stroke-width="14" stroke-linecap="round"/>`,
  },
  washing_machine: {
    viewBox: '0 0 600 600',
    viewBoxWidth: 600,
    viewBoxHeight: 600,
    inner: `<rect x="0" y="0" width="600" height="600" rx="24" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <line x1="0" y1="130" x2="600" y2="130" stroke="${S}" stroke-width="10"/>
  <circle cx="300" cy="365" r="165" fill="${F2}" stroke="${S}" stroke-width="14"/>
  <circle cx="300" cy="365" r="105" fill="#e0f2fe" stroke="${S}" stroke-width="10"/>
  <circle cx="110" cy="65" r="24" fill="${S}"/>
  <circle cx="480" cy="65" r="20" fill="${S}"/>`,
  },
  l_sofa: {
    viewBox: '0 0 2400 2000',
    viewBoxWidth: 2400,
    viewBoxHeight: 2000,
    inner: `<path d="M 0 0 H 2400 V 2000 H 1480 V 920 H 0 Z" fill="${F1}" stroke="${S}" stroke-width="22" stroke-linejoin="round"/>
  <rect x="0" y="0" width="2400" height="220" rx="24" fill="${F3}" stroke="${S}" stroke-width="18"/>
  <rect x="2180" y="220" width="220" height="1780" rx="24" fill="${F3}" stroke="${S}" stroke-width="18"/>
  <line x1="740" y1="220" x2="740" y2="920" stroke="${S}" stroke-width="12"/>
  <line x1="1480" y1="220" x2="1480" y2="920" stroke="${S}" stroke-width="12"/>
  <line x1="1480" y1="1460" x2="2180" y2="1460" stroke="${S}" stroke-width="12"/>`,
  },
  office_chair: {
    viewBox: '0 0 550 550',
    viewBoxWidth: 550,
    viewBoxHeight: 550,
    inner: `<circle cx="275" cy="295" r="215" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <rect x="75" y="0" width="400" height="140" rx="40" fill="${F3}" stroke="${S}" stroke-width="16"/>`,
  },
  oven: {
    viewBox: '0 0 600 600',
    viewBoxWidth: 600,
    viewBoxHeight: 600,
    inner: `<rect x="0" y="0" width="600" height="600" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <rect x="45" y="110" width="510" height="445" fill="${F2}" stroke="${S}" stroke-width="12"/>`,
  },
  round_table: {
    viewBox: '0 0 1000 1000',
    viewBoxWidth: 1000,
    viewBoxHeight: 1000,
    inner: `<circle cx="500" cy="500" r="475" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <circle cx="500" cy="500" r="75" fill="${F3}" stroke="${S}" stroke-width="10"/>`,
  },
  sectional_sofa: {
    viewBox: '0 0 3000 2200',
    viewBoxWidth: 3000,
    viewBoxHeight: 2200,
    inner: `<path d="M 0 0 H 3000 V 1020 H 1220 V 2200 H 0 Z" fill="${F1}" stroke="${S}" stroke-width="24" stroke-linejoin="round"/>
  <rect x="0" y="0" width="3000" height="230" rx="28" fill="${F3}" stroke="${S}" stroke-width="18"/>
  <rect x="0" y="230" width="230" height="1970" rx="28" fill="${F3}" stroke="${S}" stroke-width="18"/>
  <rect x="2780" y="230" width="220" height="790" rx="24" fill="${F3}" stroke="${S}" stroke-width="16"/>
  <line x1="1220" y1="230" x2="1220" y2="1020" stroke="${S}" stroke-width="14"/>
  <line x1="2000" y1="230" x2="2000" y2="1020" stroke="${S}" stroke-width="14"/>
  <line x1="230" y1="1600" x2="1220" y2="1600" stroke="${S}" stroke-width="14"/>`,
  },
  shower: {
    viewBox: '0 0 900 900',
    viewBoxWidth: 900,
    viewBoxHeight: 900,
    inner: `<rect x="0" y="0" width="900" height="900" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <line x1="0" y1="0" x2="900" y2="900" stroke="${S}" stroke-width="8" stroke-dasharray="18,14"/>
  <line x1="900" y1="0" x2="0" y2="900" stroke="${S}" stroke-width="8" stroke-dasharray="18,14"/>
  <circle cx="450" cy="450" r="55" fill="${F3}" stroke="${S}" stroke-width="12"/>`,
  },
  sink: {
    viewBox: '0 0 500 400',
    viewBoxWidth: 500,
    viewBoxHeight: 400,
    inner: `<rect x="0" y="0" width="500" height="400" rx="28" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <ellipse cx="250" cy="220" rx="165" ry="125" fill="${F2}" stroke="${S}" stroke-width="12"/>
  <circle cx="250" cy="240" r="22" fill="${SD}"/>
  <circle cx="250" cy="58" r="24" fill="${SD}"/>`,
  },
  sofa: {
    viewBox: '0 0 2000 900',
    viewBoxWidth: 2000,
    viewBoxHeight: 900,
    inner: `<rect x="0" y="0" width="2000" height="900" rx="45" fill="${F1}" stroke="${S}" stroke-width="20"/>
  <rect x="0" y="0" width="2000" height="210" rx="35" fill="${F3}" stroke="${S}" stroke-width="18"/>
  <rect x="0" y="210" width="160" height="690" rx="25" fill="${F3}" stroke="${S}" stroke-width="16"/>
  <rect x="1840" y="210" width="160" height="690" rx="25" fill="${F3}" stroke="${S}" stroke-width="16"/>
  <line x1="680" y1="210" x2="680" y2="900" stroke="${S}" stroke-width="12"/>
  <line x1="1320" y1="210" x2="1320" y2="900" stroke="${S}" stroke-width="12"/>`,
  },
  spiral_staircase: {
    viewBox: '0 0 1500 1500',
    viewBoxWidth: 1500,
    viewBoxHeight: 1500,
    inner: `<circle cx="750" cy="750" r="720" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <circle cx="750" cy="750" r="75" fill="${F3}" stroke="${S}" stroke-width="14"/>`,
  },
  staircase: {
    viewBox: '0 0 900 2500',
    viewBoxWidth: 900,
    viewBoxHeight: 2500,
    inner: `<rect x="0" y="0" width="900" height="2500" fill="${F1}" stroke="${S}" stroke-width="18"/>`,
  },
  stove: {
    viewBox: '0 0 600 600',
    viewBoxWidth: 600,
    viewBoxHeight: 600,
    inner: `<rect x="0" y="0" width="600" height="600" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <circle cx="180" cy="180" r="85" fill="none" stroke="${SD}" stroke-width="14"/>
  <circle cx="420" cy="180" r="85" fill="none" stroke="${SD}" stroke-width="14"/>
  <circle cx="180" cy="420" r="85" fill="none" stroke="${SD}" stroke-width="14"/>
  <circle cx="420" cy="420" r="85" fill="none" stroke="${SD}" stroke-width="14"/>`,
  },
  table: {
    viewBox: '0 0 1200 800',
    viewBoxWidth: 1200,
    viewBoxHeight: 800,
    inner: `<rect x="0" y="0" width="1200" height="800" rx="35" fill="${F1}" stroke="${S}" stroke-width="18"/>`,
  },
  toilet: {
    viewBox: '0 0 400 700',
    viewBoxWidth: 400,
    viewBoxHeight: 700,
    inner: `<rect x="40" y="0" width="320" height="190" rx="32" fill="${F3}" stroke="${S}" stroke-width="16"/>
  <ellipse cx="200" cy="455" rx="175" ry="225" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <ellipse cx="200" cy="480" rx="115" ry="155" fill="${F2}" stroke="${S}" stroke-width="10"/>`,
  },
  tv_console: {
    viewBox: '0 0 1800 450',
    viewBoxWidth: 1800,
    viewBoxHeight: 450,
    inner: `<rect x="0" y="0" width="1800" height="450" rx="18" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <rect x="280" y="95" width="1240" height="80" rx="20" fill="${SD}"/>
  <line x1="600" y1="0" x2="600" y2="450" stroke="${S}" stroke-width="10"/>
  <line x1="1200" y1="0" x2="1200" y2="450" stroke="${S}" stroke-width="10"/>`,
  },
  wardrobe: {
    viewBox: '0 0 1000 500',
    viewBoxWidth: 1000,
    viewBoxHeight: 500,
    inner: `<rect x="0" y="0" width="1000" height="500" fill="${F1}" stroke="${S}" stroke-width="18"/>
  <line x1="0" y1="0" x2="1000" y2="500" stroke="${S}" stroke-width="12"/>
  <line x1="1000" y1="0" x2="0" y2="500" stroke="${S}" stroke-width="12"/>
  <line x1="500" y1="0" x2="500" y2="500" stroke="${S}" stroke-width="14"/>`,
  },
  whiteboard: {
    viewBox: '0 0 1800 100',
    viewBoxWidth: 1800,
    viewBoxHeight: 100,
    inner: `<rect x="0" y="0" width="1800" height="100" fill="${F1}" stroke="${S}" stroke-width="14"/>`,
  },
  ceiling_fan: {
    viewBox: '0 0 1200 1200',
    viewBoxWidth: 1200,
    viewBoxHeight: 1200,
    inner: `<circle cx="600" cy="600" r="570" fill="none" stroke="#94a3b8" stroke-width="12" stroke-dasharray="28,20"/>
  <g stroke="#475569" stroke-width="14" fill="#e2e8f0">
    <path d="M 570 480 C 560 300 540 100 600 60 C 660 100 640 300 630 480 Z" />
    <path d="M 570 480 C 560 300 540 100 600 60 C 660 100 640 300 630 480 Z" transform="rotate(120 600 600)"/>
    <path d="M 570 480 C 560 300 540 100 600 60 C 660 100 640 300 630 480 Z" transform="rotate(240 600 600)"/>
  </g>
  <circle cx="600" cy="600" r="135" fill="#cbd5e1" stroke="${S}" stroke-width="16"/>`,
  },
  downlight: {
    viewBox: '0 0 300 300',
    viewBoxWidth: 300,
    viewBoxHeight: 300,
    inner: `<circle cx="150" cy="150" r="125" fill="#fef9c3" stroke="#eab308" stroke-width="14"/>
  <circle cx="150" cy="150" r="65" fill="#fef08a" stroke="#ca8a04" stroke-width="10"/>`,
  },
  nightstand: {
    viewBox: '0 0 500 450',
    viewBoxWidth: 500,
    viewBoxHeight: 450,
    inner: `<rect x="0" y="0" width="500" height="450" rx="28" fill="${F1}" stroke="${S}" stroke-width="16"/>
  <circle cx="250" cy="225" r="95" fill="#fef9c3" stroke="${S}" stroke-width="10"/>
  <circle cx="250" cy="225" r="32" fill="${F3}" stroke="${S}" stroke-width="8"/>`,
  },
};

function diningSetSymbol(seats: 4 | 6): PlancraftSymbolDefinition {
  const tableWidth = seats === 6 ? 1800 : 1200;
  const tableDepth = seats === 6 ? 950 : 850;
  const width = seats === 6 ? 2720 : tableWidth;
  const depth = seats === 6 ? 1870 : 1750;
  const chair = PLANCRAFT_SVG_SYMBOLS.chair!;
  const table = PLANCRAFT_SVG_SYMBOLS.table!;
  const chairOffset = seats === 6 ? 450 : 300;
  const chairDepth = depth / 2 - 210;
  const chairs = [
    [-chairOffset, -chairDepth, 0], [chairOffset, -chairDepth, 0],
    [-chairOffset, chairDepth, 180], [chairOffset, chairDepth, 180],
  ];
  if (seats === 6) chairs.push([-1150, 0, -90], [1150, 0, 90]);
  const tabletop = `<g transform="translate(${-tableWidth / 2} ${-tableDepth / 2}) scale(${tableWidth / table.viewBoxWidth} ${tableDepth / table.viewBoxHeight})">${table.inner}</g>`;
  const seating = chairs.map(([x, y, angle]) =>
    `<g transform="translate(${x} ${y}) rotate(${angle}) scale(0.93333) translate(-225 -225)">${chair.inner}</g>`).join('');
  return {
    viewBox: `0 0 ${width} ${depth}`,
    viewBoxWidth: width,
    viewBoxHeight: depth,
    inner: `<g transform="translate(${width / 2} ${depth / 2})">${seating}${tabletop}</g>`,
  };
}

PLANCRAFT_SVG_SYMBOLS.dining_table_4 = diningSetSymbol(4);
PLANCRAFT_SVG_SYMBOLS.dining_table_6 = diningSetSymbol(6);
