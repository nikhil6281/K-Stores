// Original product illustrations for Sri Sai Stores (no brand packs, no copied photos).
// node art.mjs -> writes gallery.html with one <svg id="..."> per picture.
import { writeFileSync } from 'node:fs';

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const reseed = (s) => { seed = s; };

const shadow = (w = 120, y = 362) => `<ellipse cx="200" cy="${y}" rx="${w}" ry="13" fill="#0b2a18" opacity=".10"/>`;
const svg = (id, body, defs = '') => `<svg id="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="22 22 356 356" width="600" height="600"><defs>${defs}</defs>${body}</svg>`;
const lg = (id, a, b, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

function sunflower(cx, cy, r) {
  let s = '';
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * 360;
    s += `<ellipse cx="${cx}" cy="${cy - r * 0.95}" rx="${r * 0.28}" ry="${r * 0.6}" fill="#f9b81b" stroke="#e39a0a" stroke-width="1.2" transform="rotate(${a} ${cx} ${cy})"/>`;
  }
  s += `<circle cx="${cx}" cy="${cy}" r="${r * 0.55}" fill="#6b3d1e"/>`;
  reseed(11);
  for (let i = 0; i < 22; i++) { const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r * 0.45; s += `<circle cx="${(cx + Math.cos(a) * d).toFixed(1)}" cy="${(cy + Math.sin(a) * d).toFixed(1)}" r="1.8" fill="#4a2810"/>`; }
  return s;
}
function peanut(cx, cy, s, rot) {
  return `<g transform="translate(${cx} ${cy}) rotate(${rot}) scale(${s})"><path d="M-14,-22 C-4,-30 10,-26 12,-14 C13,-6 6,-2 7,4 C8,10 14,14 12,24 C9,34 -8,36 -13,24 C-16,16 -9,10 -10,3 C-11,-3 -22,-12 -14,-22Z" fill="#e2b77a" stroke="#b9874a" stroke-width="2"/><path d="M-6,-16 l6,4 M-4,12 l7,3 M-2,-2 l5,2" stroke="#c99a5c" stroke-width="2" stroke-linecap="round"/></g>`;
}
function wheat(x, y, h, rot = 0, col = '#c8902e') {
  let s = `<g transform="translate(${x} ${y}) rotate(${rot})"><path d="M0,0 C2,${-h * 0.4} -1,${-h * 0.7} 0,${-h}" stroke="${col}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
  for (let i = 0; i < 6; i++) {
    const yy = -h * 0.42 - i * h * 0.1;
    s += `<ellipse cx="-7" cy="${yy}" rx="5" ry="10" fill="${col}" transform="rotate(-28 -7 ${yy})"/><ellipse cx="7" cy="${yy - 4}" rx="5" ry="10" fill="${col}" transform="rotate(28 7 ${yy - 4})"/>`;
  }
  s += `<ellipse cx="0" cy="${-h - 6}" rx="4.5" ry="10" fill="${col}"/></g>`;
  return s;
}
function grains(cx, cy, rx, ry, n, col, edge, s0 = 3) {
  reseed(s0); let s = '';
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI, d = Math.sqrt(rnd());
    const x = cx + Math.cos(a) * rx * d * (rnd() > 0.5 ? 1 : -1), y = cy - Math.sin(a) * ry * d;
    s += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="7.5" ry="2.9" fill="${col}" stroke="${edge}" stroke-width=".9" transform="rotate(${(rnd() * 180).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`;
  }
  return s;
}

