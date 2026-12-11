// Product photo clean-up for the admin panel: a plain background (white paper, a light table) becomes
// pure white, and the product is cropped and centred on a white square, like a shop catalogue photo.
//
// `cleanPixels` works on raw RGBA pixels so the same code runs in the browser and in unit tests.
// It needs no model or network: it finds the background colour on the photo's border, evens out its
// tint, then flood-fills from the border over pixels close to that colour. Areas the fill cannot
// reach (the product, including white parts inside it) are kept as they are.

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const EDGE_MAX = 0.2;

/**
 * @param {{data: Uint8ClampedArray|Uint8Array, width: number, height: number}} src RGBA pixels
 * @param {{strength?: number}} opts strength 0–100: how far from the background colour still counts
 *   as background. Higher removes soft shadows; too high can eat into light parts of the product.
 * @returns {{found: boolean, reason?: string, image?: {data: Uint8ClampedArray, width: number, height: number}, box?: number[], background?: number[]}}
 *   image: the product cropped to its box, on pure white (not yet squared or scaled).
 */
export function cleanPixels(src, { strength = 35 } = {}) {
  const { width: w, height: h, data } = src;
  const n = w * h;
  if (w < 16 || h < 16) return { found: false, reason: 'small' };

  // 1. Background colour: median of a thin band along the border.
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const rs = [], gs = [], bs = [];
  for (let y = 0; y < h; y++) {
    const edgeRow = y < band || y >= h - band;
    for (let x = 0; x < w; x += edgeRow ? 2 : 1) {
      if (!edgeRow && x >= band && x < w - band) { x = w - band - 1; continue; }
      const i = (y * w + x) * 4; rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
    }
  }
  const median = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const bg = [median(rs), median(gs), median(bs)];
  const light = luma(...bg) > 120;

  // 2. Even out the tint of a light background (yellow bulb light, grey paper) so it reads as white.
  //    The same gain applies to the product, which brightens it like a studio photo.
  const gain = light ? bg.map((c) => Math.min(1.35, 250 / Math.max(1, c))) : [1, 1, 1];
  const px = new Uint8ClampedArray(n * 3);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    px[p * 3] = data[i] * gain[0]; px[p * 3 + 1] = data[i + 1] * gain[1]; px[p * 3 + 2] = data[i + 2] * gain[2];
  }
  const ref = bg.map((c, k) => Math.min(255, c * gain[k]));

  // 3. Flood fill from the border. A pixel joins the background when it is close to the background
  //    colour and close to the neighbour it was reached from (so the fill stops at the product's edge).
  const tol = 10 + Math.max(0, Math.min(100, strength)) * 1.0;
  const step = Math.max(10, tol * 0.55);
  const tol2 = tol * tol * 3, step2 = step * step * 3;
  const nearRef = (p) => { const a = px[p * 3] - ref[0], b = px[p * 3 + 1] - ref[1], c = px[p * 3 + 2] - ref[2]; return a * a + b * b + c * c < tol2; };
  const nearNb = (p, q) => { const a = px[p * 3] - px[q * 3], b = px[p * 3 + 1] - px[q * 3 + 1], c = px[p * 3 + 2] - px[q * 3 + 2]; return a * a + b * b + c * c < step2; };
  const bgMask = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (p) => { if (!bgMask[p] && nearRef(p)) { bgMask[p] = 1; queue[tail++] = p; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++], x = p % w;
    const visit = (q) => { if (!bgMask[q] && nearRef(q) && nearNb(p, q)) { bgMask[q] = 1; queue[tail++] = q; } };
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < n - w) visit(p + w);
  }

  // 4. Drop small specks of "product" (dust, paper texture): pieces under 0.4% of the photo.
  //    Keep the size of the biggest piece: a real product is one solid piece.
  const comp = new Int32Array(n).fill(-1);
  const minArea = Math.max(24, Math.round(n * 0.004));
  let biggest = 0;
  for (let s = 0; s < n; s++) {
    if (bgMask[s] || comp[s] !== -1) continue;
    head = 0; tail = 0; queue[tail++] = s; comp[s] = s;
    while (head < tail) {
      const p = queue[head++], x = p % w;
      const visit = (q) => { if (!bgMask[q] && comp[q] === -1) { comp[q] = s; queue[tail++] = q; } };
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (p >= w) visit(p - w);
      if (p < n - w) visit(p + w);
    }
    if (tail < minArea) for (let k = 0; k < tail; k++) bgMask[queue[k]] = 1;
    else if (tail > biggest) biggest = tail;
  }

  // 5. The product's box. Give up when there is no clear background, no clear product, or the fill
  //    has eaten into the product: then the product is in pieces (share) or full of gaps (solidity).
  //    This happens when the pack fills the whole photo, or is as light as the background.
  let x0 = w, y0 = h, x1 = -1, y1 = -1, fg = 0;
  for (let p = 0; p < n; p++) {
    if (bgMask[p]) continue;
    fg++; const x = p % w, y = (p / w) | 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (fg < n * 0.01) return { found: false, reason: 'no-product', background: bg };
  if (fg > n * 0.97) return { found: false, reason: 'no-background', background: bg };
  const share = biggest / fg, solidity = fg / ((x1 - x0 + 1) * (y1 - y0 + 1));
  const removed = 1 - fg / n;
  // edge: how much of the photo's outer edge is still "product". A product with space around it
  // leaves the edge clear; a high value means a textured background (cloth, a mat) was left behind.
  let edgeFg = 0;
  for (let x = 0; x < w; x++) edgeFg += (bgMask[x] ? 0 : 1) + (bgMask[(h - 1) * w + x] ? 0 : 1);
  for (let y = 1; y < h - 1; y++) edgeFg += (bgMask[y * w] ? 0 : 1) + (bgMask[y * w + w - 1] ? 0 : 1);
  const edge = edgeFg / (2 * w + 2 * (h - 2));
  const metrics = { background: bg, share, solidity, removed, edge };
  if (share < 0.9 || solidity < 0.5 || removed < 0.06 || edge > EDGE_MAX) return { found: false, reason: 'unclear', ...metrics };

  // 6. Soft edge: blur the mask a little, then blend each pixel towards white by how "background" it is.
  const a = new Float32Array(n);
  for (let p = 0; p < n; p++) a[p] = bgMask[p] ? 0 : 1;
  const blur = (inp) => {
    const out = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; s += inp[yy * w + xx]; c++; } }
      out[y * w + x] = s / c;
    }
    return out;
  };
  const alpha = blur(a);

  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const p = (y + y0) * w + (x + x0), o = (y * cw + x) * 4, al = alpha[p];
    out[o] = 255 + (px[p * 3] - 255) * al;
    out[o + 1] = 255 + (px[p * 3 + 1] - 255) * al;
    out[o + 2] = 255 + (px[p * 3 + 2] - 255) * al;
    out[o + 3] = 255;
  }
  return { found: true, image: { data: out, width: cw, height: ch }, box: [x0, y0, cw, ch], ...metrics };
}

