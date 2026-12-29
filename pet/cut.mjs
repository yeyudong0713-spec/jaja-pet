// Takes the main figure out of a photo: which regions hang together with the edge of the picture is background, then a graph cut finds the best
// border, and the user's own strokes ("this belongs to it", "this does not") always win. Pure maths, runs in the workshop page.
// What a small model saw (segment.mjs) can be given as `prior`. The two go wrong in different places, so both are asked, and the model counts
// for less when it is unsure.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Average down (or leave) to a longest side of `side`. */
export function resize({ w, h, px }, side) {
  const s = Math.max(w, h) / side;
  if (s <= 1) return { w, h, px, s: 1 };
  const W = Math.max(1, Math.round(w / s)), H = Math.max(1, Math.round(h / s)), out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor((x * w) / W), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / W)), y0 = Math.floor((y * h) / H), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / H));
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const i = (v * w + u) * 4, f = px[i + 3]; r += px[i] * f; g += px[i + 1] * f; b += px[i + 2] * f; a += f; n++; }
    const o = (y * W + x) * 4;
    if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
    out[o + 3] = a / n;
  }
  return { w: W, h: H, px: out, s };
}

function lab({ w, h, px }) {
  const out = new Float32Array(w * h * 3), lin = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }), f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let i = 0; i < w * h; i++) {
    const r = lin[px[i * 4]], g = lin[px[i * 4 + 1]], b = lin[px[i * 4 + 2]], x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    out[i * 3] = 116 * y - 16; out[i * 3 + 1] = 500 * (x - y); out[i * 3 + 2] = 200 * (y - z);
  }
  return out;
}

/** Small patches of one colour each (SLIC). */
function patches(L, w, h, count) {
  const S = Math.sqrt((w * h) / count), mids = [];
  for (let y = S / 2; y < h; y += S) for (let x = S / 2; x < w; x += S) { const i = Math.floor(y) * w + Math.floor(x); mids.push([L[i * 3], L[i * 3 + 1], L[i * 3 + 2], x, y]); }
  const label = new Int32Array(w * h), dist = new Float32Array(w * h), m = (12 / S) ** 2;
  for (let round = 0; round < 7; round++) {
    dist.fill(1e12);
    mids.forEach((c, k) => {
      for (let y = Math.max(0, Math.floor(c[4] - S * 1.2)); y < Math.min(h, c[4] + S * 1.2); y++) for (let x = Math.max(0, Math.floor(c[3] - S * 1.2)); x < Math.min(w, c[3] + S * 1.2); x++) {
        const i = y * w + x, d = (L[i * 3] - c[0]) ** 2 + (L[i * 3 + 1] - c[1]) ** 2 + (L[i * 3 + 2] - c[2]) ** 2 + ((x - c[3]) ** 2 + (y - c[4]) ** 2) * m;
        if (d < dist[i]) { dist[i] = d; label[i] = k; }
      }
    });
    const sum = mids.map(() => [0, 0, 0, 0, 0, 0]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, s = sum[label[i]]; s[0] += L[i * 3]; s[1] += L[i * 3 + 1]; s[2] += L[i * 3 + 2]; s[3] += x; s[4] += y; s[5]++; }
    sum.forEach((s, k) => { if (s[5]) mids[k] = [s[0] / s[5], s[1] / s[5], s[2] / s[5], s[3] / s[5], s[4] / s[5], s[5]]; else mids[k][5] = 0; });
  }
  return { label, mids };
}