// ---- Bottle (sunflower / groundnut oil) ----
function bottle(id, { oilA, oilB, label, labelEdge, cap, motif }) {
  const body = 'M178,70 L222,70 L222,96 C222,112 262,126 266,158 L266,330 C266,348 252,356 236,356 L164,356 C148,356 134,348 134,330 L134,158 C138,126 178,112 178,96 Z';
  const defs = lg(`${id}o`, oilA, oilB, 1, 0) + `<clipPath id="${id}c"><path d="${body}"/></clipPath>`;
  return svg(id, shadow(105) +
    `<path d="${body}" fill="url(#${id}o)"/>` +
    `<g clip-path="url(#${id}c)"><rect x="120" y="60" width="160" height="62" fill="#fff" opacity=".55"/><path d="M120,122 C160,116 240,128 280,120 L280,124 L120,126Z" fill="#fff" opacity=".6"/>
      <rect x="130" y="196" width="140" height="104" fill="${label}"/><rect x="130" y="196" width="140" height="7" fill="${labelEdge}"/><rect x="130" y="293" width="140" height="7" fill="${labelEdge}"/>
      <rect x="146" y="150" width="14" height="190" rx="7" fill="#fff" opacity=".32"/><rect x="246" y="160" width="6" height="170" rx="3" fill="#fff" opacity=".18"/></g>` +
    `<path d="${body}" fill="none" stroke="#0b2a18" stroke-opacity=".18" stroke-width="2.5"/>` +
    `<rect x="172" y="38" width="56" height="36" rx="7" fill="${cap}"/><rect x="172" y="62" width="56" height="8" fill="#000" opacity=".12"/>` +
    [0, 1, 2, 3, 4, 5].map(i => `<rect x="${178 + i * 8.5}" y="42" width="3" height="20" rx="1.5" fill="#fff" opacity=".22"/>`).join('') +
    motif, defs);
}

const art = {};
art.sunflower = bottle('sunflower', { oilA: '#ffd84d', oilB: '#e8a90c', label: '#fff8df', labelEdge: '#2f8f4e', cap: '#e8541c', motif: sunflower(200, 248, 30) + `<path d="M222,276 C238,270 246,282 236,290 C228,294 222,286 222,276Z" fill="#3c9a50"/>` });
art.sunflower2 = bottle('sunflower2', { oilA: '#ffe066', oilB: '#efb21a', label: '#eaf6e7', labelEdge: '#e8541c', cap: '#2f8f4e', motif: sunflower(200, 248, 30) + `<path d="M178,276 C162,270 154,282 164,290 C172,294 178,286 178,276Z" fill="#3c9a50"/>` });
art.groundnut = bottle('groundnut', { oilA: '#f2b44a', oilB: '#c97a12', label: '#fff4e2', labelEdge: '#8a4b1c', cap: '#8a4b1c', motif: peanut(186, 250, 1.05, -24) + peanut(216, 248, 0.95, 22) });

// ---- Ghee jar ----
{
  reseed(5); let specks = '';
  for (let i = 0; i < 40; i++) specks += `<circle cx="${(122 + rnd() * 156).toFixed(1)}" cy="${(160 + rnd() * 50).toFixed(1)}" r="${(1 + rnd() * 2).toFixed(1)}" fill="#fff6c9" opacity=".7"/>`;
  art.ghee = svg('ghee', shadow(112) +
    `<rect x="110" y="128" width="180" height="228" rx="34" fill="url(#gj)"/>` +
    `<rect x="110" y="128" width="180" height="40" rx="20" fill="#fff" opacity=".35"/>` + specks +
    `<rect x="116" y="222" width="168" height="82" fill="#fffaf0"/><rect x="116" y="222" width="168" height="6" fill="#c8921a"/><rect x="116" y="298" width="168" height="6" fill="#c8921a"/>` +
    `<path d="M200,240 C212,256 218,264 218,274 C218,284 210,290 200,290 C190,290 182,284 182,274 C182,264 188,256 200,240Z" fill="#f2b628"/><path d="M193,272 C193,280 198,284 204,283" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" opacity=".8"/>` +
    `<rect x="128" y="150" width="12" height="190" rx="6" fill="#fff" opacity=".3"/>` +
    `<rect x="110" y="128" width="180" height="228" rx="34" fill="none" stroke="#0b2a18" stroke-opacity=".16" stroke-width="2.5"/>` +
    `<rect x="118" y="88" width="164" height="46" rx="12" fill="url(#gl)"/>` + [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => `<rect x="${130 + i * 17}" y="94" width="4" height="34" rx="2" fill="#fff" opacity=".22"/>`).join(''),
    lg('gj', '#f9d771', '#e2a72e') + lg('gl', '#e9be3b', '#b8860b'));
}

