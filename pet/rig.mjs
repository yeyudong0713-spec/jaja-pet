// A pet made from the user's own picture: one cut-out plus a few joints, bent like a paper puppet made of rubber.
// The drawn animals and these share the same moves (ANIMS in art.mjs); here every pose becomes a smooth deformation.
// Pure maths, no Node and no browser API: the workshop page previews with exactly the code that later draws the pet.
//
// rig = { v, name, kind: 'front' | 'side' | 'face', style: 'photo' | 'pixel', fat, w, h, eye (radius), headR, joints: { crown, head, neck, body, foot, mouth, eyeL, eyeR,
//         earL, earLRoot, earR, earRRoot, tail, tailRoot, pawL, pawR } }   all in pixels of the cut-out; ears, eyes, tail and paws may be missing.
import { ANIMS, HATS, isOdd, twist, plain, Canvas, holds, wears, around, hatOf, paletteOf, EYES, INK, rgb } from './art.mjs';
import { tr } from '../lang.mjs';

export const TALL = 36;        // cells from the floor to the top of the figure
const WIDE = 50;               // cells it may be wide before it is made smaller instead
const G = 0.5;                 // grid of the weights, in cells
const MESH = 1.5;              // grid of the mesh, in cells
const FAT = 0.65;              // how much wider the belly is at the last step

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hyp = Math.hypot;

// ---------- weights: which part of the picture belongs to which joint ----------
/** Walking distance inside the figure from one point, so that a tail lying next to a leg does not move with it. */
function walk(inside, gw, gh, sx, sy) {
  const d = new Float32Array(gw * gh).fill(1e9), D = Math.SQRT2;
  let best = -1, near = 1e9;
  for (let i = 0; i < d.length; i++) if (inside[i]) { const q = hyp((i % gw) - sx, Math.floor(i / gw) - sy); if (q < near) { near = q; best = i; } }
  if (best < 0) return d;
  d[best] = near;
  for (let round = 0, moved = true; moved && round < 40; round++) {
    moved = false;
    const relax = (i, x, y, dx, dy, w) => {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= gw || Y >= gh) return;
      const v = d[Y * gw + X] + w;
      if (v < d[i] - 1e-4) { d[i] = v; moved = true; }
    };
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = y * gw + x; if (inside[i]) { relax(i, x, y, -1, 0, 1); relax(i, x, y, 0, -1, 1); relax(i, x, y, -1, -1, D); relax(i, x, y, 1, -1, D); } }
    for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) { const i = y * gw + x; if (inside[i]) { relax(i, x, y, 1, 0, 1); relax(i, x, y, 0, 1, 1); relax(i, x, y, 1, 1, D); relax(i, x, y, -1, 1, D); } }
  }
  return d;
}
/** Give everything outside the figure the value of the nearest place inside, so edges do not tear. */
function spread(field, inside, gw, gh) {
  const known = Uint8Array.from(inside);
  for (let round = 0; round < 60; round++) {
    const add = [];
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (known[i]) continue;
      let s = 0, n = 0;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const X = x + k, Y = y + j; if (X >= 0 && Y >= 0 && X < gw && Y < gh && known[Y * gw + X]) { s += field[Y * gw + X]; n++; } }
      if (n) add.push([i, s / n]);
    }
    if (!add.length) break;
    for (const [i, v] of add) { field[i] = v; known[i] = 1; }
  }
}
function blur(field, gw, gh, rx, ry) {
  const pass = (src, r, dx, dy) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[clamp(y + k * dy, 0, gh - 1) * gw + clamp(x + k * dx, 0, gw - 1)];
      out[y * gw + x] = s / (2 * r + 1);
    }
    return out;
  };
  return pass(pass(field, rx, 1, 0), ry, 0, 1);
}

