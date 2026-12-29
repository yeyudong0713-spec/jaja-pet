// Finds the joints of a cut-out figure by itself: eyes, head, neck, ears, tail, paws. Only looks at the outline and at light and dark;
// `hints` (points found by a pose model, or dragged by the user) win over every guess; hints.face is where the user pointed at the face, and
// everything on the head is then looked for around there. Pure maths, also used by the workshop page.
import { tr } from '../lang.mjs';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = Math.hypot;

/** A small version of the figure: brightness and mask, longest side `side`. */
function shrink({ w, h, px }, side) {
  let x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 100) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0 || y1 <= y0) return null;
  const s = Math.max(1, Math.max(x1 - x0 + 1, y1 - y0 + 1) / side), gw = Math.ceil((x1 - x0 + 1) / s), gh = Math.ceil((y1 - y0 + 1) / s), light = new Float32Array(gw * gh), on = new Uint8Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    let l = 0, a = 0, n = 0;
    for (let y = Math.floor(y0 + j * s); y < y0 + (j + 1) * s && y < h; y++) for (let x = Math.floor(x0 + i * s); x < x0 + (i + 1) * s && x < w; x++) { const o = (y * w + x) * 4, f = px[o + 3] / 255; l += (0.3 * px[o] + 0.59 * px[o + 1] + 0.11 * px[o + 2]) * f; a += f; n++; }
    on[j * gw + i] = a / n > 0.45 ? 1 : 0; light[j * gw + i] = a ? l / a : 0;
  }
  return { gw, gh, light, on, back: (p) => [x0 + (p[0] + 0.5) * s, y0 + (p[1] + 0.5) * s], to: (p) => [(p[0] - x0) / s - 0.5, (p[1] - y0) / s - 0.5], s };
}

/** Sums over any rectangle in one step. */
function table(f, w, h) {
  const t = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += f(y * w + x); t[(y + 1) * (w + 1) + x + 1] = t[y * (w + 1) + x + 1] + row; } }
  return (x0, y0, x1, y1) => { x0 = clamp(x0, 0, w); x1 = clamp(x1, 0, w); y0 = clamp(y0, 0, h); y1 = clamp(y1, 0, h); return t[y1 * (w + 1) + x1] - t[y0 * (w + 1) + x1] - t[y1 * (w + 1) + x0] + t[y0 * (w + 1) + x0]; };
}