// ---- Milk pouch ----
art.milk = svg('milk', shadow(108, 360) +
  `<g transform="rotate(-6 200 210)">
    <path d="M118,74 L282,74 L278,92 C300,150 300,270 280,330 L284,346 L116,346 L120,330 C100,270 100,150 122,92 Z" fill="url(#mp)"/>
    <path d="M118,74 L282,74 L278,92 L122,92Z" fill="#dfe9f5"/>${Array.from({ length: 20 }, (_, i) => `<path d="M${118 + i * 8.2},92 l4.1,-6 l4.1,6" fill="#c7d6ea"/>`).join('')}
    <path d="M116,346 L284,346 L280,330 L120,330Z" fill="#dfe9f5"/>
    <path d="M262,74 L282,74 L282,94Z" fill="#fff"/>
    <path d="M106,190 C150,176 250,206 296,188 L298,276 C250,292 150,264 104,280 Z" fill="#2d6cdf"/>
    <path d="M106,180 C150,166 250,196 296,178 L296,190 C250,206 150,176 106,192Z" fill="#7fb0ff"/>
    <path d="M200,204 C214,222 222,232 222,244 C222,256 212,264 200,264 C188,264 178,256 178,244 C178,232 186,222 200,204Z" fill="#fff"/>
    <path d="M190,244 C190,252 195,256 202,255" stroke="#9cc0ff" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <rect x="132" y="110" width="12" height="200" rx="6" fill="#fff" opacity=".7"/>
    <path d="M118,74 L282,74 L278,92 C300,150 300,270 280,330 L284,346 L116,346 L120,330 C100,270 100,150 122,92 Z" fill="none" stroke="#0b2a18" stroke-opacity=".15" stroke-width="2.5"/>
  </g>`, lg('mp', '#ffffff', '#e4edf8', 1, 0));

// ---- Curd in a clay pot ----
art.curd = svg('curd', shadow(124, 358) +
  `<path d="M92,196 L308,196 C308,282 268,350 200,350 C132,350 92,282 92,196Z" fill="url(#cp)"/>` +
  `<path d="M104,236 C150,248 250,248 296,236" stroke="#8c3a1c" stroke-width="3" fill="none" opacity=".5"/><path d="M114,268 C156,280 244,280 286,268" stroke="#8c3a1c" stroke-width="3" fill="none" opacity=".35"/>` +
  `<path d="M120,226 C126,280 150,320 180,336" stroke="#fff" stroke-width="10" fill="none" stroke-linecap="round" opacity=".18"/>` +
  `<ellipse cx="200" cy="196" rx="116" ry="30" fill="#9e4422"/><ellipse cx="200" cy="194" rx="104" ry="24" fill="#fbfaf4"/>` +
  `<path d="M128,192 C150,172 182,166 200,170 C226,164 262,176 272,192 C252,206 160,208 128,192Z" fill="#ffffff"/>` +
  `<path d="M168,186 C184,178 204,180 214,188 C204,194 186,194 176,190" stroke="#e6e2d4" stroke-width="3" fill="none" stroke-linecap="round"/>` +
  `<path d="M232,150 L268,96" stroke="#b07a46" stroke-width="12" stroke-linecap="round"/><ellipse cx="226" cy="168" rx="18" ry="11" fill="#c08a52" transform="rotate(-30 226 168)"/><ellipse cx="226" cy="166" rx="12" ry="6" fill="#fbfaf4" transform="rotate(-30 226 166)"/>`,
  lg('cp', '#d0693a', '#a44521', 1, 0));

// ---- Sack bag (atta 5 kg) ----
function sack(id, { bagA, bagB, band, motif, top = '#e7d3ad' }) {
  const body = 'M116,96 C110,150 104,260 112,334 C114,350 128,356 144,356 L256,356 C272,356 286,350 288,334 C296,260 290,150 284,96 Z';
  return svg(id, shadow(118) +
    `<path d="${body}" fill="url(#${id}b)"/>` +
    `<path d="M108,200 C160,192 240,192 292,200 L294,292 C240,300 160,300 106,292Z" fill="${band}"/>` +
    `<path d="M130,120 C126,190 124,270 130,330" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity=".22"/>` +
    `<path d="M116,96 C150,86 250,86 284,96 L280,70 C250,62 150,62 120,70Z" fill="${top}"/>${Array.from({ length: 16 }, (_, i) => `<path d="M${122 + i * 10},70 l5,-7 l5,7" fill="${top}"/>`).join('')}` +
    `<path d="M120,70 C150,62 250,62 280,70" stroke="#000" stroke-opacity=".12" stroke-width="2" fill="none"/><path d="M116,96 C150,86 250,86 284,96" stroke="#000" stroke-opacity=".14" stroke-width="2" fill="none"/>` +
    `<path d="${body}" fill="none" stroke="#0b2a18" stroke-opacity=".16" stroke-width="2.5"/>` + motif,
    lg(`${id}b`, bagA, bagB, 1, 0));
}
art.atta5 = sack('atta5', { bagA: '#f6e7c8', bagB: '#e3c993', band: '#a8541f', motif: wheat(182, 284, 70, -14, '#f3cf6b') + wheat(218, 284, 70, 14, '#f3cf6b') + wheat(200, 288, 80, 0, '#ffe08a') });