/** Biggest flow from source to sink (Dinic). Returns which nodes stay with the source. */
function minCut(n, edges, source, sink) {
  const head = new Int32Array(n).fill(-1), next = [], to = [], cap = [];
  const add = (a, b, c, d) => { to.push(b); cap.push(c); next.push(head[a]); head[a] = to.length - 1; to.push(a); cap.push(d); next.push(head[b]); head[b] = to.length - 1; };
  for (const [a, b, c, d] of edges) add(a, b, c, d);
  const level = new Int32Array(n), it = new Int32Array(n);
  const levels = () => { level.fill(-1); level[source] = 0; const q = [source]; for (let i = 0; i < q.length; i++) for (let e = head[q[i]]; e >= 0; e = next[e]) if (cap[e] > 1e-7 && level[to[e]] < 0) { level[to[e]] = level[q[i]] + 1; q.push(to[e]); } return level[sink] >= 0; };
  const push = () => {
    // One path at a time without recursion.
    const path = []; let v = source;
    for (;;) {
      if (v === sink) { let f = 1e18; for (const e of path) f = Math.min(f, cap[e]); for (const e of path) { cap[e] -= f; cap[e ^ 1] += f; } return true; }
      let moved = false;
      for (; it[v] >= 0; it[v] = next[it[v]]) { const e = it[v]; if (cap[e] > 1e-7 && level[to[e]] === level[v] + 1) { path.push(e); v = to[e]; moved = true; break; } }
      if (moved) continue;
      if (!path.length) return false;
      const e = path.pop(); v = to[e ^ 1]; it[v] = next[it[v]];
    }
  };
  while (levels()) { it.set(head); while (push()); }
  return Array.from(level, (l) => l >= 0);
}

/** A mixture of colours: k means, each with its own spread. */
function mixture(points, weights, k) {
  const all = points.map((p, i) => [p, weights[i]]).filter((p) => p[1] > 0);
  if (!all.length) return null;
  all.sort((a, b) => a[0][0] - b[0][0]);
  let mid = Array.from({ length: Math.min(k, all.length) }, (_, i) => all[Math.floor(((i + 0.5) / Math.min(k, all.length)) * all.length)][0].slice(0, 3)), who = [];
  const near = (p) => { let b = 0, d = 1e18; mid.forEach((m, i) => { const q = (m[0] - p[0]) ** 2 * 0.6 + (m[1] - p[1]) ** 2 + (m[2] - p[2]) ** 2; if (q < d) { d = q; b = i; } }); return b; };
  for (let round = 0; round < 8; round++) {
    const s = mid.map(() => [0, 0, 0, 0]);
    who = all.map(([p, f]) => { const i = near(p); for (let c = 0; c < 3; c++) s[i][c] += p[c] * f; s[i][3] += f; return i; });
    mid = mid.map((m, i) => (s[i][3] ? s[i].slice(0, 3).map((v) => v / s[i][3]) : m));
  }
  const total = all.reduce((s, p) => s + p[1], 0), v = mid.map(() => [25, 25, 25, 0]);
  all.forEach(([p, f], j) => { const i = who[j]; for (let c = 0; c < 3; c++) v[i][c] += (p[c] - mid[i][c]) ** 2 * f; v[i][3] += f; });
  const part = mid.map((m, i) => ({ m, v: [0, 1, 2].map((c) => v[i][c] / (v[i][3] || 1) + 12), f: v[i][3] / total })).filter((p) => p.f > 0);
  /** Minus the logarithm of how likely a colour is. */
  return (p) => { let s = 1e-9; for (const q of part) { let e = 0, det = 1; for (let c = 0; c < 3; c++) { e += (p[c] - q.m[c]) ** 2 / q.v[c]; det *= q.v[c]; } s += (q.f * Math.exp(-0.5 * e)) / Math.sqrt(det); } return Math.min(24, -Math.log(s)); };
}

/**
 * Where the figure is: Float32Array of 0..1, one per pixel of `img` ({ w, h, px }, at most about 640 on the longest side).
 * keep / drop: strokes of the user, [[x, y, radius], ...] in picture pixels. prior: a mask of the same size from a model; share: its say, 0..1.
 */
