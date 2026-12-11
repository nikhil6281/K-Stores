// Unit tests for the admin photo clean-up (app/admin/photo-clean.js) on synthetic photos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPixels, AUTO_STRENGTHS } from '../../app/admin/photo-clean.js';

// Small repeatable noise so the "paper" is not perfectly flat, like a real photo.
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function photo(w, h, paint, seed = 1) {
  const r = rng(seed), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [R, G, B] = paint(x, y), n = (r() - 0.5) * 8, i = (y * w + x) * 4;
    data[i] = R + n; data[i + 1] = G + n; data[i + 2] = B + n; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}
const paper = [236, 228, 212]; // warm white paper under indoor light
const inBox = (x, y, [x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1;

// A red pack with a white label inside it, on paper.
const packPhoto = () => photo(200, 160, (x, y) => {
  if (inBox(x, y, [80, 60, 120, 90])) return [250, 250, 250];
  if (inBox(x, y, [60, 40, 140, 120])) return [190, 30, 40];
  return paper;
});

test('pack on paper: background becomes white, pack is cropped, white label inside is kept', () => {
  const r = cleanPixels(packPhoto());
  assert.equal(r.found, true);
  const [bx, by, bw, bh] = r.box;
  assert.ok(Math.abs(bx - 60) <= 2 && Math.abs(by - 40) <= 2, `box start ${bx},${by}`);
  assert.ok(Math.abs(bw - 80) <= 3 && Math.abs(bh - 80) <= 3, `box size ${bw}x${bh}`);
  const { data, width, height } = r.image;
  const px = (x, y) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 3));
  // Centre of the pack stays red-ish; the white label survives (it is not reachable from the border).
  const mid = px(10, 10);
  assert.ok(mid[0] > 150 && mid[1] < 90, `pack colour ${mid}`);
  assert.equal(r.image.data.length, width * height * 4);
  const label = px(30, 32);
  assert.ok(label.every((c) => c > 230), `label ${label}`);
  assert.ok(r.edge < 0.05, `edge ${r.edge}`);
});

test('photo with no background (pack fills the frame) is not changed', () => {
  const r = cleanPixels(photo(120, 120, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [200, 40, 40] : [30, 90, 200]));
  assert.equal(r.found, false);
});

test('textured background left at the edges (cloth, mat) is refused, not half-cleaned', () => {
  const r = cleanPixels(photo(200, 160, (x, y) => {
    if (inBox(x, y, [70, 50, 130, 110])) return [40, 120, 60];
    return (x >> 2) % 2 ? [150, 110, 70] : [70, 45, 25]; // dark/light stripes, like a bamboo mat
  }));
  assert.equal(r.found, false);
});

test('empty paper: no product found', () => {
  const r = cleanPixels(photo(100, 100, () => paper));
  assert.equal(r.found, false);
  assert.equal(r.reason, 'no-product');
});

test('tiny images are refused', () => {
  assert.equal(cleanPixels(photo(10, 10, () => paper)).found, false);
});

test('gentle strengths are tried first after the default', () => {
  assert.equal(AUTO_STRENGTHS[0], 35);
  assert.deepEqual([...AUTO_STRENGTHS].slice(1), [...AUTO_STRENGTHS].slice(1).sort((a, b) => b - a));
});
