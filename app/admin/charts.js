// Small, dependency-free charts for the admin dashboard: a column chart (orders by hour / day) and
// ranked horizontal bars (top products). One series each, brand green, hairline grid, one value label,
// a hover/focus tooltip on every mark and a table view underneath (tooltips never gate a value).
import { esc } from '../shared/core.js';

const NS = 'http://www.w3.org/2000/svg';
const fmt = (n) => Number(n).toLocaleString('en-IN');

/** Clean y-axis ticks: 0 … max in steps of 1, 2 or 5 × 10^k, at most 4 intervals. */
function ticks(max) {
  if (max <= 0) return [0, 1];
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw));
  const out = [];
  for (let v = 0; v < max + step; v += step) out.push(v);
  return out;
}
/** Column with a 4px rounded data-end and a square baseline. */
function colPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function tooltip(host) {
  let tip = host.querySelector(':scope > .viz-tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'viz-tip'; tip.setAttribute('role', 'status'); host.append(tip); }
  return {
    show(anchor, value, label) {
      tip.replaceChildren();
      const v = document.createElement('b'); v.textContent = value;
      const l = document.createElement('span'); l.textContent = label;
      tip.append(v, l);
      tip.classList.add('on');
      const hr = host.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
      const x = ar.left - hr.left + ar.width / 2;
      const left = Math.max(4, Math.min(hr.width - tip.offsetWidth - 4, x - tip.offsetWidth / 2));
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(0, ar.top - hr.top - tip.offsetHeight - 8)}px`;
    },
    hide() { tip.classList.remove('on'); }
  };
}

/**
 * Column chart. data: [{ label, short, value, tip }] — `short` is the axis label, `tip` the tooltip line.
 * Re-renders on resize so text never scales.
 */
export function columnChart(host, data, { title, unit = 'orders', unit1 = 'order', height = 200 } = {}) {
  const u = (n) => (n === 1 ? unit1 : unit);
  host.classList.add('viz');
  const draw = () => {
    if (!host.isConnected) { host._ro?.disconnect(); return; }
    const cs = getComputedStyle(host);
    const W = Math.max(220, Math.floor(host.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0))), H = height;
    const pad = { l: 30, r: 6, t: 20, b: 24 };
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const max = Math.max(0, ...data.map(d => d.value));
    const tk = ticks(max), top = tk[tk.length - 1];
    const y = (v) => pad.t + ph - (v / top) * ph;
    const band = pw / data.length, bw = Math.max(2, Math.min(24, band - 2));
    const every = Math.max(1, Math.ceil(34 / band));
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${title}. Highest: ${max ? data.filter(d => d.value === max).map(d => d.label).join(', ') + ` with ${fmt(max)} ${u(max)}` : 'none'}. Table below.`);
    let s = '';
    for (const v of tk) s += `<line class="viz-grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text class="viz-tick" x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
    const maxIdx = max ? data.findIndex(d => d.value === max) : -1;
    data.forEach((d, i) => {
      const x = pad.l + i * band + (band - bw) / 2, h = (d.value / top) * ph;
      if (d.value > 0) s += `<path class="viz-col" data-i="${i}" d="${colPath(x, pad.t + ph - h, bw, h)}"/>`;
      if (i % every === 0) s += `<text class="viz-tick" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(d.short)}</text>`;
      if (i === maxIdx) s += `<text class="viz-val" x="${x + bw / 2}" y="${pad.t + ph - h - 6}" text-anchor="middle">${fmt(d.value)}</text>`;
    });
    s += `<line class="viz-base" x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ph}" y2="${pad.t + ph}"/>`;
    data.forEach((d, i) => { s += `<rect class="viz-hit" data-i="${i}" x="${pad.l + i * band}" y="${pad.t}" width="${band}" height="${ph}" tabindex="0" aria-label="${esc(d.label)}: ${fmt(d.value)} ${u(d.value)}"/>`; });
    svg.innerHTML = s;
    host.querySelector(':scope > svg')?.remove();
    host.prepend(svg);
    const tip = tooltip(host);
    svg.querySelectorAll('.viz-hit').forEach(r => {
      const i = Number(r.dataset.i), col = svg.querySelector(`.viz-col[data-i="${i}"]`);
      const on = () => { col?.classList.add('hov'); tip.show(col || r, `${fmt(data[i].value)} ${u(data[i].value)}`, data[i].tip || data[i].label); };
      const off = () => { col?.classList.remove('hov'); tip.hide(); };
      r.addEventListener('pointerenter', on); r.addEventListener('focus', on);
      r.addEventListener('pointerleave', off); r.addEventListener('blur', off);
    });
  };
  draw();
  if (host._ro) host._ro.disconnect();
  let w = host.clientWidth;
  host._ro = new ResizeObserver(() => { if (Math.abs(host.clientWidth - w) > 4) { w = host.clientWidth; draw(); } });
  host._ro.observe(host);
}

/** Ranked horizontal bars, largest first. rows: [{ name, value, valueText, tip }] */
export function rankedBars(host, rows, { unit = '' } = {}) {
  host.classList.add('viz');
  const max = Math.max(1, ...rows.map(r => r.value));
  host.innerHTML = `<div class="rb">${rows.map((r, i) => `<div class="rb-row" tabindex="0" data-i="${i}" aria-label="${esc(r.name)}: ${esc(r.valueText ?? fmt(r.value))} ${esc(unit)}"><span class="rb-name">${esc(r.name)}</span><span class="rb-track"><span class="rb-bar" style="--f:${(r.value / max).toFixed(4)}"></span><span class="rb-val">${esc(r.valueText ?? fmt(r.value))}</span></span></div>`).join('')}</div>`;
  const tip = tooltip(host);
  host.querySelectorAll('.rb-row').forEach(el => {
    const r = rows[Number(el.dataset.i)], bar = el.querySelector('.rb-bar');
    const on = () => { el.classList.add('hov'); tip.show(bar, `${r.valueText ?? fmt(r.value)} ${unit}`.trim(), r.tip || r.name); };
    const off = () => { el.classList.remove('hov'); tip.hide(); };
    el.addEventListener('pointerenter', on); el.addEventListener('focus', on);
    el.addEventListener('pointerleave', off); el.addEventListener('blur', off);
  });
}

/** The table twin of a chart, collapsed under it. */
export function tableView(headers, rows, label = 'Show as table') {
  return `<details class="viz-table"><summary>${esc(label)}</summary><div class="table-wrap"><table class="tbl"><thead><tr>${headers.map((h, i) => `<th${i ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="r num"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}