export function findFigure(img, { keep = [], drop = [], prior = null, share = 0.5 } = {}) {
  const small = resize(img, 280), { w, h, s } = small, L = lab(small), { label, mids } = patches(L, w, h, 1300), n = mids.length;
  // Which patches touch, how long the shared border is and how different they look.
  const links = new Map(), rim = new Float32Array(n), rimLow = new Float32Array(n), area = mids.map((m) => m[5]);
  const link = (a, b) => { if (a === b) return; const key = a < b ? a * n + b : b * n + a; links.set(key, (links.get(key) ?? 0) + 1); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = label[y * w + x];
    if (x + 1 < w) link(a, label[y * w + x + 1]);
    if (y + 1 < h) link(a, label[(y + 1) * w + x]);
    if (x === 0 || x === w - 1 || y === 0) rim[a]++;
    if (y === h - 1) rimLow[a]++;
  }
  const apart = (a, b) => Math.sqrt((mids[a][0] - mids[b][0]) ** 2 + (mids[a][1] - mids[b][1]) ** 2 + (mids[a][2] - mids[b][2]) ** 2);
  const edges = [...links].map(([key, len]) => { const a = Math.floor(key / n), b = key % n; return [a, b, len, apart(a, b)]; }), near = Array.from({ length: n }, () => []);
  for (const [a, b, , d] of edges) { near[a].push([b, d]); near[b].push([a, d]); }
  const calm = [...edges].map((e) => e[3]).sort((p, q) => p - q)[Math.floor(edges.length * 0.35)] ?? 3;

  let front = new Float32Array(n);
  const model = prior && resize({ w: img.w, h: img.h, px: Uint8ClampedArray.from({ length: img.w * img.h * 4 }, (_, i) => (i % 4 === 3 ? 255 : prior[i >> 2] * 255)) }, 280);
  {
    // Background hangs together with the rim of the picture: how much rim does the region around each patch own? (after Zhu et al. 2014)
    const bound = new Float32Array(n), far = [];
    for (let a = 0; a < n; a++) {
      const d = new Float32Array(n).fill(1e9); d[a] = 0;
      let line = [a];
      while (line.length) { const more = []; for (const i of line) for (const [j, c] of near[i]) { const v = d[i] + Math.max(0, c - calm); if (v < d[j] - 1e-3) { d[j] = v; if (v < 40) more.push(j); } } line = more; }
      let own = 0, len = 0;
      for (let b = 0; b < n; b++) { if (d[b] > 60) continue; const f = Math.exp(-(d[b] ** 2) / 200); own += f * area[b]; len += f * (rim[b] + rimLow[b] * 0.35); }
      bound[a] = len / Math.sqrt(own || 1); far.push(1 - Math.exp(-(bound[a] ** 2) / 2));
    }
    // Different from the background, and not at the very edge of the picture.
    for (let a = 0; a < n; a++) {
      let v = 0, f = 0;
      for (let b = 0; b < n; b++) { if (!far[b] || !area[b]) continue; const q = Math.exp(-((mids[a][3] - mids[b][3]) ** 2 + (mids[a][4] - mids[b][4]) ** 2) / (2 * (0.35 * Math.max(w, h)) ** 2)) * far[b] * area[b]; v += Math.min(60, apart(a, b)) * q; f += q; }
      const cx = (mids[a][3] / w - 0.5) / 0.42, cy = (mids[a][4] / h - 0.54) / 0.46;
      front[a] = (f ? v / f : 0) * (1 - far[a] * 0.85) * Math.exp(-0.5 * (cx * cx + cy * cy) * 0.8);
    }
    // What looks like the sides of the picture at the same height is most likely background too: a tree line, a sofa, a horizon.
    const sides = mids.map((m, i) => i).filter((i) => area[i] && (rim[i] || (rimLow[i] && (mids[i][3] < w * 0.14 || mids[i][3] > w * 0.86))));
    for (let a = 0; a < n; a++) {
      let like = 1e9;
      for (const b of sides) like = Math.min(like, apart(a, b) + (Math.abs(mids[a][4] - mids[b][4]) / h) * 45);
      front[a] *= 1 - 0.85 * Math.exp(-(like * like) / 220);
    }
    const top = [...front].sort((p, q) => q - p)[Math.floor(n * 0.03)] || 1;
    front = front.map((v) => clamp(v / top, 0, 1));
    // Smooth over neighbours that look alike.
    for (let round = 0; round < 12; round++) front = front.map((v, i) => { let t = v * 0.6, f = 0.6; for (const [j, d] of near[i]) { const q = Math.exp(-(d * d) / 120); t += front[j] * q; f += q; } return t / f; });
  }

  const fixed = new Int8Array(n), mark = (list, v) => { for (const [X, Y, R] of list) { const x = X / s, y = Y / s, r = Math.max(1.2, R / s); for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) if (i >= 0 && j >= 0 && i < w && j < h && (i - x) ** 2 + (j - y) ** 2 <= r * r) fixed[label[j * w + i]] = v; } };
  mark(drop, -1); mark(keep, 1);
  const sorted = [...front].sort((p, q) => p - q);
  let cut = 0.5;
  { // Otsu: the level that best parts light from dark
    let best = -1; for (let t = 0.12; t < 0.8; t += 0.02) { const lo = sorted.filter((v) => v < t), hi = sorted.filter((v) => v >= t), avg = (l) => l.reduce((p, q) => p + q, 0) / (l.length || 1), v = lo.length * hi.length * (avg(hi) - avg(lo)) ** 2; if (v > best) { best = v; cut = t; } }
  }
  // Both opinions on one scale, where 0.5 is the border between figure and background.
  let trust = 0;
  if (model) {
    const seen = new Float32Array(n); let hard = 0, any = 0;
    for (let i = 0; i < w * h; i++) { const v = model.px[i * 4] / 255; seen[label[i]] += v; if (v > 0.15) any++; if (v > 0.75) hard++; }
    trust = clamp((hard / (any || 1) - 0.25) / 0.35, 0, 1);
    front = front.map((v, i) => { const own = v < cut ? (v / cut) * 0.5 : 0.5 + ((v - cut) / (1 - cut)) * 0.5, s = area[i] ? seen[i] / area[i] : 0; return own + (s - own) * share * trust; });
    cut = 0.5;
  }
  // Sides and top of the picture are background; only a figure that clearly fills the picture may touch them.
  const reach = Array.from(front, (v, i) => (rim[i] ? 1 : 0)), size0 = area.reduce((t, a, i) => t + (front[i] > cut ? a : 0), 0) / (w * h), strict = (size0 > 0.55 ? 1.5 : 7) * (1 - trust);
  let is = Array.from(front, (v, i) => (fixed[i] ? fixed[i] > 0 : v > cut && !(reach[i] && strict > 2)));
  const beta = 1 / (2 * (edges.reduce((t, e) => t + e[3] ** 2, 0) / edges.length || 1));
  for (let round = 0; round < (trust > 0.5 ? 2 : 4); round++) {
    const fg = mixture(mids, mids.map((m, i) => (is[i] ? area[i] * (fixed[i] > 0 ? 4 : 1) : 0)), 5), bg = mixture(mids, mids.map((m, i) => (!is[i] ? area[i] * (fixed[i] < 0 ? 4 : rim[i] ? 2 : 1) : 0)), 8);
    if (!fg || !bg) break;
    const list = [], colour = 0.7 - 0.35 * trust;
    for (let i = 0; i < n; i++) {
      if (!area[i]) continue;
      const p = clamp(front[i] / (2 * cut), 0.02, 0.98), a = area[i] / 12, lean = (1.6 + 3 * trust) * Math.log(p / (1 - p)), d = clamp(bg(mids[i]) - fg(mids[i]), -8, 8) * colour + lean - (rim[i] ? strict : 0);
      list.push([n, i, fixed[i] > 0 ? 1e6 : fixed[i] < 0 ? 0 : Math.max(0, d) * a, 0], [i, n + 1, fixed[i] < 0 ? 1e6 : fixed[i] > 0 ? 0 : Math.max(0, -d) * a, 0]);
    }
    for (const [a, b, len, d] of edges) { const c = len * 1.1 * (0.15 + 3 * Math.exp(-beta * d * d)); list.push([a, b, c, c]); }
    is = minCut(n + 2, list, n, n + 1).slice(0, n);
  }

  // Back to pixels; keep the main piece (what the model saw, else what is in the middle; and what the user marked), close small holes.
  let on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = is[label[i]] ? 1 : 0;
  const pieces = (value) => {
    const id = new Int32Array(w * h).fill(-1), list = [];
    for (let i = 0; i < on.length; i++) {
      if (id[i] >= 0 || on[i] !== value) continue;
      const q = [i], k = list.length; id[i] = k; let edge = 0, mark2 = 0, near2 = 0;
      for (let a = 0; a < q.length; a++) { const x = q[a] % w, y = Math.floor(q[a] / w); if (!x || !y || x === w - 1 || y === h - 1) edge++; mark2 = Math.max(mark2, fixed[label[q[a]]]); near2 += Math.exp(-(((x / w - 0.5) / 0.3) ** 2 + ((y / h - 0.5) / 0.35) ** 2) / 2) * (1 - trust) + (model ? (model.px[q[a] * 4] / 255) * trust : 0); for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + u, Y = y + v, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && id[j] < 0 && on[j] === value) { id[j] = k; q.push(j); } } }
      list.push({ q, edge, mark: mark2, near: near2 });
    }
    return list;
  };
  const figures = pieces(1).sort((a, b) => b.near - a.near);
  on = new Uint8Array(w * h);
  for (const [i, f] of figures.entries()) if (i === 0 || f.mark > 0) { f.in = true; for (const p of f.q) on[p] = 1; }
  // Cartoons often float their head, hands and feet beside the body: a good-sized piece right next to the figure belongs to it when the model saw it too.
  if (model && trust > 0.5) for (let more = true, gap = Math.round(Math.max(w, h) * 0.05); more;) {
    more = false;
    for (const f of figures) {
      if (f.in || f.mark < 0 || f.edge || f.q.length < figures[0].q.length * 0.03 || f.q.reduce((t, p) => t + model.px[p * 4], 0) / f.q.length < 140) continue;
      if (!f.q.some((p) => { const x = p % w, y = Math.floor(p / w); for (let a = 0; a < 32; a++) { const r = a < 16 ? gap : gap / 2, X = Math.round(x + Math.cos(a * Math.PI / 8) * r), Y = Math.round(y + Math.sin(a * Math.PI / 8) * r); if (X >= 0 && Y >= 0 && X < w && Y < h && on[Y * w + X]) return true; } return false; })) continue;
      f.in = more = true; for (const p of f.q) on[p] = 1;
    }
  }
  const size = on.reduce((a, b) => a + b, 0);
  // The model clearly saw something, and this is something else (a bush in front instead of the dog far away): then the model alone decides.
  if (trust > 0.6 && share < 1 && !keep.length && !drop.length) {
    let both = 0, either = 0; for (let i = 0; i < on.length; i++) { const m = model.px[i * 4] > 127; if (m && on[i]) both++; if (m || on[i]) either++; }
    if (both < either * 0.25) return findFigure(img, { prior, share: 1 });
  }
  // A hole is a belly of another colour more often than a gap one can look through: it stays open only when it looks like what is right outside.
  const outside = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (on[i]) continue; const r = 7; if ([[r, 0], [-r, 0], [0, r], [0, -r]].some(([u, v]) => x + u >= 0 && x + u < w && y + v >= 0 && y + v < h && on[(y + v) * w + x + u])) outside.set(label[i], (outside.get(label[i]) ?? 0) + 1); }
  const holes = pieces(0), open = new Uint8Array(w * h), bellies = [];
  for (const o of holes) if (o.edge) for (const p of o.q) open[p] = 1;
  for (const hole of holes.sort((a, b) => b.q.length - a.q.length)) {
    if (hole.edge || hole.q.length > size * 0.45 || hole.q.some((p) => fixed[label[p]] < 0)) continue;
    if (hole.q.length >= size * 0.02) {
      const own = new Map(); for (const p of hole.q) own.set(label[p], (own.get(label[p]) ?? 0) + 1);
      const main = [...own].filter(([, c]) => c > hole.q.length * 0.1).map(([k]) => k), ring = [...outside].filter(([k, c]) => !own.has(k) && c > 3).map(([k]) => k);
      let like = 0; for (const [k, c] of own) if (ring.some((r) => apart(k, r) < 9)) like += c;
      // Far from the outline on every side it is a belly in any colour; the loop of a tail has a thin wall. Pads and cheeks often share the belly's colour.
      const wall = Math.round(Math.sqrt(hole.q.length) * 0.3), deep = !hole.q.some((p) => { const x = p % w, y = Math.floor(p / w); for (let a = 0; a < 12; a++) { const X = Math.round(x + Math.cos(a * 0.5236) * wall), Y = Math.round(y + Math.sin(a * 0.5236) * wall); if (X < 0 || Y < 0 || X >= w || Y >= h || open[Y * w + X]) return true; } return false; });
      if (like > hole.q.length * 0.4 && !deep && !main.some((k) => bellies.some((b) => apart(k, b) < 9))) continue;
      bellies.push(...main);
    }
    for (const p of hole.q) on[p] = 1;
  }
  return edge(img, on, w, h);
}