/** Everything about a figure that does not depend on the pose. `cut` = { w, h, px }: the cut-out with transparent surroundings. */
export function prepare(rig, cut) {
  const { w, h, px } = cut, J = rig.joints;
  let x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 100) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0 || y1 <= y0) throw new Error(tr`这张图里没有找到主角`);
  const k = Math.min(TALL / (y1 - y0 + 1), WIDE / (x1 - x0 + 1)), foot = J.foot ?? [(x0 + x1) / 2, y1];
  const cell = (p) => p && [(p[0] - foot[0]) * k, (p[1] - (y1 + 1)) * k];
  const at = Object.fromEntries(Object.entries(J).map(([n, p]) => [n, cell(p)]));
  const left = (x0 - foot[0]) * k, right = (x1 + 1 - foot[0]) * k, tall = (y1 - y0 + 1) * k, headR = rig.headR * k, eye = (rig.eye ?? 0) * k;

  // The weight grid.
  const gx = left - 2, gy = -tall - 2, gw = Math.ceil((right - left + 4) / G) + 1, gh = Math.ceil((tall + 3) / G) + 1, inside = new Uint8Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const X = Math.round((gx + i * G) / k + foot[0]), Y = Math.round((gy + j * G) / k + y1 + 1);
    let s = 0, n = 0;
    for (const [a, b] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) { const u = X + Math.round(a * 0.3 / k), v = Y + Math.round(b * 0.3 / k); n++; if (u >= 0 && v >= 0 && u < w && v < h) s += px[(v * w + u) * 4 + 3]; }
    inside[j * gw + i] = s / n > 90 ? 1 : 0;
  }
  const from = (p) => { const d = walk(inside, gw, gh, (p[0] - gx) / G, (p[1] - gy) / G); for (let i = 0; i < d.length; i++) d[i] *= G; return d; };
  const limb = (tip, length) => { const d = from(tip); return Float32Array.from(d, (v) => clamp(1 - v / length, 0, 1)); };
  const zero = () => new Float32Array(gw * gh), part = {};
  for (const n of ['earL', 'earR', 'tail']) part[n] = at[n] && at[`${n}Root`] ? limb(at[n], Math.max(2, hyp(at[n][0] - at[`${n}Root`][0], at[n][1] - at[`${n}Root`][1]) * 1.12)) : null;
  for (const n of ['pawL', 'pawR']) part[n] = at[n] ? limb(at[n], tall * 0.24) : null;

  const axis = [at.head[0] - at.neck[0], at.head[1] - at.neck[1]], len = hyp(...axis) || 1, far = from(at.head), head = zero();
  for (let i = 0; i < head.length; i++) {
    const X = gx + (i % gw) * G, Y = gy + Math.floor(i / gw) * G, s = ((X - at.neck[0]) * axis[0] + (Y - at.neck[1]) * axis[1]) / len / headR;
    head[i] = smooth(-0.4, 0.4, s) * (1 - smooth(1.7, 2.5, far[i] / headR));
    for (const n of ['earL', 'earR']) if (part[n]) head[i] = Math.max(head[i], smooth(0, 0.3, part[n][i]));
    if (part.tail) head[i] *= 1 - smooth(0, 0.2, part.tail[i]);
  }
  for (const f of [head, ...Object.values(part)]) if (f) spread(f, inside, gw, gh);

  // How far everything moves outwards when the belly grows by 1: the belly itself is stretched, head, ears and tail are only carried along.
  let b = zero(), push = zero();
  const top = Math.min(at.neck[1], -tall * 0.35), kind = rig.kind ?? 'front';
  for (let i = 0; i < b.length; i++) {
    const X = gx + (i % gw) * G, Y = gy + Math.floor(i / gw) * G, t = clamp((Y - top) / -top, 0, 1);
    if (kind === 'face') {
      // All head: eyes, nose and mouth keep their shape, the cheeks grow.
      const up = clamp(-Y / tall, 0, 1);
      b[i] = 1.25 * smooth(0.95, 0.45, up) * (0.62 + 0.38 * smooth(0, 0.3, up)) * (0.22 + 0.78 * smooth(0.25, 0.75, Math.abs(X - at.crown[0]) / headR));
    } else b[i] = (1 - head[i]) * (0.35 + 0.65 * Math.sin(Math.PI * (0.12 + 0.72 * t))) * (part.tail ? 1 - smooth(0, 0.25, part.tail[i]) : 1);
  }
  if (kind === 'side') {
    // Seen from the side the trunk gets longer and all rows move alike, or the legs would skate away from under it.
    for (let x = 0; x < gw; x++) { let s = 0, n = 0; for (let y = 0; y < gh; y++) if (inside[y * gw + x]) { s += b[y * gw + x]; n++; } for (let y = 0; y < gh; y++) b[y * gw + x] = n ? (s / n) * 0.8 : 0; }
    b = blur(b, gw, gh, 4, 0);
  } else b = blur(b, gw, gh, 2, 6);
  const ci = clamp(Math.round((at.body[0] - gx) / G), 1, gw - 2);
  for (let j = 0; j < gh; j++) {
    for (let i = ci + 1; i < gw; i++) push[j * gw + i] = push[j * gw + i - 1] + b[j * gw + i] * G;
    for (let i = ci - 1; i >= 0; i--) push[j * gw + i] = push[j * gw + i + 1] - b[j * gw + i] * G;
  }
  push = blur(push, gw, gh, 1, 3);
  const sample = (f, x, y) => {
    const u = clamp((x - gx) / G, 0, gw - 1.001), v = clamp((y - gy) / G, 0, gh - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, c = v - j, o = j * gw + i;
    return (f[o] * (1 - a) + f[o + 1] * a) * (1 - c) + (f[o + gw] * (1 - a) + f[o + gw + 1] * a) * c;
  };
  const carried = sample(push, at.neck[0], at.neck[1]);
  if (kind !== 'face') for (let i = 0; i < push.length; i++) push[i] += (carried - push[i]) * smooth(0.35, 1, head[i]);
  if (part.tail) { const c = sample(push, ...at.tailRoot); for (let i = 0; i < push.length; i++) push[i] += (c - push[i]) * smooth(0, 0.3, part.tail[i]); }

  // The mesh: only squares that show something.
  const mw = Math.ceil((right - left + 1) / MESH) + 1, mh = Math.ceil((tall + 1) / MESH) + 1, n = mw * mh, rest = new Float32Array(n * 2), W = {};
  for (let i = 0; i < n; i++) { rest[i * 2] = left - 0.5 + (i % mw) * MESH; rest[i * 2 + 1] = 0.5 - Math.floor(i / mw) * MESH; }
  const take = (f) => Float32Array.from({ length: n }, (_, i) => sample(f, rest[i * 2], rest[i * 2 + 1]));
  W.head = take(head); W.push = take(push);
  for (const [name, f] of Object.entries(part)) W[name] = f && take(f);
  const quads = [];
  for (let j = 0; j < mh - 1; j++) for (let i = 0; i < mw - 1; i++) {
    const a = j * mw + i, X0 = Math.floor(rest[a * 2] / k + foot[0]) - 1, X1 = Math.ceil(rest[(a + 1) * 2] / k + foot[0]) + 1, Y1 = Math.ceil(rest[a * 2 + 1] / k + y1) + 2, Y0 = Math.floor(rest[(a + mw) * 2 + 1] / k + y1) - 1;
    let seen = false;
    for (let y = Math.max(0, Y0); y <= Math.min(h - 1, Y1) && !seen; y++) for (let x = Math.max(0, X0); x <= Math.min(w - 1, X1); x++) if (px[(y * w + x) * 4 + 3] > 8) { seen = true; break; }
    if (seen) quads.push(a);
  }

  const grow = 1 + (rig.fat === false ? 0 : FAT), half = Math.max(-left, right);
  const reach = Math.max(half, Math.abs(sample(push, left, -tall * 0.3)) * (grow - 1) + half, Math.abs(sample(push, right, -tall * 0.3)) * (grow - 1) + half);
  const wide = Math.max(37, Math.ceil(Math.max(reach + 7, Math.abs(at.crown[0]) + (at.crown[0] ? 8 : 0) + headR + 16)));
  // The colour of its fur, for the little paws that hold things and for the outline of the pixel version.
  const some = [];
  for (let y = y0; y <= y1; y += 3) for (let x = x0; x <= x1; x += 3) { const i = (y * w + x) * 4; if (px[i + 3] > 200) some.push([px[i], px[i + 1], px[i + 2]]); }
  const mid = [0, 1, 2].map((c) => some.map((s) => s[c]).sort((p, q) => p - q)[Math.floor(some.length * 0.6)] ?? 128);
  return { rig, cut, k, foot, base: y1 + 1, at, left, right, tall, headR, eye, mw, rest, weights: W, quads, half, reach, W: wide * 2 + 1, H: Math.ceil(tall) + 26, ground: Math.ceil(tall) + 20,
    fur: paletteOf(`#${mid.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`), tex: new Map(), palette: null };
}