/** Two dark round spots at about the same height with a face around them. at, reach: only look there. Returns { pair: { l, r, size, nose, score } or null, spots }. */
function eyes(g, at = null, reach = 0) {
  const { gw, gh, light, on } = g, lit = table((i) => light[i] * on[i], gw, gh), area = table((i) => on[i], gw, gh), spots = [];
  const mean = (x, y, r) => { const n = area(x - r, y - r, x + r + 1, y + r + 1); return n ? [lit(x - r, y - r, x + r + 1, y + r + 1) / n, n / (2 * r + 1) ** 2] : [0, 0]; };
  for (const r of [1, 2, 3, 4, 6, 8]) {
    const out = Math.round(r * 2.1) + 1, resp = new Float32Array(gw * gh);
    for (let y = out; y < gh - 2; y++) for (let x = out; x < gw - out; x++) {
      if (!on[y * gw + x]) continue;
      const [m, full] = mean(x, y, r), [M, F] = mean(x, y, out);
      if (full < 0.98 || F < 0.86) continue;
      const nIn = (2 * r + 1) ** 2, nOut = F * (2 * out + 1) ** 2, ring = (M * nOut - m * nIn) / (nOut - nIn);
      // A spot, not a stripe: every side has to be lighter.
      const side = Math.min(mean(x - 2 * r - 1, y, r)[0], mean(x + 2 * r + 1, y, r)[0], mean(x, y - 2 * r - 1, r)[0] + 12, mean(x, y + 2 * r + 1, r)[0] + 12) - m;
      if (ring - m > 14 && side > 6) resp[y * gw + x] = ((ring - m) + side) / (ring + 40);
    }
    for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
      const v = resp[y * gw + x];
      if (!v) continue;
      let top = true;
      for (let j = -r; j <= r && top; j++) for (let i = -r; i <= r; i++) { const X = x + i, Y = y + j; if ((i || j) && X >= 0 && Y >= 0 && X < gw && Y < gh && (resp[Y * gw + X] > v || (resp[Y * gw + X] === v && (j < 0 || (j === 0 && i < 0))))) { top = false; break; } }
      if (top && (!at || hyp(x - at[0], y - at[1]) < reach * 1.3)) spots.push({ x, y, r, v, ink: mean(x, y, r)[0] });
    }
  }
  spots.sort((a, b) => b.v - a.v);
  const some = spots.slice(0, 70);
  let best = null;
  for (let i = 0; i < some.length; i++) for (let j = 0; j < some.length; j++) {
    const a = some[i], b = some[j], dx = b.x - a.x, dy = b.y - a.y, d = hyp(dx, dy), r = (a.r + b.r) / 2;
    if (dx <= 0 || Math.abs(dy) > dx * 0.45 || Math.max(a.r, b.r) > Math.min(a.r, b.r) * 1.7 + 0.6 || d < r * 2.8 || d > r * 14 + 6 || (at ? d < reach * 0.3 || d > reach * 1.8 : d < gw * 0.07)) continue;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, ux = dx / d, uy = dy / d;
    const off = at ? hyp(mx - at[0], my - at[1]) / reach : 0;
    if (at ? off > 0.8 : my > gh * 0.8) continue;
    // An animal seen from the side has its head at one end; two spots in the middle of it are its coat, unless the face is very clear. (No face is 1.3 times as wide as high.)
    const amid = !at && gw > gh * 1.2 && (d < gw * 0.36 || gw > gh * 1.3) && Math.abs(mx / gw - 0.5) < 0.24 ? 0.25 : 0;
    // The face is the same on both sides of the line between the eyes.
    let diff = 0, n = 0, out = 0;
    for (let v = -0.7; v <= 1.3; v += 0.12) for (let u = 0.08; u <= 1.1; u += 0.12) {
      const p = (s) => { const X = Math.round(mx + (s * u * ux - v * uy) * d), Y = Math.round(my + (s * u * uy + v * ux) * d); return X >= 0 && Y >= 0 && X < gw && Y < gh && on[Y * gw + X] ? light[Y * gw + X] : -1; };
      const p1 = p(-1), p2 = p(1);
      if (p1 < 0 !== p2 < 0) out++; else if (p1 >= 0) diff += Math.abs(p1 - p2);
      n++;
    }
    const nose = some.filter((s) => { const X = s.x - mx, Y = s.y - my, along = (X * ux + Y * uy) / d, down = (Y * ux - X * uy) / d; return Math.abs(along) < 0.2 && down > 0.25 && down < 1.1; }).sort((p, q) => q.v - hyp(q.x - mx, q.y - my) / d * 0.5 - p.v + hyp(p.x - mx, p.y - my) / d * 0.5)[0];
    const inkA = mean(a.x, a.y, a.r)[0], inkB = mean(b.x, b.y, b.r)[0];
    const score = Math.min(a.v, b.v) * 1.3 - Math.abs(a.v - b.v) * 0.3 - (diff / n) / 90 - (out / n) * 0.8 - Math.abs(inkA - inkB) / 160 - Math.abs(dy) / dx * 0.5 + (nose ? 0.18 + nose.v * 0.15 : 0) + Math.min(0.25, (r / gw) * 4) - (at ? off * 0.4 : (my / gh) * 0.35) - amid;
    if (!best || score > best.score) best = { l: [a.x, a.y], r: [b.x, b.y], size: r, nose: nose && [nose.x, nose.y], score, d };
  }
  return { pair: best && best.score > 0.3 ? best : null, spots: some };
}

