/**
 * Renders the Veltrix logo (same design as the SVG favicon in index.html: dark rounded square,
 * teal "V") to electron/icon.png (window) and electron/icon.ico (program, desktop and installer, every
 * size drawn on its own) — no image libraries, just signed-distance rasterisation and Node's zlib for
 * the PNG encoding. Run: npm run icon
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const bg = [0x0b, 0x0f, 0x14],
  fg = [0x33, 0xe1, 0xc2];
const pts = [
  [7, 8],
  [16, 25],
  [25, 8],
];
const halfW = 3.5 / 2;

function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function roundRectDist(px, py, r = 6) {
  // signed distance to a 32×32 square with corner radius r (negative inside)
  const qx = Math.abs(px - 16) - (16 - r),
    qy = Math.abs(py - 16) - (16 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

function pixels(N) {
  const k = N / 32; // design grid is 32×32
  const raw = Buffer.alloc(N * (N * 4 + 1));
  for (let y = 0; y < N; y++) {
    raw[y * (N * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < N; x++) {
      const px = (x + 0.5) / k,
        py = (y + 0.5) / k;
      const aa = 0.75 / k; // anti-aliasing width ≈ one pixel in design units
      const inside = clamp01(0.5 - roundRectDist(px, py) / aa);
      const d = Math.min(segDist(px, py, pts[0], pts[1]), segDist(px, py, pts[1], pts[2]));
      const stroke = clamp01(0.5 - (d - halfW) / aa);
      const o = y * (N * 4 + 1) + 1 + x * 4;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(bg[c] * (1 - stroke) + fg[c] * stroke);
      raw[o + 3] = Math.round(255 * inside);
    }
  }
  return raw;
}

// PNG encoding
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(N) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(N, 0);
  ihdr.writeUInt32BE(N, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(pixels(N), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Windows icon: a directory of PNGs */
function ico(sizes) {
  const images = sizes.map(png);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); // icon
  head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  sizes.forEach((n, i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = n % 256; // 0 means 256
    head.writeUInt16LE(1, o + 4); // planes
    head.writeUInt16LE(32, o + 6); // bits per pixel
    head.writeUInt32LE(images[i].length, o + 8);
    head.writeUInt32LE(at, o + 12);
    at += images[i].length;
  });
  return Buffer.concat([head, ...images]);
}

for (const [name, data] of [['icon.png', png(256)], ['icon.ico', ico([16, 20, 24, 32, 40, 48, 64, 128, 256])]]) {
  fs.writeFileSync(path.join(ROOT, 'electron', name), data);
  console.log(`[icon] electron/${name} ${data.length} bytes`);
}