// ---------- poses ----------
/** Belly growth at a fat step 0..9. */
const fatOf = (model, step) => (model.rig.fat === false ? 0 : FAT * (step / 9) ** 0.9);
/** Bend points (cells, y up is negative) in place. `p` = the numbers of one frame, `wt(name, i)` the weight of point i. */
function bend(model, p, step, n, get, wt, out) {
  const { at } = model, fat = fatOf(model, step), sq = p.squash, sx = 1 + 0.012 * sq, sy = 1 - 0.03 * sq, wide = fat + 0.03 * p.jiggle + 0.02 * sq;
  const hx = p.hx * 0.95 + p.lookX * 0.35, hy = p.lookY * 0.55, tilt = p.wobble * 0.05 + p.hx * 0.03 + p.tilt;
  const turns = [['earL', 'earLRoot', -p.ears], ['earR', 'earRRoot', p.ears + p.ear * 0.35], ['tail', 'tailRoot', p.wag * (at.tail && at.tailRoot && at.tail[0] < at.tailRoot[0] ? -1 : 1)]].filter(([name, , a]) => a && at[name]);
  const lift = { pawL: p.liftL, pawR: p.liftR }, puff = p.puff * 0.05;
  for (let i = 0; i < n; i++) {
    let [x, y] = get(i);
    const X = x, Y = y;
    for (const [name, , angle] of turns) {
      const w = smooth(0, 0.65, wt(name, i));
      if (!w) continue;
      const r = at[`${name}Root`], a = angle * w, c = Math.cos(a), s = Math.sin(a), dx = X - r[0], dy = Y - r[1];
      x += r[0] + dx * c - dy * s - X; y += r[1] + dx * s + dy * c - Y;
    }
    for (const name of ['pawL', 'pawR']) if (lift[name] && at[name]) y -= lift[name] * smooth(0, 0.8, wt(name, i));
    const h = wt('head', i);
    if (h) {
      const a = tilt * h, c = Math.cos(a), s = Math.sin(a), dx = (x - at.neck[0]) * (1 + puff * h), dy = y - at.neck[1];
      x = at.neck[0] + dx * c - dy * s + hx * h; y = at.neck[1] + dx * s + dy * c + hy * h;
    }
    x += wt('push', i) * wide;
    x = x * sx - y * p.lean; y = y * sy;
    out[i * 2] = x + p.dx; out[i * 2 + 1] = y + p.dy;
  }
}