/** Strengths tried in turn when none is chosen: the default first, then gentler ones for light packs. */
export const AUTO_STRENGTHS = [35, 20, 10];

// ---- Browser only below: canvas work for the admin panel. ----

/** A picked file (Blob) or a data URL -> something drawImage takes. (The admin CSP blocks fetch() on data URLs.) */
async function load(source) {
  if (typeof source !== 'string') return createImageBitmap(source);
  const img = new Image();
  img.src = source;
  await img.decode();
  return img;
}
const dims = (im) => [im.naturalWidth || im.width, im.naturalHeight || im.height];

/** Draw `im` (w×h) centred on a white square, `pad` of the side left empty on each side. */
function onWhiteSquare(im, w, h, size, pad) {
  const sq = document.createElement('canvas'); sq.width = size; sq.height = size;
  const sx = sq.getContext('2d');
  sx.fillStyle = '#fff'; sx.fillRect(0, 0, size, size);
  const sc = (size * (1 - 2 * pad)) / Math.max(w, h);
  const dw = Math.round(w * sc), dh = Math.round(h * sc);
  sx.imageSmoothingEnabled = true; sx.imageSmoothingQuality = 'high';
  sx.drawImage(im, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh);
  return sq;
}
function exportSmall(canvas, maxBytes) {
  for (const q of [0.85, 0.75, 0.6, 0.45]) {
    let d = canvas.toDataURL('image/webp', q);
    if (!d.startsWith('data:image/webp')) d = canvas.toDataURL('image/jpeg', q);
    if (d.length < maxBytes) return d;
  }
  throw new Error('Image is too large even after compression. Use a smaller photo.');
}

/**
 * Browser only: a picked file or data URL -> a square catalogue photo on white.
 * strength: a number, or 'auto' to try AUTO_STRENGTHS until one gives a clean result.
 * Returns {cleaned: true, strength, dataUrl, ...metrics} when the background was replaced, or
 * {cleaned: false, reason, dataUrl} when it could not be separated safely: then the photo is placed
 * on the white square unchanged, so nothing on the pack is ever erased.
 */
export async function cleanPhoto(source, { strength = 'auto', size = 640, pad = 0.08, maxBytes = 440000 } = {}) {
  const im = await load(source);
  const [w0, h0] = dims(im);
  const work = Math.min(1, 900 / Math.max(w0, h0));
  const wc = document.createElement('canvas');
  wc.width = Math.max(1, Math.round(w0 * work)); wc.height = Math.max(1, Math.round(h0 * work));
  const wx = wc.getContext('2d', { willReadFrequently: true });
  wx.drawImage(im, 0, 0, wc.width, wc.height);
  const pixels = wx.getImageData(0, 0, wc.width, wc.height);
  let res = { found: false, reason: 'unclear' };
  for (const s of strength === 'auto' ? AUTO_STRENGTHS : [strength]) {
    res = cleanPixels(pixels, { strength: s });
    if (res.found) { res.strength = s; break; }
  }
  if (!res.found) {
    const { reason } = res;
    return { cleaned: false, reason, dataUrl: exportSmall(onWhiteSquare(im, w0, h0, size, 0.02), maxBytes) };
  }
  const { image, ...metrics } = res;
  const cc = document.createElement('canvas'); cc.width = image.width; cc.height = image.height;
  cc.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
  return { ...metrics, cleaned: true, dataUrl: exportSmall(onWhiteSquare(cc, cc.width, cc.height, size, pad), maxBytes) };
}