// ---- Stand-up packet (atta 1 kg, maida) ----
function packet(id, { packA, packB, band, motif, heap }) {
  const body = 'M138,92 L262,92 L274,350 L126,350 Z';
  return svg(id, shadow(120) +
    `<path d="${body}" fill="url(#${id}p)"/>` +
    `<path d="M132,196 L268,196 L272,276 L128,276Z" fill="${band}"/>` +
    `<path d="M138,92 L262,92 L264,112 L136,112Z" fill="#000" opacity=".08"/>${Array.from({ length: 12 }, (_, i) => `<path d="M${138 + i * 10.3},92 l5.15,-7 l5.15,7" fill="${packA}"/>`).join('')}` +
    `<rect x="148" y="122" width="10" height="210" rx="5" fill="#fff" opacity=".28"/>` +
    `<path d="${body}" fill="none" stroke="#0b2a18" stroke-opacity=".16" stroke-width="2.5"/>` + motif + (heap || ''),
    lg(`${id}p`, packA, packB, 1, 0));
}
const flourHeap = (col, edge) => `<path d="M216,354 C222,322 246,306 270,304 C294,306 316,324 322,354 Z" fill="${col}" stroke="${edge}" stroke-width="2"/><path d="M246,324 C256,316 272,314 282,318" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" opacity=".8"/>`;
art.atta1 = packet('atta1', { packA: '#f7e9cc', packB: '#e6cd98', band: '#a8541f', motif: wheat(200, 272, 64, 0, '#ffe08a') + wheat(178, 270, 56, -16, '#f3cf6b') + wheat(222, 270, 56, 16, '#f3cf6b'), heap: flourHeap('#f1e2c2', '#d8c08e') });
art.maida = packet('maida', { packA: '#ffffff', packB: '#e3ebf5', band: '#2d6cdf', motif: `<path d="M158,262 C164,226 184,212 200,210 C216,212 236,226 242,262Z" fill="#ffffff" stroke="#b7c9e6" stroke-width="2"/><path d="M182,232 C190,224 204,222 212,226" stroke="#dfe8f6" stroke-width="4" fill="none" stroke-linecap="round"/>`, heap: flourHeap('#ffffff', '#c9d6ea') });

// ---- Rice: wooden bowl heaped with raw grains ----
art.rice1 = svg('rice1', shadow(130, 352) +
  `<path d="M112,232 C112,236 132,250 200,250 C268,250 288,236 288,232 C288,170 248,128 200,128 C152,128 112,170 112,232Z" fill="#f7f4ea"/>` +
  grains(200, 238, 86, 104, 210, '#fffdf6', '#d9d2bd', 9) +
  `<path d="M80,236 L320,236 C320,300 272,346 200,346 C128,346 80,300 80,236Z" fill="url(#rw)"/>` +
  `<ellipse cx="200" cy="236" rx="120" ry="16" fill="#9a6232"/><ellipse cx="200" cy="236" rx="110" ry="11" fill="#f2eee0"/>` +
  grains(200, 240, 100, 10, 40, '#fffdf6', '#d9d2bd', 21) +
  `<path d="M96,262 C116,300 150,326 196,334" stroke="#fff" stroke-width="10" fill="none" stroke-linecap="round" opacity=".16"/>` +
  `<path d="M104,282 C150,296 250,296 296,282" stroke="#6e3f19" stroke-width="3" fill="none" opacity=".35"/>`,
  lg('rw', '#c7884c', '#8c5426', 1, 0));