// ---------- the picture that is bent: eyes shut, mouth open ... painted into it ----------
/** The cut-out at `res` pixels per cell, premultiplied, once per face. */
function texture(model, res, face) {
  const key = `${res}|${face.eyes}|${face.open}|${face.blush}`;
  if (model.tex.has(key)) return model.tex.get(key);
  const { k, foot, base, at, cut } = model, plain = `${res}|plain`;
  let t = model.tex.get(plain);
  if (!t) {
    const ox = model.left - 1, oy = -model.tall - 1, tw = Math.ceil((model.right - model.left + 2) * res), th = Math.ceil((model.tall + 2) * res), px = new Float32Array(tw * th * 4), step = 1 / (res * k);
    // Average of the source pixels under each texture pixel.
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const sx = (ox + x / res) / k + foot[0], sy = (oy + y / res) / k + base, a0 = Math.max(0, Math.floor(sx)), a1 = Math.min(cut.w - 1, Math.max(Math.floor(sx), Math.ceil(sx + step) - 1)), b0 = Math.max(0, Math.floor(sy)), b1 = Math.min(cut.h - 1, Math.max(Math.floor(sy), Math.ceil(sy + step) - 1)), o = (y * tw + x) * 4;
      let m = 0;
      for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) { const i = (b * cut.w + a) * 4, f = cut.px[i + 3] / 255; px[o] += cut.px[i] * f; px[o + 1] += cut.px[i + 1] * f; px[o + 2] += cut.px[i + 2] * f; px[o + 3] += f; m++; }
      if (m) for (let c = 0; c < 4; c++) px[o + c] /= m;
    }
    model.tex.set(plain, t = { w: tw, h: th, ox, oy, res, px });
  }
  const px = Float32Array.from(t.px), out = { ...t, px };
  paint(model, out, face);
  if (model.tex.size > 24) for (const old of model.tex.keys()) if (old !== plain) { model.tex.delete(old); break; }
  model.tex.set(key, out);
  return out;
}
const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
function paint(model, t, face) {
  const { at, eye } = model, { res } = t;
  const mix = (X, Y, reach, shade) => {
    // shade(dx, dy) = [r, g, b, a] in cells around (X, Y); drawn only where the figure is.
    const u0 = Math.max(0, Math.floor((X - reach - t.ox) * res)), u1 = Math.min(t.w - 1, Math.ceil((X + reach - t.ox) * res)), v0 = Math.max(0, Math.floor((Y - reach - t.oy) * res)), v1 = Math.min(t.h - 1, Math.ceil((Y + reach - t.oy) * res));
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const c = shade(t.ox + (u + 0.5) / res - X, t.oy + (v + 0.5) / res - Y), o = (v * t.w + u) * 4;
      if (!c || c[3] <= 0) continue;
      const a = Math.min(1, c[3]), f = t.px[o + 3];
      for (let i = 0; i < 3; i++) t.px[o + i] = t.px[o + i] * (1 - a) + c[i] * a * f;
    }
  };
  const seen = (X, Y) => { const u = clamp(Math.round((X - t.ox) * res), 0, t.w - 1), v = clamp(Math.round((Y - t.oy) * res), 0, t.h - 1), o = (v * t.w + u) * 4, f = t.px[o + 3]; return f > 0.6 ? [t.px[o] / f, t.px[o + 1] / f, t.px[o + 2] / f] : null; };
  const soft = 0.6 / res;
  if (face.blush && at.eyeL && at.eyeR) for (const [p, s] of [[at.eyeL, -1], [at.eyeR, 1]]) {
    const r = eye * 1.5, X = p[0] + s * eye * 0.5, Y = p[1] + eye * 2.3;
    mix(X, Y, r, (dx, dy) => { const q = hyp(dx / r, dy / (r * 0.6)); return q < 1 ? [255, 122, 122, 0.42 * (1 - q * q)] : null; });
  }
  if (face.eyes && !['open', 'wide'].includes(face.eyes)) for (const [p, side] of [[at.eyeL, -1], [at.eyeR, 1]]) {
    if (!p || !eye) continue;
    const [X, Y] = p, ring = [], core = seen(X, Y), around = [[-2.6, 0], [2.6, 0], [0, -2.6]].map(([a, b]) => seen(X + a * eye, Y + b * eye)).filter(Boolean).map(lum).sort((a, b) => a - b);
    // How far the eye really reaches each way: from its middle to where it is as light as the face.
    // An eye that shines in a dark face (a robot, a black cat) is measured and painted over the other way round.
    const edge = core && around.length ? (lum(core) + around[Math.floor(around.length / 2)]) / 2 : 0, glows = edge && lum(core) > edge + 25, out = (dx, dy) => { let d = 0; while (edge && d < eye * 2.4) { const c = seen(X + dx * (d + 0.05), Y + dy * (d + 0.05)); if (!c || (glows ? lum(c) < edge : lum(c) > edge)) break; d += 0.05; } return d; };
    const rx = clamp(Math.max(out(-1, 0), out(1, 0)), eye * 0.8, eye * 1.8) * 1.12 + 0.25, ry = clamp(Math.max(out(0, -1), out(0, 1)), eye * 0.8, eye * 2.2) * 1.12 + 0.25;
    for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; for (const q of [1.25, 1.55]) { const u = Math.cos(a) * rx * q, v = Math.sin(a) * ry * q, c = seen(X + u, Y + v); if (c) ring.push([u, v, c]); } }
    if (!ring.length) continue;
    // Fur over the eye: the colours around it, nearest ones first. The darkest third is eyeliner or nose and is left out.
    const ranked = [...ring].sort((a, b) => (lum(b[2]) - lum(a[2])) * (glows ? -1 : 1)), usable = ranked.slice(Math.floor(ring.length * 0.12), Math.ceil(ring.length * 0.66));
    const fur = (dx, dy) => { let s = [0, 0, 0], n = 0; for (const [a, b, c] of usable) { const w = 1 / ((a - dx) ** 2 + (b - dy) ** 2 + 0.05 * eye * eye); n += w; for (let i = 0; i < 3; i++) s[i] += c[i] * w; } return s.map((v) => v / n); };
    const mid = fur(0, 0), ink = lum(mid) < 85 ? [246, 232, 220] : INK, wide = Math.max(0.42, eye * 0.3);
    const half = face.eyes === 'sleepy' || face.eyes === 'droop';
    mix(X, Y, Math.max(rx, ry) * 1.2 + 0.3, (dx, dy) => { const q = hyp(dx / rx, dy / ry); if (q > 1.18 || (half && dy > -eye * 0.05)) return null; return [...fur(dx, dy), clamp((1.18 - q) / 0.18, 0, 1)]; });
    if (face.eyes === 'none') continue;
    const line = (pts, c = ink, th = wide) => mix(X, Y, eye * 1.6, (dx, dy) => {
      let d = 1e9;
      for (let i = 1; i < pts.length; i++) { const [ax, ay] = pts[i - 1], [bx, by] = pts[i], vx = bx - ax, vy = by - ay, u = clamp(((dx - ax) * vx + (dy - ay) * vy) / (vx * vx + vy * vy || 1), 0, 1); d = Math.min(d, hyp(dx - ax - vx * u, dy - ay - vy * u)); }
      return [c[0], c[1], c[2], clamp((th / 2 - d) / soft + 0.5, 0, 1)];
    });
    const arc = (up) => Array.from({ length: 9 }, (_, i) => { const u = i / 4 - 1; return [u * eye * 1.05, (up ? -1 : 1) * eye * 0.55 * (1 - u * u) + (up ? eye * 0.25 : -eye * 0.05)]; });
    if (half) line([[-eye * 1.1, -eye * 0.1], [eye * 1.1, -eye * 0.1]]);
    else if (face.eyes === 'closed') line(arc(false));
    else if (face.eyes === 'squeeze' || face.eyes === 'dizzy') line([[side * eye * 0.8, -eye * 0.7], [-side * eye * 0.7, 0], [side * eye * 0.8, eye * 0.7]]);
    else if (face.eyes === 'star') mix(X, Y, eye * 1.6, (dx, dy) => { const a = Math.atan2(dy, dx), r = eye * 1.35 * (0.62 + 0.38 * Math.cos(5 * (a + Math.PI / 2))); return [255, 206, 66, clamp((r - hyp(dx, dy)) / soft + 0.5, 0, 1)]; });
    else if (face.eyes === 'heart') mix(X, Y, eye * 1.7, (dx, dy) => { const x = dx / (eye * 1.15), y = -dy / (eye * 1.15) + 0.1, q = (x * x + y * y - 1) ** 3 - x * x * y * y * y; return [255, 92, 124, q < 0 ? 1 : 0]; });
    else line(arc(true));
  }
  if (face.open && at.mouth) {
    const s = Math.max(eye * 1.25, model.headR * 0.13), rx = s * (0.75 + 0.15 * face.open), ry = s * (0.2 + 0.27 * face.open), Y = at.mouth[1] + ry * 0.55;
    mix(at.mouth[0], Y, Math.max(rx, ry) + 0.6, (dx, dy) => {
      const q = hyp(dx / rx, dy / ry), a = clamp((1 - q) * Math.min(rx, ry) / soft + 0.5, 0, 1);
      if (a <= 0) return null;
      return dy > ry * 0.15 && hyp(dx / (rx * 0.75), (dy - ry * 0.75) / (ry * 0.75)) < 1 ? [255, 150, 168, a] : [120, 44, 60, a];
    });
  }
}

