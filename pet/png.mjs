// PNG files without any package: write RGBA, and read back what common programs write (8 bits per channel, not interlaced).
import zlib from 'node:zlib';
import { tr } from '../lang.mjs';

const CRC = Int32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
export function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  let c = -1;
  for (const b of body) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeInt32BE(~c, body.length + 4);
  return out;
}
export const MARK = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** `sub`: store differences to the pixel on the left, which packs photos better; flat drawings pack better without. */
export function png(w, h, rgba, level = 6, sub = false) {
  const head = Buffer.alloc(13), px = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  if (!sub) for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  else for (let y = 0, i = 0, o = 0; y < h; y++) { raw[o++] = 1; for (let x = 0; x < w * 4; x++, i++) raw[o++] = x < 4 ? px[i] : px[i] - px[i - 4]; }
  return Buffer.concat([MARK, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))]);
}

/** { w, h, px } with RGBA pixels. Throws on anything it does not know. */
export function unpng(file, most = 4096) {
  if (!file.subarray(0, 8).equals(MARK)) throw new Error(tr`这不是 PNG 图片`);
  let w = 0, h = 0, kind = 0, pal = null, clear = null;
  const parts = [];
  for (let at = 8; at + 12 <= file.length;) {
    const n = file.readUInt32BE(at), type = file.toString('latin1', at + 4, at + 8), d = file.subarray(at + 8, at + 8 + n);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4); kind = d[9];
      if (!w || !h || w > most || h > most || d[8] !== 8 || d[12]) throw new Error(tr`这种 PNG 读不了`);
    } else if (type === 'PLTE') pal = d; else if (type === 'tRNS') clear = d; else if (type === 'IDAT') parts.push(d); else if (type === 'IEND') break;
    at += n + 12;
  }
  const n = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind];
  if (!n) throw new Error(tr`这种 PNG 读不了`);
  const line = w * n, raw = zlib.inflateSync(Buffer.concat(parts), { maxOutputLength: (line + 1) * h }), out = Buffer.alloc(w * h * 4);
  let last = new Uint8Array(line);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (line + 1)], row = raw.subarray(y * (line + 1) + 1, (y + 1) * (line + 1));
    for (let i = 0; i < line; i++) {
      const a = i >= n ? row[i - n] : 0, b = last[i], c = i >= n ? last[i - n] : 0;
      let add = 0;
      if (f === 1) add = a; else if (f === 2) add = b; else if (f === 3) add = (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[i] = (row[i] + add) & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, i = x * n;
      if (kind === 6) { out[o] = row[i]; out[o + 1] = row[i + 1]; out[o + 2] = row[i + 2]; out[o + 3] = row[i + 3]; }
      else if (kind === 2) { out[o] = row[i]; out[o + 1] = row[i + 1]; out[o + 2] = row[i + 2]; out[o + 3] = 255; }
      else if (kind === 3) { const k = row[i]; out[o] = pal[k * 3]; out[o + 1] = pal[k * 3 + 1]; out[o + 2] = pal[k * 3 + 2]; out[o + 3] = clear?.[k] ?? 255; }
      else { out[o] = out[o + 1] = out[o + 2] = row[i]; out[o + 3] = kind === 4 ? row[i + 1] : 255; }
    }
    last = row;
  }
  return { w, h, px: out };
}