/** From a rough mask to a clean border at full size: inside a narrow band every pixel is compared with what is safely inside and outside. */
function edge(img, on, w, h) {
  const { w: W, h: H, px } = img, soft = new Float32Array(W * H), k = W / w;
  // Smoothed mask, enlarged.
  const pass = (f, dx, dy) => { const o = new Float32Array(f.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let t = 0; for (let i = -2; i <= 2; i++) t += f[clamp(y + i * dy, 0, h - 1) * w + clamp(x + i * dx, 0, w - 1)] * [0.06, 0.24, 0.4, 0.24, 0.06][i + 2]; o[y * w + x] = t; } return o; };
  let m = Float32Array.from(on); for (let i = 0; i < 2; i++) m = pass(pass(m, 1, 0), 0, 1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = clamp((x + 0.5) / k - 0.5, 0, w - 1.001), v = clamp((y + 0.5) / (H / h) - 0.5, 0, h - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * w + i, o2 = o + (h > 1 ? w : 0); soft[y * W + x] = (m[o] * (1 - a) + m[o + 1] * a) * (1 - b) + (m[o2] * (1 - a) + m[o2 + 1] * a) * b; }
  const out = new Float32Array(W * H), R = Math.max(4, Math.round(k * 3.5)), stepBy = Math.max(1, Math.floor(R / 4));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, s = soft[i];
    if (s > 0.97 || s < 0.03) { out[i] = s > 0.5 ? 1 : 0; continue; }
    const F = [0, 0, 0, 0], B = [0, 0, 0, 0];
    for (let v = -R; v <= R; v += stepBy) for (let u = -R; u <= R; u += stepBy) { const X = x + u, Y = y + v; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const q = soft[Y * W + X], t = q > 0.93 ? F : q < 0.07 ? B : null; if (t) { const o = (Y * W + X) * 4; t[0] += px[o]; t[1] += px[o + 1]; t[2] += px[o + 2]; t[3]++; } }
    let a = s;
    if (F[3] && B[3]) {
      const d = [0, 1, 2].map((c) => F[c] / F[3] - B[c] / B[3]), len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      if (len > 500) { const c = clamp([0, 1, 2].reduce((t, e) => t + (px[i * 4 + e] - B[e] / B[3]) * d[e], 0) / len, 0, 1), trust = clamp(len / 6000, 0, 1) * 0.75; a = s * (1 - trust) + c * trust; }
    }
    out[i] = clamp((a - 0.5) * 1.6 + 0.5, 0, 1);
  }
  return out;
}