// ---------- one frame ----------
/** The numbers one frame needs, from a pose in the language of art.mjs. */
export function numbers(pose = {}) {
  const up = pose.paws === 'up' ? 3 + (pose.pawUp ?? 0) : pose.paws === 'mouth' ? 2 : 0, wave = pose.paws === 'wave' ? 3.5 + (pose.pawUp ?? 0) * 1.2 : 0;
  return {
    squash: pose.squash ?? 0, dx: pose.dx ?? 0, dy: pose.dy ?? 0, hx: pose.hx ?? 0, jiggle: pose.jiggle ?? 0, wobble: pose.wobble ?? 0, hop: pose.hop ?? 0, ear: pose.ear ?? 0, lookX: pose.lookX ?? 0, lookY: pose.lookY ?? 0,
    puff: pose.puff ?? 0, lean: pose.lean ?? (pose.dx ?? 0) * 0.03 + (pose.foot ?? 0) * 0.035 + (pose.paws === 'wave' ? ((pose.pawUp ?? 0) - 2) * 0.02 : 0), tilt: pose.tilt ?? 0, ears: pose.ears ?? 0, wag: pose.wag ?? 0,
    liftL: up + (pose.tap === -1 ? 2 : 0) + (pose.foot === -1 ? 1.8 : 0) - (pose.air ? 1 : 0), liftR: up + wave + (pose.tap === 1 ? 2 : 0) + (pose.foot === 1 ? 1.8 : 0) - (pose.air ? 1 : 0),
  };
}
const mouthOf = (pose) => pose.open || (pose.mouth === 'joy' ? 1.2 : pose.mouth === 'o' ? 0.8 : 0);

