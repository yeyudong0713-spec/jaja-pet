// Sheets of the drawn animals: every animation at one body size as one picture, plus where each frame is.
import { png } from './png.mjs';
import { W, H, ANIMS, draw } from './art.mjs';
/** Put frames side by side, `cols` per row. */
export function tile(frames, cols) {
  const rows = Math.ceil(frames.length / cols), out = Buffer.alloc(cols * W * rows * H * 4);
  frames.forEach((f, i) => { for (let y = 0; y < H; y++) f.copy(out, ((Math.floor(i / cols) * H + y) * cols + (i % cols)) * W * 4, y * W * 4, (y + 1) * W * 4); });
  return { w: cols * W, h: rows * H, px: out };
}

/** Every animation at one body size as one picture, plus where each frame is. */
export function sheet(look, step, cols = 12) {
  const frames = [], anims = {}, seen = new Map();
  for (const [name, a] of Object.entries(ANIMS)) {
    anims[name] = { loop: !!a.loop, at: a.at ?? 0, frames: a.frames.map(([pose, ms]) => {
      const key = JSON.stringify(pose);
      if (!seen.has(key)) { seen.set(key, frames.length); frames.push(draw(look, step, pose)); }
      return [seen.get(key), ms];
    }) };
  }
  const t = tile(frames, cols);
  return { png: png(t.w, t.h, t.px), anims, cols };
}