function geo(g, start) {
  const { gw, gh, on } = g, d = new Float32Array(gw * gh).fill(1e9), sx = clamp(Math.round(start[0]), 0, gw - 1), sy = clamp(Math.round(start[1]), 0, gh - 1);
  let s = sy * gw + sx;
  if (!on[s]) { let near = 1e9; for (let i = 0; i < on.length; i++) if (on[i]) { const q = hyp((i % gw) - sx, Math.floor(i / gw) - sy); if (q < near) { near = q; s = i; } } }
  d[s] = 0;
  let front = [s];
  while (front.length) {
    const next = [];
    for (const i of front) { const x = i % gw, y = Math.floor(i / gw); for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const X = x + u, Y = y + v; if ((!u && !v) || X < 0 || Y < 0 || X >= gw || Y >= gh) continue; const j = Y * gw + X, c = d[i] + (u && v ? 1.414 : 1); if (on[j] && c < d[j] - 1e-4) { d[j] = c; next.push(j); } } }
    front = next;
  }
  return d;
}
/** How thick the figure is around each point (distance to its edge). */
function thick({ gw, gh, on }) {
  const d = Float32Array.from(on, (v) => (v ? 1e6 : 0)), at = (x, y) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : d[y * gw + x]);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (on[y * gw + x]) d[y * gw + x] = Math.min(at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.41, at(x + 1, y - 1) + 1.41);
  for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) if (on[y * gw + x]) d[y * gw + x] = Math.min(d[y * gw + x], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.41, at(x - 1, y + 1) + 1.41);
  return d;
}

/**
 * The joints of a figure, in pixels of the picture given: { joints, headR, eye, sure, kind }.
 * kind: 'front' (sits facing us), 'side' (stands sideways), 'face' (only a head). sure: 0..1, how much of it was really seen.
 */