/** Rows close to the floor, for the shadow. */
const tallest = (model) => model.tall * 0.35;
let big = null, small = null;
/** Draw one frame: { w, h, px } with `per` picture pixels per cell. look = { hat }, pose as in art.mjs (numbers may lie in between). */
export function drawRig(model, look, step, pose = {}, per = 3) {
  const { W, H, ground, at, mw, rest, weights, quads } = model, pixel = model.rig.style === 'pixel', S = pixel ? 1 : per, SS = pixel ? 4 : 2, res = S * SS;
  const w = Math.round(W * S), h = Math.round(H * S), p = numbers(pose);
  if (isOdd(pose)) return { w, h, px: twist(drawRig(model, look, step, plain(pose), per).px, w, h, S, pose, W / 2 + p.dx, ground, !pixel) };
  p.eyes = pose.eyes ?? 'open';
  const cx = (W / 2) * res, gy = ground * res, n = rest.length / 2, pts = new Float32Array(n * 2);
  bend(model, p, step, n, (i) => [rest[i * 2], rest[i * 2 + 1]], (name, i) => weights[name]?.[i] ?? 0, pts);
  const t = texture(model, res, pixel ? { eyes: 'none', open: 0, blush: 0 } : { eyes: p.eyes, open: Math.round(mouthOf(pose) * 5) / 5, blush: pose.blush ? 1 : 0 });
  // Only the part of the picture the figure really covers is cleared, filled and shrunk.
  let bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9;
  for (const a of quads) for (const i of [a, a + 1, a + mw, a + mw + 1]) { const x = pts[i * 2] * res + cx, y = pts[i * 2 + 1] * res + gy; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  const fx0 = clamp(Math.floor(bx0 / SS), 0, w - 1), fx1 = clamp(Math.ceil(bx1 / SS), 0, w - 1), fy0 = clamp(Math.floor(by0 / SS), 0, h - 1), fy1 = clamp(Math.ceil(by1 / SS), 0, h - 1), vw = (fx1 - fx0 + 1) * SS, vh = (fy1 - fy0 + 1) * SS, ox = fx0 * SS, oy = fy0 * SS;
  if (!big || big.length < vw * vh * 4) big = new Float32Array(vw * vh * 4); else big.fill(0, 0, vw * vh * 4);
  const out4 = big, tp = t.px, tw = t.w, th4 = t.w * 4;
  const tri = (a, b, c) => {
    const ax = pts[a * 2] * res + cx - ox, ay = pts[a * 2 + 1] * res + gy - oy, bx = pts[b * 2] * res + cx - ox, by = pts[b * 2 + 1] * res + gy - oy, dx = pts[c * 2] * res + cx - ox, dy = pts[c * 2 + 1] * res + gy - oy;
    const area = (bx - ax) * (dy - ay) - (dx - ax) * (by - ay);
    if (Math.abs(area) < 1e-6) return;
    const au = (rest[a * 2] - t.ox) * t.res - 0.5, av = (rest[a * 2 + 1] - t.oy) * t.res - 0.5, bu = (rest[b * 2] - t.ox) * t.res - 0.5 - au, bv = (rest[b * 2 + 1] - t.oy) * t.res - 0.5 - av, cu = (rest[c * 2] - t.ox) * t.res - 0.5 - au, cv = (rest[c * 2 + 1] - t.oy) * t.res - 0.5 - av;
    const X0 = Math.max(0, Math.ceil(Math.min(ax, bx, dx) - 0.5)), X1 = Math.min(vw - 1, Math.floor(Math.max(ax, bx, dx) - 0.5)), Y0 = Math.max(0, Math.ceil(Math.min(ay, by, dy) - 0.5)), Y1 = Math.min(vh - 1, Math.floor(Math.max(ay, by, dy) - 0.5));
    const kbx = (dy - ay) / area, kby = -(dx - ax) / area, kcx = -(by - ay) / area, kcy = (bx - ax) / area;
    for (let y = Y0; y <= Y1; y++) {
      let wb = (X0 + 0.5 - ax) * kbx + (y + 0.5 - ay) * kby, wc = (X0 + 0.5 - ax) * kcx + (y + 0.5 - ay) * kcy, q = (y * vw + X0) * 4;
      for (let x = X0; x <= X1; x++, wb += kbx, wc += kcx, q += 4) {
        if (wb < -1e-5 || wc < -1e-5 || wb + wc > 1.00001) continue;
        const u = au + wb * bu + wc * cu, v = av + wb * bv + wc * cv, i = u | 0, j = v | 0;
        if (u < 0 || v < 0 || i >= tw - 1 || j >= t.h - 1) continue;
        const o = (j * tw + i) * 4, fu = u - i, fv = v - j, k3 = fu * fv, k1 = fu - k3, k2 = fv - k3, k0 = 1 - fu - k2, r = o + th4, f = tp[o + 3] * k0 + tp[o + 7] * k1 + tp[r + 3] * k2 + tp[r + 7] * k3;
        if (f <= out4[q + 3] * 0.98) continue;
        const back = f < 1 ? 1 - f : 0;
        out4[q] = out4[q] * back + tp[o] * k0 + tp[o + 4] * k1 + tp[r] * k2 + tp[r + 4] * k3;
        out4[q + 1] = out4[q + 1] * back + tp[o + 1] * k0 + tp[o + 5] * k1 + tp[r + 1] * k2 + tp[r + 5] * k3;
        out4[q + 2] = out4[q + 2] * back + tp[o + 2] * k0 + tp[o + 6] * k1 + tp[r + 2] * k2 + tp[r + 6] * k3;
        if (f > out4[q + 3]) out4[q + 3] = f;
      }
    }
  };
  for (const a of quads) { tri(a, a + 1, a + mw); tri(a + 1, a + mw + 1, a + mw); }

  // Down to the real size.
  if (!small || small.length !== w * h * 4) small = new Float32Array(w * h * 4); else small.fill(0);
  const fig = small, many = 1 / (SS * SS);
  for (let y = 0; y < vh; y++) { const line = (fy0 + ((y / SS) | 0)) * w + fx0; let q = y * vw * 4; for (let x = 0; x < vw; x++, q += 4) { if (!out4[q + 3]) continue; const o = (line + ((x / SS) | 0)) * 4; fig[o] += out4[q] * many; fig[o + 1] += out4[q + 1] * many; fig[o + 2] += out4[q + 2] * many; fig[o + 3] += out4[q + 3] * many; } }
  const box = [Math.max(0, fx0 - 6), Math.max(0, fy0 - 6), Math.min(w - 1, fx1 + 6), Math.min(h - 1, fy1 + 6)];
  const point = (name, extra) => { const src = at[name]; if (!src) return null; const o = [0, 0]; bend(model, p, step, 1, () => src, (part) => (extra ?? { head: 1 })[part] ?? 0, o); return [o[0] + W / 2, o[1] + ground]; };
  const carried = model.push ??= near(model, 'push', at.neck), onHead = { head: 1, push: carried }, crown = point('crown', onHead);
  const out = globalThis.Buffer ? Buffer.alloc(w * h * 4) : new Uint8Array(w * h * 4);
  const lay = (x, y, c, a) => {
    if (a <= 0 || x < 0 || y < 0 || x >= w || y >= h) return;
    const o = (y * w + x) * 4;
    if (a >= 1) { out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255; return; }
    const f = out[o + 3] / 255, g = a + f * (1 - a);
    for (let e = 0; e < 3; e++) out[o + e] = Math.round((c[e] * a + out[o + e] * f * (1 - a)) / g);
    out[o + 3] = Math.round(g * 255);
  };

  let lo = 1e9, hi = -1e9;
  for (const a of quads) for (const i of [a, a + 1]) if (rest[i * 2 + 1] > -tallest(model)) { lo = Math.min(lo, pts[i * 2]); hi = Math.max(hi, pts[i * 2]); }
  const L = lo * S, R = hi * S;
  if (!pose.air && !pose.bare) for (let y = -1.1 * S; y < 1.4 * S; y++) for (let x = L; x < R; x++) { const q = hyp((x - (L + R) / 2) / ((R - L) / 2 + 0.5), y / (1.2 * S)); if (q < 1) lay(Math.round(x + (W / 2) * S), Math.round(y + ground * S), [30, 22, 38], (pixel ? 0.22 : 0.3 * (1 - q)) * (1 + Math.min(0, p.dy) * 0.12)); }
  if (pixel) pixels(model, fig, w, h, lay); else sticker(fig, w, h, S, lay, box);

  // Face of the pixel version, hat, things it holds and what flies around it: cells, blown up to picture pixels.
  const blow = (cv, ox, oy, Z = S) => { const X = Math.round(ox * S), Y = Math.round(oy * S); for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++) { const i = (y * cv.w + x) * 4, a = cv.px[i + 3]; if (a) for (let v = 0; v < Z; v++) for (let u = 0; u < Z; u++) lay(X + x * Z + u, Y + y * Z + v, cv.px.subarray(i, i + 3), a / 255); } };
  const line = pixel ? model.fur.line : INK, hair = { '#': line, b: model.fur.light, s: model.fur.base };
  if (pixel && (at.eyeL || at.eyeR)) {
    const cv = new Canvas(w, h), rows = EYES[p.eyes] ?? EYES.open;
    for (const [name, side] of [['eyeL', -1], ['eyeR', 1]]) {
      const e = point(name, onHead);
      if (!e) continue;
      const flip = side > 0 && ['squeeze', 'droop'].includes(p.eyes), x = Math.round(e[0] - 1.5), y = Math.round(e[1] - 2);
      cv.art(x, y, flip ? rows.map((r) => [...r].reverse().join('')) : rows, { '#': INK, g: rgb('#6B4A55'), w: rgb('#FFFFFF'), '-': line, y: rgb('#FFC93C'), h: rgb('#FF6F8B') });
    }
    if (at.mouth && mouthOf(pose) >= 0.8) { const m = point('mouth', onHead), o = Math.min(3, Math.ceil(mouthOf(pose))); cv.art(Math.round(m[0]) - 2, Math.round(m[1]), [['.mm.'], ['mmmm', '.tt.'], ['mmmm', 'mttm', '.tt.']][o - 1], { m: rgb('#8E3B4C'), t: rgb('#FF9AAB') }); }
    blow(cv, 0, 0);
  }
  // Things for the head and the paws grow with the head, in whole picture pixels.
  const Z = Math.max(1, Math.floor(S * clamp(model.headR / 11.5, 0.7, 1.7) + (pixel ? 0.3 : 0.5))), chest = point('body', { push: 0 });
  if (pose.prop) { const hold = new Canvas(24, 14); holds(hold, pose, 12, 11, hair, line); blow(hold, chest[0] - (12 * Z) / S, ground - (12 * Z) / S, Z); }
  const hat = hatOf(look);
  if (hat) { const hw = Math.max(...hat.rows.map((r) => r.length)), cv = new Canvas(hw + 4, 20); wears(cv, look, Math.floor((hw + 4) / 2), 17, line); const z = Z / S; blow(cv, crown[0] - ((hw + 4) / 2) * z + p.wobble * 0.5, crown[1] - 16.3 * z - p.hop, Z); }
  if (pose.fx?.length || pose.hot) {
    const cv = new Canvas(W, H), m = point('mouth', onHead) ?? [crown[0], crown[1] + model.headR];
    around(cv, pose, { top: Math.round(crown[1]), low: ground - 1, fx: Math.round(crown[0]), cx: Math.round(W / 2 + p.dx), hw: Math.round(Math.max(-L, R) / S), my: Math.round(m[1]), side: Math.round(clamp(model.headR * 1.15, 8, 15)), ground, line });
    blow(cv, 0, 0);
  }
  return { w, h, px: out };
}
/** The value of a weight at a point, taken from the nearest mesh corner. */
function near(model, name, p) {
  let best = 0, d = 1e9;
  for (let i = 0; i < model.rest.length / 2; i++) { const q = hyp(model.rest[i * 2] - p[0], model.rest[i * 2 + 1] - p[1]); if (q < d) { d = q; best = i; } }
  return model.weights[name][best];
}