// ---- Rice: 25 kg woven sack ----
{
  let weave = '';
  for (let x = 108; x < 296; x += 7) weave += `<path d="M${x},80 L${x},356" stroke="#000" stroke-opacity=".045" stroke-width="2"/>`;
  for (let y = 84; y < 356; y += 7) weave += `<path d="M100,${y} L300,${y}" stroke="#000" stroke-opacity=".045" stroke-width="2"/>`;
  const body = 'M120,92 C100,150 96,260 106,330 C108,348 124,356 142,356 L258,356 C276,356 292,348 294,330 C304,260 300,150 280,92 C240,108 160,108 120,92Z';
  art.rice25 = svg('rice25', shadow(124) +
    `<defs><clipPath id="rsC"><path d="${body}"/></clipPath></defs>` +
    `<path d="${body}" fill="url(#rs)"/>` +
    `<g clip-path="url(#rsC)">${weave}<rect x="90" y="150" width="220" height="14" fill="#2f8f4e"/><rect x="90" y="170" width="220" height="6" fill="#e8541c"/><rect x="90" y="300" width="220" height="6" fill="#e8541c"/><rect x="90" y="312" width="220" height="14" fill="#2f8f4e"/>
      <rect x="128" y="110" width="12" height="230" rx="6" fill="#fff" opacity=".5"/></g>` +
    `<path d="M150,204 C170,190 230,190 250,204 C262,214 262,258 250,268 C230,282 170,282 150,268 C138,258 138,214 150,204Z" fill="#fff" stroke="#2f8f4e" stroke-width="3"/>` +
    grains(200, 258, 40, 44, 34, '#fffdf6', '#c9c1aa', 33) +
    `<path d="M120,92 C160,108 240,108 280,92 L268,64 C236,76 164,76 132,64Z" fill="#f1efe8"/><path d="M132,64 C164,76 236,76 268,64" stroke="#000" stroke-opacity=".12" stroke-width="2" fill="none"/>` +
    `<path d="M168,62 C184,44 216,44 232,62" stroke="#d6b45a" stroke-width="6" fill="none" stroke-linecap="round"/>` +
    `<path d="${body}" fill="none" stroke="#0b2a18" stroke-opacity=".16" stroke-width="2.5"/>`,
    lg('rs', '#ffffff', '#e7e4da', 1, 0));
}

// ---- Tea powder heap + chai glass ----
{
  reseed(17); let g = '';
  for (let i = 0; i < 420; i++) {
    const a = rnd() * Math.PI, d = Math.sqrt(rnd());
    const x = 170 + Math.cos(a) * 112 * d * (rnd() > 0.5 ? 1 : -1), y = 344 - Math.sin(a) * 92 * d;
    const c = ['#3b2314', '#4d2e19', '#2b190e', '#5e3a20'][Math.floor(rnd() * 4)];
    g += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2.4 + rnd() * 2.2).toFixed(1)}" fill="${c}"/>`;
  }
  art.tea = svg('tea', shadow(140, 352) +
    `<path d="M236,150 L322,150 L312,340 C311,348 305,352 297,352 L261,352 C253,352 247,348 246,340 Z" fill="#fff" opacity=".55" stroke="#c9d3cd" stroke-width="2.5"/>` +
    `<path d="M240,190 L318,190 L312,340 C311,348 305,352 297,352 L261,352 C253,352 247,348 246,340 Z" fill="url(#ch)"/>` +
    `<ellipse cx="279" cy="190" rx="39" ry="6" fill="#e2b98a"/>` +
    [0, 1, 2, 3, 4, 5].map(i => `<path d="M${246 + i * 13},160 L${248 + i * 12.6},340" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>`).join('') +
    `<path d="M266,120 C258,106 274,96 266,82 M290,120 C282,106 298,96 290,82" stroke="#b9c6bf" stroke-width="4" fill="none" stroke-linecap="round"/>` +
    `<path d="M58,346 C70,290 120,252 170,252 C220,252 270,290 282,346 Z" fill="#3a2214"/>` + g,
    lg('ch', '#d7a26c', '#b9773e'));
}

const order = ['sunflower', 'sunflower2', 'groundnut', 'ghee', 'milk', 'curd', 'atta5', 'atta1', 'maida', 'rice1', 'rice25', 'tea'];
writeFileSync(new URL('./gallery.html', import.meta.url), `<!doctype html><meta charset="utf-8"><style>body{margin:0;display:flex;flex-wrap:wrap;gap:12px;padding:12px;background:#f4f6f3}svg{background:#fff;border-radius:12px}.dk svg{background:#1a2420}</style><body>${order.map(k => art[k]).join('')}</body>`);
writeFileSync(new URL('./order.json', import.meta.url), JSON.stringify(order));
console.log('ok', order.length);