export function findJoints(cut, hints = {}) {
  const g = shrink(cut, 150);
  if (!g) throw new Error(tr`这张图里没有找到主角`);
  const { gw, gh, on, light } = g, is = (x, y) => { x = Math.round(x); y = Math.round(y); return x >= 0 && y >= 0 && x < gw && y < gh && on[y * gw + x] === 1; };
  const hint = Object.fromEntries(Object.entries(hints).filter(([, p]) => Array.isArray(p)).map(([n, p]) => [n, g.to(p)]));
  const T = thick(g), stoutest = Math.max(...T), long = gw > gh * 1.2;
  /** The roundest place next to a point: [x, y, how far to the edge]. */
  const lump = (p) => {
    let best = -1e9, spot = [p[0], p[1], 1];
    for (let y = Math.max(0, Math.round(p[1] - stoutest)); y < Math.min(gh, p[1] + stoutest); y++) for (let x = Math.max(0, Math.round(p[0] - stoutest)); x < Math.min(gw, p[0] + stoutest); x++) {
      const q = hyp(x - p[0], y - p[1]), v = T[y * gw + x]; if (q < v * 0.95 && v - q * 0.55 > best) { best = v - q * 0.55; spot = [x, y, v]; }
    }
    return spot;
  };
  // Where the user pointed at the face, moved onto the figure when it was beside it, and how big the head there can be.
  let at = hint.face ?? null, reach = 0;
  delete hint.face;
  if (at) {
    if (!is(...at)) { let near = 1e9, p = at; for (let i = 0; i < on.length; i++) if (on[i]) { const x = i % gw, y = Math.floor(i / gw), q = hyp(x - at[0], y - at[1]); if (q < near) { near = q; p = [x, y]; } } at = p; }
    reach = clamp(Math.min(lump(at)[2] * 1.25, T[Math.round(at[1]) * gw + Math.round(at[0])] * 1.7 + 2), Math.max(gw, gh) * 0.07, gh * 0.42);
  }
  // Small eyes only show on a finer grid, big ones only on the coarse one.
  const fine = shrink(cut, 260), f = fine.s / g.s, move = (p) => g.to(fine.back(p));
  const seek = (at) => {
    const seen = eyes(g, at, reach);
    // Glowing eyes in a dark face (a robot, a black cat): the same search in the negative, only believed when they really shine and beat the dark ones.
    const night = eyes({ ...g, light: light.map((v) => 255 - v) }, at, reach).pair;
    if (night && [night.l, night.r].every(([x, y]) => light[y * gw + x] > 130) && night.score > (seen.pair?.score ?? 0.45) + 0.05 && aura(night) < 95) seen.pair = night;
    if (f >= 0.85) return seen;
    const more = eyes(fine, at && fine.to(g.back(at)), reach / f), p = more.pair;
    if (p && !(seen.pair?.score >= p.score)) seen.pair = { ...p, l: move(p.l), r: move(p.r), nose: p.nose && move(p.nose), size: p.size * f, d: p.d * f };
    if (at) seen.spots.push(...more.spots.map((s) => { const [x, y] = move([s.x, s.y]).map(Math.round); return { ...s, x: clamp(x, 0, gw - 1), y: clamp(y, 0, gh - 1), r: s.r * f }; }));
    return seen;
  };
  /** How light the face is right around two eyes. */
  const aura = (p) => { const l = []; for (const [x, y] of [p.l, p.r]) for (let a = 0; a < 12; a++) { const X = Math.round(x + Math.cos(a / 6 * Math.PI) * (p.size * 2.4 + 1)), Y = Math.round(y + Math.sin(a / 6 * Math.PI) * (p.size * 2.4 + 1)); l.push(is(X, Y) ? light[Y * gw + X] : 255); } return l.sort((a, b) => a - b)[Math.floor(l.length * 0.6)]; };
  let seen = seek(null);
  // Two eyes found without help with the click between them: those are the ones. Any other pair is what the user calls wrong.
  if (at && !(seen.pair && hyp((seen.pair.l[0] + seen.pair.r[0]) / 2 - at[0], (seen.pair.l[1] + seen.pair.r[1]) / 2 - at[1]) < seen.pair.d * 0.8)) seen = seek(at);
  let face = hint.eyeL && hint.eyeR ? { l: hint.eyeL, r: hint.eyeR, d: hyp(hint.eyeR[0] - hint.eyeL[0], hint.eyeR[1] - hint.eyeL[1]), size: null, nose: hint.nose, score: 1 } : seen.pair;
  const span = (y, x) => { let a = x, b = x; if (!is(x, y)) return null; while (is(a - 1, y)) a--; while (is(b + 1, y)) b++; return [a, b]; };
  const centre = (keep) => { let sx = 0, sy = 0, n = 0; for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (on[y * gw + x] && (!keep || keep(x, y))) { sx += x; sy += y; n++; } return n ? [sx / n, sy / n, n] : null; };
  const all = centre();
  let head, r, sure = 0.25, one = null;
  // A face as wide as the whole figure needs the figure to be a face; two spots on the coat of an animal seen from the side are none.
  if (!face && at) {
    one = seen.spots.map((s) => ({ ...s, score: s.v - (hyp(s.x - at[0], s.y - at[1]) / reach) * 0.8 - (s.ink / 255) * 0.5 })).sort((a, b) => b.score - a.score)[0] ?? null;
    if (!(one?.score > -0.1)) one = null;
    head = at; r = reach; sure = 0.8;
  } else if (!face && !hint.head) {
    // Seen from the side: one eye, close to an end of the figure and in its upper part, about as dark as anything on it.
    const inks = light.filter((v, i) => on[i]).sort(), dark = inks[Math.floor(inks.length * 0.02)] ?? 0;
    const list = seen.spots.filter((s) => s.y < gh * (long ? 0.74 : 0.6) && s.r <= Math.max(2, gw * 0.05)).map((s) => {
      const end = Math.min(...[-1, 1].map((d) => { let n = 0; while (is(s.x + d * n, s.y)) n++; return n; })), inner = T[s.y * gw + s.x];
      return { ...s, score: s.v - (s.y / gh) * 0.5 - Math.abs(end / stoutest - 0.7) * 0.35 - (inner < s.r * 1.5 || lump([s.x, s.y])[2] < stoutest * 0.3 ? 1 : 0) - Math.min(0.25, (s.ink - dark) / 300) - (long ? Math.max(0, Math.min(s.x, gw - s.x) / gw - 0.18) * 0.6 : 0) };
    }).sort((a, b) => b.score - a.score);
    if (list[0]?.score > 0.12) one = list[0];
  }
  if (hint.head) { head = hint.head; r = (hints.headR ?? 0) / g.s || gh * 0.22; sure = 0.9; }
  if (face) {
    const mx = (face.l[0] + face.r[0]) / 2, my = (face.l[1] + face.r[1]) / 2, row = span(my, mx) ?? [mx - face.d, mx + face.d], half = Math.min(mx - row[0], row[1] - mx);
    r = clamp(half, face.d * 0.95, face.d * 1.75);
    head = [mx, my + r * 0.18];
    sure = Math.max(sure, clamp(0.45 + face.score * 0.45, 0, 0.95));
  } else if (one && !at) {
    // The middle of the head: the roundest place next to the eye.
    const spot = lump([one.x, one.y]);
    head = [(spot[0] * 2 + one.x) / 3, (spot[1] * 2 + one.y) / 3]; r = clamp(spot[2] * 1.25, one.r * 3, gh * 0.4); sure = 0.5;
    // An animal without a neck (a hedgehog, a guinea pig) is one lump: its head is only the end with the eye.
    if (long) { r = Math.min(r, gh * 0.34); const q = hyp(head[0] - one.x, head[1] - one.y), most = r * 0.55; if (q > most) head = [one.x + ((head[0] - one.x) * most) / q, one.y + ((head[1] - one.y) * most) / q]; }
  } else if (!head) {
    if (gw > gh * 1.25) {
      // Sideways without a visible face: the head is at the end that reaches higher.
      const side = (from, to) => { let best = gh; for (let x = from; x < to; x++) for (let y = 0; y < gh; y++) if (is(x, y)) { if (y < best) best = y; break; } return best; };
      const L = side(0, gw * 0.3), R = side(gw * 0.7, gw), a = L <= R ? 0 : gw * 0.72, b = a + gw * 0.28, c = centre((x, y) => x >= a && x <= b && y < gh * 0.62) ?? all;
      head = [c[0], c[1]]; r = clamp(Math.sqrt(c[2] / Math.PI) * 1.05, gh * 0.12, gh * 0.4);
    } else {
      // Upright: down to the narrowest place in the upper half.
      const wide = []; for (let y = 0; y < gh; y++) { let n = 0; for (let x = 0; x < gw; x++) n += on[y * gw + x]; wide.push(n); }
      let neckY = Math.round(gh * 0.42), least = 1e9, most = 0;
      for (let y = Math.round(gh * 0.15); y < gh * 0.62; y++) { most = Math.max(most, wide[y]); if (y > gh * 0.24 && wide[y] / most < 0.86 && wide[y] / most < least) { least = wide[y] / most; neckY = y; } }
      const c = centre((x, y) => y < neckY) ?? all;
      r = clamp(Math.sqrt(c[2] / Math.PI), gh * 0.12, neckY * 0.62); head = [c[0], Math.max(c[1], neckY - r * 1.05)];
    }
  }

  const rest = centre((x, y) => hyp(x - head[0], y - head[1]) > r * 1.25 && y > head[1] - r * 0.8), body0 = rest ?? all;
  let kind = !(one && long) && (!rest || rest[2] < all[2] * 0.3 || head[1] + r * 1.25 > gh * 0.97) ? 'face' : Math.abs(rest[0] - head[0]) > Math.abs(rest[1] - head[1]) * 1.15 ? 'side' : 'front';
  let neck, body;
  if (kind === 'face') {
    // Only a head: its lower part becomes the belly, like the drawn animals that are all face.
    neck = [all[0], gh * 0.72]; body = [all[0], gh * 0.85]; r = Math.max(r, gh * 0.4);
  } else {
    const dx = body0[0] - head[0], dy = body0[1] - head[1], d = hyp(dx, dy) || 1;
    neck = [head[0] + (dx / d) * r * 1.02, head[1] + (dy / d) * r * 1.02]; body = [body0[0], body0[1]];
  }

  // The top of the head without the ears: straight up from the middle of the face.
  // Where it gets narrow, an ear begins (one pointed ear seen from the side): a hat sits below that.
  const up = (x) => { let y = Math.round(head[1]); while (is(x, y - 1)) { const s = span(y - 1, Math.round(x)); if (s && s[1] - s[0] < r * 0.6 && y < head[1] - r * 0.3) break; y--; } return y; };
  const tops = [-0.22, -0.1, 0, 0.1, 0.22].map((f) => up(head[0] + f * r)).sort((a, b) => a - b), crown = [head[0], Math.max(tops[2], head[1] - r * 1.35)];

  // Ears: where the outline above the face reaches out furthest on each side.
  const J = { crown, head, neck, body };
  const ray = (a) => { let d = r * 0.5, last = d; while (d < r * 3) { const X = head[0] + Math.cos(a) * d, Y = head[1] + Math.sin(a) * d; if (is(X, Y)) last = d; else if (d - last > 1.5) break; d += 0.5; } return last; };
  for (const [name, from, to] of [['earL', -168, -98], ['earR', -82, -12]]) {
    const list = []; for (let a = from; a <= to; a += 2) list.push([a, ray((a * Math.PI) / 180)]);
    const smoothed = list.map(([a], i) => [a, (list[Math.max(0, i - 1)][1] + list[i][1] + list[Math.min(list.length - 1, i + 1)][1]) / 3]);
    let k = -1;
    for (let i = 2; i < smoothed.length - 2; i++) {
      const v = smoothed[i][1];
      const lowL = Math.min(...smoothed.slice(Math.max(0, i - 16), i).map((q) => q[1])), lowR = Math.min(...smoothed.slice(i + 1, i + 17).map((q) => q[1]));
      if (v - Math.max(lowL, lowR) > r * 0.13 && (k < 0 || v > smoothed[k][1])) k = i;
    }
    if (k < 0) continue;
    const a = (smoothed[k][0] * Math.PI) / 180, far = Math.max(1, ray(a) - 0.5), base = Math.min(...smoothed.slice(Math.max(0, k - 16), k + 17).map((q) => q[1]));
    const root = clamp(base, r * 0.6, far - r * 0.2);
    J[name] = [head[0] + Math.cos(a) * far, head[1] + Math.sin(a) * far]; J[`${name}Root`] = [head[0] + Math.cos(a) * root, head[1] + Math.sin(a) * root];
  }

  // Paws: the outermost places that touch the floor.
  const low = [];
  for (let x = 0; x < gw; x++) { let y = gh - 1; while (y >= 0 && !on[y * gw + x]) y--; low.push(y); }
  const floor = gh - 1, touch = low.map((y) => y > floor - Math.max(2, gh * 0.075)), runs = [];
  for (let x = 0; x < gw; x++) if (touch[x]) { if (runs.length && runs.at(-1)[1] >= x - 2) runs.at(-1)[1] = x; else runs.push([x, x]); }
  const solid = runs.filter(([a, b]) => b - a >= Math.max(1, gw * 0.025)), feet = solid.length ? solid : runs;
  const first = feet[0] ?? [0, gw - 1], last = feet.at(-1) ?? first;
  const spot = (a, b, f) => { const x = Math.round(a + (b - a) * f); return [x, clamp(low[clamp(x, 0, gw - 1)] - 1, 0, gh - 1)]; };
  if (kind !== 'face') {
    if (first === last) { J.pawL = spot(first[0], first[1], 0.24); J.pawR = spot(first[0], first[1], 0.76); } else { J.pawL = spot(...first, 0.5); J.pawR = spot(...last, 0.5); }
  }
  J.foot = [kind === 'front' ? (first[0] + last[1]) / 2 : gw / 2, floor + 0.5];

  // Tail: the thin part furthest from the body that is neither head nor foot.
  if (kind !== 'face') {
    const d = geo(g, body), t = T, stout = stoutest, nearHead = geo(g, head), apart = Math.max(r * 1.9, hyp(body[0] - head[0], body[1] - head[1]) * 0.6);
    let tip = -1, best = 0;
    for (let i = 0; i < on.length; i++) {
      if (!on[i] || d[i] > 1e8) continue;
      const x = i % gw, y = Math.floor(i / gw);
      if (nearHead[i] < apart || hyp(x - head[0], y - head[1]) < r * 1.5 || y > gh * 0.9) continue;
      const v = d[i] - stout * 1.25;
      if (v > best) { best = v; tip = i; }
    }
    if (tip >= 0 && best > Math.max(gw, gh) * 0.1) {
      // Walk back towards the body until it is no longer thin.
      let i = tip, steps = [], thinnest = 0;
      while (d[i] > 1 && steps.length < 400) { steps.push(i); let n = i; const x = i % gw, y = Math.floor(i / gw); for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const j = (y + v) * gw + x + u; if (x + u >= 0 && x + u < gw && y + v >= 0 && y + v < gh && on[j] && d[j] < d[n]) n = j; } if (n === i) break; i = n; }
      const inner = steps.map((j) => { let m = t[j]; const x = j % gw, y = Math.floor(j / gw); for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) if (is(x + u, y + v)) m = Math.max(m, t[(y + v) * gw + x + u]); return m; });
      thinnest = Math.max(1.5, inner.slice(0, Math.ceil(inner.length / 3)).sort((a, b) => a - b)[Math.floor(inner.length / 6)] ?? 1.5);
      const stop = inner.findIndex((m, k) => k > 3 && m > Math.max(thinnest * 1.9, stout * 0.5)), root = steps[stop < 0 ? Math.floor(steps.length * 0.6) : stop];
      const p = [tip % gw, Math.floor(tip / gw)], q = [root % gw, Math.floor(root / gw)];
      if (thinnest < stout * 0.6 && hyp(p[0] - q[0], p[1] - q[1]) > Math.max(gw, gh) * 0.09) { J.tail = p; J.tailRoot = q; }
    }
  }
  let eye = 0;
  if (face) {
    J.eyeL = face.l; J.eyeR = face.r;
    eye = clamp(face.size ? face.size * 1.25 + 0.5 : face.d * 0.17, face.d * 0.1, face.d * 0.3);
    const d = face.d, ux = (face.r[0] - face.l[0]) / d, uy = (face.r[1] - face.l[1]) / d, m = [(face.l[0] + face.r[0]) / 2, (face.l[1] + face.r[1]) / 2], down = face.nose ? ((face.nose[1] - m[1]) * ux - (face.nose[0] - m[0]) * uy) / d + 0.3 : 0.85;
    J.mouth = [m[0] - uy * d * down, m[1] + ux * d * down];
    if (!is(...J.mouth)) J.mouth = [m[0], Math.min(m[1] + d * 0.6, gh - 2)];
  } else if (one) {
    J[one.x < body[0] ? "eyeL" : "eyeR"] = [one.x, one.y]; eye = one.r * 1.25 + 0.5;
    const front = Math.sign(one.x - head[0]) || -1; J.mouth = [one.x + front * r * 0.12, one.y + r * 0.62];
    if (!is(...J.mouth)) delete J.mouth;
  } else J.mouth = [head[0], head[1] + r * 0.45];
  for (const [n, p] of Object.entries(hint)) if (n !== 'nose') J[n] = p;

  const joints = Object.fromEntries(Object.entries(J).map(([n, p]) => [n, g.back(p).map((v) => Math.round(v * 10) / 10)]));
  return { joints, headR: r * g.s, eye: eye * g.s, sure, kind };
}