/** A photo as a sticker: white rim and a thin dark line, so it reads on any wallpaper and a rough cut does not show. */
function sticker(fig, w, h, S, lay, [x0, y0, x1, y1]) {
  const W = x1 - x0 + 1, H = y1 - y0 + 1, far = new Float32Array(W * H).fill(99), rim = 0.75 * S, ink = 0.36 * S, reach = rim + ink + 1;
  // Distance to the figure, two sweeps.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = fig[((y + y0) * w + x + x0) * 4 + 3]; if (a > 0.5) far[y * W + x] = 0; else if (a > 0.02) far[y * W + x] = 1 - a; }
  for (let y = 1; y < H - 1; y++) for (let i = y * W + 1, e = i + W - 2; i < e; i++) { let d = far[i]; if (!d) continue; d = Math.min(d, far[i - 1] + 1, far[i - W] + 1, far[i - W - 1] + 1.414, far[i - W + 1] + 1.414); far[i] = d; }
  for (let y = H - 2; y > 0; y--) for (let i = y * W + W - 2, e = y * W; i > e; i--) { let d = far[i]; if (!d) continue; d = Math.min(d, far[i + 1] + 1, far[i + W] + 1, far[i + W + 1] + 1.414, far[i + W - 1] + 1.414); far[i] = d; }
  const paper = [255, 253, 250], c = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = far[y * W + x];
    if (d > reach) continue;
    const X = x + x0, Y = y + y0, i = (Y * w + X) * 4, a = fig[i + 3];
    if (a < 0.98) { lay(X, Y, INK, clamp(rim + ink + 0.5 - d, 0, 1)); lay(X, Y, paper, clamp(rim + 0.5 - d, 0, 1)); }
    if (a > 0.01) { c[0] = fig[i] / a; c[1] = fig[i + 1] / a; c[2] = fig[i + 2] / a; lay(X, Y, c, Math.min(1, a)); }
  }
}
/** The same figure as pixel art: a small palette of its own colours and a dark outline. */
function pixels(model, fig, w, h, lay) {
  const lively = (r, g, b) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; return [r, g, b].map((v) => clamp((l + (v - l) * 1.1 - 128) * 1.1 + 132, 0, 255)); };
  if (!model.palette) {
    // k-means on the picture itself, started with evenly spaced shades.
    const t = texture(model, 4, { eyes: 'none', open: 0, blush: 0 }), all = [];
    for (let i = 0; i < t.w * t.h; i += 3) { const a = t.px[i * 4 + 3]; if (a > 0.9) all.push(lively(t.px[i * 4] / a, t.px[i * 4 + 1] / a, t.px[i * 4 + 2] / a)); }
    all.sort((a, b) => lum(a) - lum(b));
    let mid = Array.from({ length: 11 }, (_, i) => all[Math.floor(((i + 0.5) / 11) * all.length)] ?? [128, 128, 128]);
    for (let round = 0; round < 8; round++) {
      const sum = mid.map(() => [0, 0, 0, 0]);
      for (const c of all) { const s = sum[nearest(mid, c)]; s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; s[3]++; }
      mid = mid.map((m, i) => (sum[i][3] ? sum[i].slice(0, 3).map((v) => v / sum[i][3]) : m));
    }
    model.palette = mid.map((m) => m.map(Math.round));
  }
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && fig[(y * w + x) * 4 + 3] > 0.45;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (on(x, y)) { const o = (y * w + x) * 4, a = fig[o + 3]; lay(x, y, model.palette[nearest(model.palette, lively(fig[o] / a, fig[o + 1] / a, fig[o + 2] / a))], 1); }
    else if (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) lay(x, y, model.fur.line, 1);
  }
}
const nearest = (list, c) => { let best = 0, d = 1e9; for (let i = 0; i < list.length; i++) { const m = list[i], q = 0.3 * (m[0] - c[0]) ** 2 + 0.59 * (m[1] - c[1]) ** 2 + 0.11 * (m[2] - c[2]) ** 2; if (q < d) { d = q; best = i; } } return best; };

