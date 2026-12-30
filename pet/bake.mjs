// Draws the pictures of a photo pet ahead of time, one file per animation, in a process of its own that ends when nothing is left to draw.
// So the pet on the desktop only shows finished pictures and costs no more than a drawn one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { png } from './png.mjs';
import { prepare, drawRig } from './rig.mjs';
import { loadMine, timeline } from './mine.mjs';

/** Cut the empty border off every frame and put them into one picture: { w, h, px, rows: [[x, y, w, h, offX, offY]] }. */
export function pack(frames, wide = 1600) {
  const cut = frames.map(({ w, h, px }) => {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) if (px[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? [0, 0, 1, 1] : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
  });
  const rows = [];
  let x = 0, y = 0, tall = 0, W = 0;
  for (const [ox, oy, w, h] of cut) {
    if (x && x + w > wide) { x = 0; y += tall; tall = 0; }
    rows.push([x, y, w, h, ox, oy]);
    x += w; W = Math.max(W, x); tall = Math.max(tall, h);
  }
  const H = y + tall, px = Buffer.alloc(W * H * 4);
  frames.forEach((f, n) => {
    const [sx, sy, w, h, ox, oy] = rows[n], from = Buffer.from(f.px.buffer, f.px.byteOffset, f.px.byteLength);
    for (let r = 0; r < h; r++) { const a = ((oy + r) * f.w + ox) * 4; from.copy(px, ((sy + r) * W + sx) * 4, a, a + w * 4); }
  });
  return { w: W, h: H, px, rows };
}

/** One animation as <dir>\<name>.png + .txt. The .txt comes last: it says that the picture is whole. */
export function bake(model, { dir, step, hat, per }, name) {
  const txt = path.join(dir, name + '.txt');
  if (fs.existsSync(txt)) return false;
  const p = pack(timeline().poses[name].map((pose) => { const d = drawRig(model, { hat }, step, pose, per); return { w: d.w, h: d.h, px: d.px.slice() }; }));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name + '.png'), png(p.w, p.h, p.px, 3, model.rig.style !== 'pixel'));
  fs.writeFileSync(txt + '.new', p.rows.map((r) => r.join(' ')).join('\n'));
  fs.renameSync(txt + '.new', txt);
  return true;
}

if (process.send && process.argv[2] === 'bake') {
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* fine as it is */ }
  // A newer list replaces the old one: [{ mine, id, rev, dir, step, hat, per, names }].
  let list = [], model = null, of = '', going = false, idle = null;
  const next = () => {
    const job = list[0];
    if (!job) { going = false; process.send({ done: true }); idle = setTimeout(() => process.send({ bye: true }), 4000); return; }   // then it is ended: by itself it might hang on its way out
    const name = job.names.shift();
    if (!name) { list.shift(); setImmediate(next); return; }
    try {
      if (of !== job.id + job.rev) { const m = loadMine(job.mine, job.id); model = prepare(m.rig, m.cut); of = job.id + job.rev; }
      bake(model, job, name);
    } catch (e) { process.send({ error: e.message }); list.shift(); }
    setImmediate(next);
  };
  process.on('message', (m) => { list = m; clearTimeout(idle); if (!going) { going = true; next(); } });
  process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'));
}