/**
 * A closer picture when the figure is small in the photo: more of its pixels, less of everything else. full: the photo with more pixels,
 * img: the small version of it, box: [x, y, w, h] around the figure in `img`. Returns the new picture, or null when it would not help.
 */
export function closer(full, img, [x, y, w, h], side = 640) {
  const k = full.w / img.w, m = Math.max(w, h) * 0.2, x0 = Math.max(0, Math.floor((x - m) * k)), y0 = Math.max(0, Math.floor((y - m) * k)), W = Math.min(full.w, Math.ceil((x + w + m) * k)) - x0, H = Math.min(full.h, Math.ceil((y + h + m) * k)) - y0;
  if (k < 1.2 || Math.max(W, H) > Math.max(full.w, full.h) * 0.75 || Math.min(W, H) < 60) return null;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let v = 0; v < H; v++) px.set(full.px.subarray(((v + y0) * full.w + x0) * 4, ((v + y0) * full.w + x0 + W) * 4), v * W * 4);
  const out = resize({ w: W, h: H, px }, side);
  return { w: out.w, h: out.h, px: out.px };
}

/** Does the picture bring its own transparency (a sticker, a PNG drawing)? Then nothing has to be guessed. */
export function ownMask({ w, h, px }) {
  let clear = 0, full = 0;
  for (let i = 3; i < px.length; i += 4) { if (px[i] < 20) clear++; else if (px[i] > 235) full++; }
  return clear > w * h * 0.04 && full > w * h * 0.03;
}