// ---------- moves: the poses of art.mjs with everything in between ----------
const FLOW = ['squash', 'dx', 'dy', 'hx', 'jiggle', 'wobble', 'hop', 'ear', 'lookX', 'lookY', 'puff', 'pawUp', 'tilt', 'lean', 'xs', 'ys', 'rot', 'wave', 'split'], HAPPY = ['happy', 'heart', 'star'];
const cache = new Map();
/** { loop, at, frames: [[pose, ms]] } of one animation, eased to about 16 pictures a second (8 while it only breathes or sleeps: that runs all day), with ears and tail that swing after. */
export function smoothMove(name) {
  if (cache.has(name)) return cache.get(name);
  const a = ANIMS[name], keys = a.frames, frames = [], TICK = name.startsWith('idle') || name === 'sleep' || name === 'dnd' ? 125 : 62;
  // A full turn is no turn: it is reached going forward, and left without winding back.
  const value = (pose, f, from = false) => (from && f === 'rot' && pose.rot % 24 === 0 ? 0 : pose[f] ?? 0);
  let at = 0;
  const run = (prev, pose, ms, i) => {
    const change = Math.max(...FLOW.map((f) => Math.abs(value(pose, f) - value(prev, f, true))));
    const ease = change ? Math.min(ms, change <= 1 && ms > 300 ? 720 : 190) : 0, n = Math.max(change ? 1 : 0, Math.round(ease / TICK));
    if (i === a.at) at = frames.length;
    for (let s = 1; s <= n; s++) { const u = smooth(0, 1, s / n), mid = { ...pose }; for (const f of FLOW) mid[f] = value(prev, f, true) + (value(pose, f) - value(prev, f, true)) * u; frames.push([mid, ease / n]); }
    const left = ms - ease;
    if (left > 5 || !n) frames.push([{ ...pose }, Math.max(left, 30)]);
  };
  const first = a.loop ? keys.at(-1)[0] : {};
  // A tap answers a key at once.
  if (name.startsWith('tap')) frames.push([{ ...keys[0][0] }, keys[0][1]]); else keys.forEach(([pose, ms], i) => run(i ? keys[i - 1][0] : first, pose, ms, i));
  if (!a.loop && !name.startsWith('tap')) run(keys.at(-1)[0], {}, 120, -1);

  // Ears hang on a spring that the head shakes; the tail wags when it is happy and sways a little otherwise.
  const total = frames.reduce((s, f) => s + f[1], 0), calm = name.startsWith('idle') || ['sleep', 'dnd', 'work'].includes(name), happy = keys.some(([p]) => HAPPY.includes(p.eyes));
  const beat = calm ? total / Math.max(1, Math.round(total / 1380)) : total / Math.max(1, Math.round(total / 420)), sway = name === 'sleep' || name === 'dnd' ? 0 : happy && !calm ? 0.34 : calm ? 0.1 : 0.05;
  let ear = 0, speed = 0, lastY = null, lastV = 0;
  for (let round = a.loop ? 0 : 1; round < 2; round++) {
    let time = 0;
    for (const [pose, ms] of frames) {
      const y = (pose.dy ?? 0) + (pose.squash ?? 0) * 0.9 + Math.abs(pose.dx ?? 0) * 0.3, dt = Math.min(ms, 120) / 1000, v = lastY === null ? 0 : (y - lastY) / dt;
      speed += (-190 * ear - 15 * speed + (v - lastV) * 0.55) * Math.min(dt, 0.05); ear = clamp(ear + speed * Math.min(dt, 0.05) * 2, -0.45, 0.45);
      lastV = v; lastY = y; time += ms;
      pose.ears = calm ? 0 : Math.round(ear * 16) / 16 || 0;
      pose.wag = Math.round(sway * Math.sin((time / beat) * Math.PI * 2) * 30) / 30 || 0;
      // Nobody sees ears swing in a picture that is bent as a whole; without it far fewer pictures are needed.
      if (isOdd(pose)) pose.ears = pose.wag = 0;
    }
  }
  // Whole tenths only, so that equal moments share one picture.
  const out = [];
  let swap = 0;
  frames.forEach(([pose, ms], i) => {
    const p = {};
    for (const [f, v] of Object.entries(pose)) { const r = FLOW.includes(f) ? Math.round(v * 5) / 5 || 0 : v; if (r !== 0 && r !== undefined && !(Array.isArray(r) && !r.length)) p[f] = r; }
    const key = JSON.stringify(Object.entries(p).sort()), last = out.at(-1);
    if (i === at) swap = out.length;
    if (last && last.key === key && i !== at) last.ms += ms; else out.push({ key, p, ms });
  });
  const move = { loop: !!a.loop, at: a.at ? swap : 0, frames: out.map((f) => [f.p, Math.round(f.ms), f.key]) };
  cache.set(name, move);
  return move;
}
export const MOVES = Object.keys(ANIMS);

/** Where the speech bubble goes: the first row the figure (with its hat) reaches at rest. */
export function topOfRig(model, look) {
  const hat = hatOf(look), crown = Math.floor(model.at.crown[1] + model.ground), tip = model.ground - Math.ceil(model.tall), z = clamp(model.headR / 11.5, 0.7, 1.7);
  return Math.max(2, Math.min(tip - 2, hat ? Math.floor(crown - (hat.rows.length - hat.sit + (hat.float ?? 0) + 1) * z) : tip - 2));
}
export { HATS };