/** The mask of such a picture: its own transparency, less what the user wiped out and less dust. Every part stays, also a head that floats above the body. */
export function ownFigure({ w, h, px }, { keep = [], drop = [] } = {}) {
  const mask = Float32Array.from({ length: w * h }, (_, i) => px[i * 4 + 3] / 255), brush = (list, f) => { for (const [X, Y, R] of list) for (let y = Math.max(0, Math.floor(Y - R)); y <= Math.min(h - 1, Y + R); y++) for (let x = Math.max(0, Math.floor(X - R)); x <= Math.min(w - 1, X + R); x++) if (hyp2(x - X, y - Y) <= R * R) f(y * w + x); };
  const again = new Uint8Array(w * h); brush(keep, (i) => { again[i] = 1; }); brush(drop, (i) => { if (!again[i]) mask[i] = 0; });
  const id = new Uint8Array(w * h), parts = [];
  for (let i = 0; i < id.length; i++) {
    if (id[i] || mask[i] < 0.02) continue;
    const q = [i]; id[i] = 1;
    for (let a = 0; a < q.length; a++) { const x = q[a] % w; for (const j of [x ? q[a] - 1 : -1, x < w - 1 ? q[a] + 1 : -1, q[a] - w, q[a] + w]) if (j >= 0 && j < id.length && !id[j] && mask[j] >= 0.02) { id[j] = 1; q.push(j); } }
    parts.push(q);
  }
  const most = Math.max(0, ...parts.map((q) => q.length));
  for (const q of parts) if (q.length < most * 0.003) for (const i of q) mask[i] = 0;
  return mask;
}
const hyp2 = (x, y) => x * x + y * y;

/** The figure alone, cropped, with the colour of the background taken out of its border. { w, h, px, x, y, s } - x, y, s say where it was. */
export function lift(img, mask, side = 440) {
  const { w, h, px } = img;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] > 0.3) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 - x0 < 12 || y1 - y0 < 12) return null;
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(w - 1, x1 + 2); y1 = Math.min(h - 1, y1 + 2);
  const W = x1 - x0 + 1, H = y1 - y0 + 1, out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y + y0) * w + x + x0, a = mask[i], o = (y * W + x) * 4;
    let c = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    if (a > 0.02 && a < 0.96) {
      const t = [0, 0, 0, 0];
      for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) { const X = x + x0 + u, Y = y + y0 + v; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = mask[Y * w + X]; if (q > 0.97) { const j = (Y * w + X) * 4; t[0] += px[j]; t[1] += px[j + 1]; t[2] += px[j + 2]; t[3]++; } }
      if (t[3]) c = c.map((v, e) => v * a + (t[e] / t[3]) * (1 - a));
    }
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = Math.round(a * 255);
  }
  const small = resize({ w: W, h: H, px: out }, side);
  return { w: small.w, h: small.h, px: small.px, x: x0, y: y0, s: small.s };
}
