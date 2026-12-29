// Pixel art of the desktop pet: a small loaf of an animal lying on the taskbar.
// Its height never changes; getting fatter only makes it wider. Few flat colours, one light from the top left, every face pixel placed by hand.
// draw(look, step, pose) returns RGBA pixels of one W x H frame. look = { animal, color, hat }.
// Pure drawing, no Node: the workshop page (home.html) uses this file in the browser too.

export const W = 73;
export const H = 53;
export const GROUND = 47;      // first row below the feet
export const STEPS = 10;       // fat steps 0..9
const CX = 36;                 // the middle lies between columns 35 and 36
const TALL = 16;               // rows of the body, always

export const ANIMALS = {
  capy: { name: '水豚', color: '#BE8E60' },
  hamster: { name: '仓鼠', color: '#F4BD78' },
  bear: { name: '小熊', color: '#A5745A' },
};
export const COLORS = { natural: null, mint: '#8FDCBB', cream: '#FFD3A0', mist: '#A9C0F5', peach: '#FFB0BE', lavender: '#CDB5F5', lemon: '#F7E07F' };
export const COLOR_NAMES = { natural: '原色', mint: '薄荷', cream: '奶油', mist: '雾蓝', peach: '蜜桃', lavender: '薰衣草', lemon: '柠檬' };

// ---------- colour ----------
function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hsl(h, s, l) {
  s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  const f = (n) => { const k = (n + (((h % 360) + 360) % 360) / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4), 255];
}
export const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255, 255]; };
/** Turn hue `h` towards `to` by at most `by` degrees: shadows go cooler, light goes warmer. */
const toward = (h, to, by) => { const d = ((to - h + 540) % 360) - 180; return h + Math.sign(d) * Math.min(by, Math.abs(d)); };
export function paletteOf(hex) {
  const [h, s, l] = hexToHsl(hex);
  return {
    base: hsl(h, s, l),
    light: hsl(toward(h, 50, 10), Math.min(1, s * 1.08), l + (1 - l) * 0.34),
    shade: hsl(toward(h, 330, 10), s * 0.82, l * 0.85),
    soft: hsl(toward(h, 330, 14), Math.min(0.5, s * 0.8), l * 0.56),
    line: hsl(toward(h, 320, 26), Math.min(0.4, s * 0.75), 0.24),
    cream: hsl(toward(h, 45, 14), Math.min(0.95, s * 1.15), l + (1 - l) * 0.8),
    creamShade: hsl(toward(h, 25, 14), s * 0.85, l + (1 - l) * 0.52),
    snout: hsl(toward(h, 42, 10), s * 0.85, l + (1 - l) * 0.42),
  };
}

export const INK = rgb('#33242E'), GLOW = rgb('#6B4A55'), WHITE = rgb('#FFFFFF'), MOUTH = rgb('#8E3B4C'), TONGUE = rgb('#FF9AAB'), BLUSH = rgb('#FF9A94'), HEART = rgb('#FF6F8B');
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- pixels ----------
const alloc = (n) => (globalThis.Buffer ? Buffer.alloc(n) : new Uint8Array(n));
export class Canvas {
  constructor(w = W, h = H) { this.w = w; this.h = h; this.px = alloc(w * h * 4); }
  put(x, y, c) { if (c && x >= 0 && y >= 0 && x < this.w && y < this.h) this.px.set(c, (y * this.w + x) * 4); }
  /** Draw rows of characters; `map` says which colour each character is. */
  art(x, y, rows, map) { rows.forEach((row, j) => [...row].forEach((ch, i) => this.put(x + i, y + j, map[ch]))); }
  /** The same with a one-pixel outline, so it reads on any wallpaper. */
  sticker(x, y, rows, map, line) {
    const has = (i, j) => rows[j]?.[i] && map[rows[j][i]], wide = Math.max(...rows.map((r) => r.length));
    for (let j = -1; j <= rows.length; j++) for (let i = -1; i <= wide; i++)
      if (!has(i, j) && (has(i - 1, j) || has(i + 1, j) || has(i, j - 1) || has(i, j + 1))) this.put(x + i, y + j, line);
    this.art(x, y, rows, map);
  }
}
const mirror = (rows) => rows.map((r) => [...r].reverse().join(''));

// ---------- hats ----------
const PAL = Object.fromEntries(Object.entries({
  o: '#FFA23E', l: '#FFD08A', r: '#EE7F30', k: '#4F8F4B', g: '#7CC46F', p: '#FF9DB5', P: '#F0728F', y: '#FFD75E', Y: '#F2B134', w: '#FFFFFF', s: '#DDE3EE',
  R: '#E5484D', D: '#B9303E', b: '#6FA8F5', B: '#4B78D1', v: '#8E6BD8', V: '#6C4BB5', n: '#3E3A50', N: '#5A5570', t: '#F0D9A0', T: '#D9B56E', c: '#FFF1D6',
}).map(([k, v]) => [k, rgb(v)]));
/** rows: the picture; sit: how many of its rows overlap the head; float: rows of air below it. */
export const HATS = {
  orange: { name: '小橘子', rows: ['...kg.', '.oook.', 'olloor', 'oloorr', '.orrr.'], sit: 0 },
  flower: { name: '小花', rows: ['.pp.pp', '.pPyPp', '..yYy.', '.pPyPp', '.pp.pp'], sit: 1 },
  sprout: { name: '小芽', rows: ['gg...gg', 'kgg.ggk', '.kkgkk.', '...k...'], sit: 0 },
  santa: { name: '圣诞帽', rows: ['...RRR...', '..RRRRRR.', '.RRRRRDDww', '.RRRRRD.ww', 'wwwwwwwww.', 'sssssssss.'], sit: 1 },
  party: { name: '派对帽', rows: ['...y...', '...P...', '..bbb..', '..yyy..', '.PPPPP.', '.bbbbb.'], sit: 0 },
  chef: { name: '厨师帽', rows: ['.www.www.', 'wwwwwwwws', 'wwwwwwwws', '.wwwwwws.', '.swswsws.', '.wwwwwws.'], sit: 1 },
  wizard: { name: '巫师帽', rows: ['.....vv..', '....vvV..', '...vvvV..', '..vvyvVV.', '..vvvvVV.', '.yyyyyYY.', 'vvvvvvVVV'], sit: 1 },
  crown: { name: '小皇冠', rows: ['y..y..y', 'yy.y.yY', 'yyyyyYY', 'yRybyRY', 'YYYYYYY'], sit: 1 },
  grad: { name: '学士帽', rows: ['....N....', '..NNNNN..', 'NNNNNNNNN', '..nnnnn.y', '..nnnnn.y'], sit: 1 },
  night: { name: '睡帽', rows: ['...bbb...', '..bbwbbb.', '.bbbbbBBB', '.bwbbbB.ww', 'wwwwwwww.w', 'ssssssss..'], sit: 1 },
  duck: { name: '小鸭子', rows: ['..yyy..', '..ynyrr', 'y.yyy..', 'yyyyyY.', '.yyyY..'], sit: 0 },
  mushroom: { name: '蘑菇', rows: ['..RRRR..', '.RwRRwD.', 'RRRRRRDD', 'RwRRwRDD', '..cccc..'], sit: 1 },
  straw: { name: '草帽', rows: ['...ttt...', '..ttttT..', '..RRRRD..', 'tttttttTT'], sit: 1 },
  bow: { name: '蝴蝶结', rows: ['pp...pp', 'pPpPpPp', 'pPPDPPp', 'pp.D.pp'], sit: 1 },
  halo: { name: '光环', rows: ['.yyyyy.', 'yw...yY', '.YYYYY.'], sit: 0, float: 2 },
  lion: { name: '狮头帽', rows: ['.R.yy.R.', 'RyyyyyyR', 'ywnyynwy', 'RyyRRyyR', 'wRwRwRwR'], sit: 1 },
};
const OWN = { capy: 'orange', hamster: 'flower', bear: 'sprout' };
export const hatOf = (look) => (look.hat === 'none' ? null : HATS[look.hat] ?? (look.animal in ANIMALS ? HATS[OWN[look.animal]] : null));

/** Half the width of the body at a fat step. */
export const halfWidth = (step) => 11 + Math.round((step * 13) / (STEPS - 1));
/** First row the pet reaches at rest, for placing the speech bubble. */
export const topOf = (look) => { const h = hatOf(look); return GROUND - 1 - TALL - (h ? h.rows.length - h.sit + (h.float ?? 0) + 1 : 3); };

export const EYES = {
  open: ['w##', '###', '###', '#gg'], wide: ['ww#', 'ww#', '###', '##g', '#gg'], sleepy: ['...', '---', '###', '##g'],
  closed: ['...', '...', '#.#', '.#.'], happy: ['...', '.#.', '#.#', '...'], squeeze: ['#..', '.#.', '#..', '...'], dizzy: ['#.#', '.#.', '#.#', '...'], droop: ['..-', '-w#', '###', '##g'],
  star: ['.y.', 'yyy', 'y.y', '...'], heart: ['h.h', 'hhh', '.h.', '...'],
};
const MOUTHS = {
  calm: ['#..#', '.##.'], smile: ['#..#', '.##.'], joy: ['mmmm', '.tt.'], line: ['....', '.##.'], o: ['.mm.', '.mm.'], wavy: ['.#..', '#.##'], lick: ['#..#', '.#tt'], sad: ['.##.', '#..#'], cat: ['#.##.#', '.#..#.'],
};

// ---------- the absurd moves: the finished picture as one sheet of rubber, the same for drawn animals and photos ----------
/**
 * What a pose may do to the whole picture: xs, ys (wider, taller; tenths), rot (24ths of a turn, rolls on the floor), wave with phase (sways like an air dancer;
 * twelfths of a turn), split (three small copies, so many cells apart, hopping with phase), glitch (a broken signal; the number picks which), mosaic (blocks of so many cells).
 */
export const ODD = ['xs', 'ys', 'rot', 'wave', 'phase', 'split', 'glitch', 'mosaic'];
export const isOdd = (pose) => ODD.some((f) => f !== 'phase' && (f === 'rot' ? pose.rot % 24 : pose[f]));
/** src: a w x h picture of the figure without shadow, S pixels per cell, middle at cell cx, floor at cell `ground`. fine: smooth (photos) or whole pixels. */
export function twist(src, w, h, S, pose, cx, ground, fine) {
  const out = alloc(w * h * 4), ox = cx * S, oy = ground * S;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (src[(y * w + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return out;
  // Stretched feet stay on the floor.
  const foot = Math.min(oy, y1 + 1), room = Math.min(ox, w - ox) - 1.5 * S, L = x0 - ox, R = x1 + 1 - ox, T = y0 - foot, B = y1 + 1 - foot, wave = (pose.wave ?? 0) * S, turn = ((pose.phase ?? 0) / 12) * Math.PI * 2;
  // Never out of the picture: what does not fit is made smaller.
  let sx = 1 + (pose.xs ?? 0) / 10, sy = Math.max(0.12, 1 + (pose.ys ?? 0) / 10);
  const mostX = (room - Math.abs(wave)) / Math.max(-L, R), mostY = (oy - S) / -T;
  if (pose.xs && pose.xs === pose.ys) sx = sy = Math.min(sx, mostX, mostY); else { sx = Math.sign(sx || 1) * Math.min(mostX, Math.max(0.07, Math.abs(sx))); sy = Math.min(sy, mostY); }
  const a = ((pose.rot ?? 0) / 12) * Math.PI, cos = Math.cos(a), sin = Math.sin(a), mx = ((L + R) / 2) * sx, my = ((T + B) / 2) * sy, tall = -T * sy;
  let side = 0, up = 0, low1 = 0;   // how far the turned figure reaches from its middle
  if (a) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (src[(y * w + x) * 4 + 3] > 20) { const u = (x + 0.5 - ox) * sx - mx, v = (y + 0.5 - foot) * sy - my, X = Math.abs(u * cos - v * sin), Y = u * sin + v * cos; if (X > side) side = X; if (Y < up) up = Y; if (Y > low1) low1 = Y; }
  const k = a ? Math.min(1, (room - Math.abs(mx)) / side, (oy - 2 * S) / (low1 - up + 1)) : 1, midY = a ? B - (low1 + 0.5) * k : my;
  const split = pose.split ?? 0, small = 1 - 0.42 * Math.min(1, split / 12), gap = Math.min(split * S, room - Math.max(-L, R) * small), copies = split ? [-1, 1, 0] : [0], n = (pose.mosaic ?? 0) * S;
  const rnd = (i) => { const v = Math.sin(i * 127.1 + (pose.glitch ?? 0) * 311.7) * 43758.5; return v - Math.floor(v); };
  let blocks = null;
  if (n) {
    const bw = Math.ceil(w / n) + 1, bh = Math.ceil(h / n) + 1; blocks = { bw, bh, sum: new Float64Array(bw * bh * 4) };
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const o = (y * w + x) * 4, f = src[o + 3] / 255, i = (Math.floor(y / n) * bw + Math.floor(x / n)) * 4; for (let c = 0; c < 3; c++) blocks.sum[i + c] += src[o + c] * f; blocks.sum[i + 3] += f; }
  }
  // One point of the source: [r, g, b, a], colours already multiplied by a (0..1).
  const pick = (u, v, to) => {
    if (blocks) {
      const i = (Math.floor(v / n) * blocks.bw + Math.floor(u / n)) * 4, f = u < 0 || v < 0 || u >= w || v >= h ? 0 : blocks.sum[i + 3];
      if (f < n * n * 0.42) { to[3] = 0; return; }
      to[0] = blocks.sum[i] / f; to[1] = blocks.sum[i + 1] / f; to[2] = blocks.sum[i + 2] / f; to[3] = 1; return;
    }
    if (!fine) { const X = Math.floor(u), Y = Math.floor(v), o = (Y * w + X) * 4; if (X < 0 || Y < 0 || X >= w || Y >= h) { to[3] = 0; return; } const f = src[o + 3] / 255; to[0] = src[o] * f; to[1] = src[o + 1] * f; to[2] = src[o + 2] * f; to[3] = f; return; }
    u -= 0.5; v -= 0.5; const X = Math.floor(u), Y = Math.floor(v), p = u - X, q = v - Y; to[0] = to[1] = to[2] = to[3] = 0;
    for (const [i, j, f] of [[X, Y, (1 - p) * (1 - q)], [X + 1, Y, p * (1 - q)], [X, Y + 1, (1 - p) * q], [X + 1, Y + 1, p * q]]) { if (i < 0 || j < 0 || i >= w || j >= h || !f) continue; const o = (j * w + i) * 4, g = (src[o + 3] / 255) * f; to[0] += src[o] * g; to[1] += src[o + 1] * g; to[2] += src[o + 2] * g; to[3] += g; }
  };
  const c = [0, 0, 0, 0], r = [0, 0, 0, 0], b = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    const band = pose.glitch ? Math.floor(y / (3 * S)) : 0, jump = pose.glitch && rnd(band) < 0.5 ? Math.round((rnd(band + 50) - 0.5) * 14) * S : 0;
    for (let x = 0; x < w; x++) for (const side of copies) {
      const hop = split ? Math.max(0, Math.sin(turn + side * 2.1)) * 4 * S * Math.min(1, split / 12) : 0;
      let p = (x + 0.5 - ox - side * gap - jump) / small, q = (y + 0.5 - oy + hop) / small;
      if (wave) { const t = Math.max(0, Math.min(1.1, -q / tall)); p -= wave * t * Math.sin(turn + t * 3.4); }
      if (a) { const u = (p - mx) / k, v = (q - midY) / k; p = mx + u * cos + v * sin; q = my - u * sin + v * cos; }
      const u = p / sx + ox, v = q / sy + foot;
      if (u < -3 * S || v < -1 || u > w + 3 * S || v > h + 1) continue;
      pick(u, v, c);
      if (pose.glitch) { pick(u - 1.4 * S, v, r); pick(u + 1.4 * S, v, b); c[0] = r[3] ? r[0] : c[0] * 0.3; c[2] = b[3] ? b[2] : c[2] * 0.3; if (!c[3]) c[1] = 0; c[3] = Math.max(c[3], r[3] * 0.8, b[3] * 0.8); }
      if (c[3] < 0.02) continue;
      const o = (y * w + x) * 4, f = out[o + 3] / 255, g = c[3] + f * (1 - c[3]);
      for (let e = 0; e < 3; e++) out[o + e] = Math.min(255, Math.round((c[e] + out[o + e] * f * (1 - c[3])) / g));
      out[o + 3] = Math.round(g * 255);
      if (g > 0.99 && c[3] > 0.99) break;
    }
  }
  // Shadows where it stands now, one under each copy.
  const low = Math.max(0, Math.floor(oy - 5 * S)), stands = (x) => { for (let y = low; y < oy + S && y < h; y++) if (out[(y * w + x) * 4 + 3] > 120) return true; return false; };
  for (let x = 0; x < w; x++) {
    if (!stands(x)) continue;
    let e = x; while (e + 1 < w && stands(e + 1)) e++;
    for (let y = Math.floor(oy - (fine ? 1.1 * S : 0)); y < Math.min(h, oy + (fine ? 1.4 * S : 1)); y++) for (let X = x; X <= e; X++) {
      const o = (y * w + X) * 4, d = fine ? Math.hypot((X - (x + e) / 2) / ((e - x) / 2 + 0.5), (y - oy) / (1.2 * S)) : 0, s = fine ? 0.3 * (1 - d) : 0.22, f = out[o + 3] / 255; if (s <= 0 || f >= 1) continue;
      const g = f + s * (1 - f); for (let i = 0; i < 3; i++) out[o + i] = Math.round((out[o + i] * f + [30, 22, 38][i] * s * (1 - f)) / g); out[o + 3] = Math.round(g * 255);
    }
    x = e;
  }
  return out;
}
/** The same pose without what `twist` does to it. */
export const plain = (pose) => { const p = { ...pose, bare: 1 }; for (const f of ODD) delete p[f]; return p; };

/**
 * pose: dx, dy, squash (lower and wider), jiggle (wider), hx (face), lookX, lookY (eyes), eyes, mouth, open 0..3, puff, blush, hot, ear, wobble, hop,
 * paws ('up' | 'mouth' | 'wave' | 'none'), pawUp, tap (-1 | 1: that paw is lifted), foot, air (picked up), prop ('laptop'), propAt, fx.
 */
export function draw(look, step, pose = {}) {
  if (isOdd(pose)) return twist(draw(look, step, plain(pose)), W, H, 1, pose, CX + (pose.dx ?? 0), GROUND, false);
  const cv = new Canvas();
  const kind = look.animal in ANIMALS ? look.animal : 'capy';
  const c = paletteOf(COLORS[look.color] ?? (/^#[0-9a-f]{6}$/i.test(look.color ?? '') ? look.color : ANIMALS[kind].color));
  const sq = Math.round(pose.squash ?? 0), dy = pose.dy ?? 0, cx = CX + (pose.dx ?? 0);
  const hw = halfWidth(step) + sq + (pose.jiggle ?? 0), tall = TALL - sq;
  const low = GROUND - 2 + dy, top = low - tall + 1, fx = cx + (pose.hx ?? 0);

  // Shadow on the floor.
  const sw = hw - 1 + Math.min(0, dy);
  if (!pose.air && !pose.bare) for (let x = -sw; x < sw; x++) cv.put(CX + (pose.dx ?? 0) + x, GROUND, [30, 22, 38, 56]);

  // Round shoulders (wider ones on a wider body, so it stays a bun and not a box) and a tighter curve at the floor.
  const rx = 7 + (hw - 11) * 0.62, ry = 7;
  const cut = (y) => {
    const a = y - top, b = low - y;
    if (a < ry) return Math.round(rx - rx * Math.sqrt(1 - ((ry - a - 0.5) / ry) ** 2));
    return [3, 1, 1][b] ?? 0;
  };
  const inside = (x, y) => y >= top && y <= low && x >= cx - hw + cut(y) && x < cx + hw - cut(y);

  // Ears stay with the face, so they do not drift apart as the body spreads; they sink to where the head is.
  const [earRows, earAt, earUp] = {
    capy: [['.##.', '#bs#', '#ss#', '#ss#'], 9, 2], hamster: [['.###.', '#bbb#', '#bpp#', '#bpp#'], 9, 3], bear: [['.###.', '#bbb#', '#bpp#', '#bpp#', '#bbb#'], 10, 3],
  }[kind];
  for (const side of [-1, 1]) {
    const rows = side < 0 ? earRows : mirror(earRows), w = rows[0].length, at = earAt - Math.max(0, 14 - hw);
    let sink = 0;
    while (sink < 4 && !inside(fx + side * at - (side > 0 ? 1 : 0), top + sink + 1)) sink++;
    cv.art(side < 0 ? fx - at - Math.floor(w / 2) : fx + at - Math.ceil(w / 2), top - earUp + sink + (side > 0 && pose.ear ? 1 : 0), rows, { '#': c.line, b: c.base, s: c.shade, p: BLUSH });
  }

  // Feet: two nubs under the body; a walking pet lifts one at a time, a lifted pet lets them hang.
  for (const side of [-1, 1]) {
    if (pose.foot === side) continue;
    const x0 = side < 0 ? cx - Math.round(hw * 0.55) - 2 : cx + Math.round(hw * 0.55) - 1;
    if (pose.air) cv.art(x0 + (pose.air === 2 ? side : 0), low + 1, ['#b#', '#b#', '.#.'], { '#': c.line, b: c.shade });
    else for (let i = 0; i < 3; i++) cv.put(x0 + i, low + 1, c.line);
  }

  // Body: light from the top left, shade towards the bottom right, a softer line where the light falls.
  for (let y = top; y <= low; y++) for (let x = cx - hw; x < cx + hw; x++) {
    if (!inside(x, y)) continue;
    const lit = !inside(x - 1, y) || !inside(x, y - 1), dark = !inside(x + 1, y) || !inside(x, y + 1);
    if (lit || dark) { cv.put(x, y, lit && !dark && x < cx + hw * 0.5 ? c.soft : c.line); continue; }
    const shade = !inside(x + 3, y + 2) || !inside(x + 1, y + 3), glow = !inside(x - 2, y - 2) && x < cx + hw * 0.2 && y < top + 9;
    cv.put(x, y, shade ? c.shade : glow ? c.light : c.base);
  }

  // Light fur in the face and on the belly.
  const eyeY = top + 5, mid = eyeY + 4;
  if (kind === 'hamster') {
    for (let y = mid - 1; y < low; y++) {
      const half = y === mid - 1 ? 4 : y === mid ? 9 : 10;
      for (let x = fx - half; x < fx + half; x++) if (inside(x - 1, y) && inside(x + 1, y) && inside(x, y + 1)) cv.put(x, y, y >= low - 1 || x >= fx + half - 1 ? c.creamShade : c.cream);
    }
    cv.art(fx - 1, top + 1, ['ss', 'ss', 'ss'], { s: c.shade });
  } else if (kind === 'bear') cv.art(fx - 4, mid - 1, ['.cccccc.', 'cccccccs', 'cccccccs', '.ccccss.'], { c: c.cream, s: c.creamShade });
  else cv.art(fx - 4, mid - 2, ['.cccccc.', 'cccccccc', 'cccccccs', 'cccccccs', '.ccccss.'], { c: c.snout, s: c.light });

  // Nose and mouth.
  const [nose, noseY] = { capy: [['#..#'], mid - 1], hamster: [['pp'], mid], bear: [['####', '.##.'], mid - 1] }[kind];
  cv.art(fx - nose[0].length / 2, noseY, nose, { '#': INK, p: rgb('#E8788C') });
  const my = mid + 1, open = Math.min(3, pose.open ?? 0), says = { '#': INK, m: MOUTH, t: TONGUE };
  if (open) cv.art(fx - (open > 2 ? 3 : 2), my, [null, ['.mm.', '.mm.'], ['mmmm', 'mttm'], ['mmmmmm', 'mmttmm', '.tttt.']][open], says);
  else { const m = MOUTHS[pose.mouth ?? 'calm'] ?? MOUTHS.calm; cv.art(fx - m[0].length / 2, my, m, says); }

  // Eyes: big dark beads, set wide apart and low in the face, with the light caught at the top left.
  const mode = pose.eyes in EYES ? pose.eyes : 'open', far = kind === 'capy' ? 8 : 7, seeing = ['open', 'wide', 'droop', 'sleepy'].includes(mode);
  for (const side of [-1, 1]) {
    const rows = side > 0 && ['squeeze', 'droop'].includes(mode) ? mirror(EYES[mode]) : EYES[mode];
    const x0 = (side < 0 ? fx - far : fx + far - 3) + (seeing ? pose.lookX ?? 0 : 0), y0 = eyeY - (mode === 'wide' ? 1 : 0) + (seeing ? pose.lookY ?? 0 : 0);
    cv.art(x0, y0, rows, { '#': INK, g: GLOW, w: WHITE, '-': c.line, y: rgb('#FFC93C'), h: HEART });
    const big = pose.blush || pose.puff;
    for (let j = 0; j < (big ? 2 : 1); j++) for (let i = 0; i < (big ? 4 : 3); i++) {
      const x = side < 0 ? fx - far + 1 - i : fx + far - 2 + i, y = eyeY + 5 + j;
      if (inside(x - 1, y) && inside(x + 1, y)) cv.put(x, y, BLUSH);
    }
  }

  // Front paws rest under the chin; they come up when it does something with them.
  const fur = { '#': c.line, b: c.light, s: c.base };
  if (pose.paws === 'up' || pose.paws === 'wave') for (const side of [-1, 1]) {
    if (pose.paws === 'wave' && side < 0) { cv.art(fx - 6, low - 2, ['.##.', '#bb#'], fur); continue; }
    cv.art(side < 0 ? cx - hw - 1 : cx + hw - 3, top + 4 - (pose.pawUp ?? 0), ['.##.', '#bb#', '#bs#', '#bs#'], fur);
  } else if (pose.paws === 'mouth') for (const side of [-1, 1]) cv.art(side < 0 ? fx - 7 : fx + 3, my + 1, ['.##.', '#bb#', '.##.'], fur);
  else if (pose.paws !== 'none') for (const side of [-1, 1]) cv.art(side < 0 ? fx - 6 : fx + 2, low - 2 - (pose.tap === side ? 2 : 0), pose.tap === side ? ['.##.', '#bb#', '.##.'] : ['.##.', '#bb#'], fur);

  holds(cv, pose, fx, low, fur, c.line);
  wears(cv, look, fx + (pose.wobble ?? 0), top - (pose.hop ?? 0), c.line);
  around(cv, pose, { top, low, fx, cx, hw, my, line: c.line });
  return cv.px;
}

/** What it holds in front of it: its lower edge at `low`, middle at `fx`. */
export function holds(cv, pose, fx, low, fur, line) {
  if (pose.prop === 'laptop') {
    cv.sticker(fx - 5, low - 4, ['ssssssssss', 'sSSSSSSSSs', 'sSSSyySSSs', 'sSSSSSSSSs'], { s: rgb('#C9D2E3'), S: rgb('#9AA7C2'), y: rgb('#FFE08A') }, line);
    for (const side of [-1, 1]) cv.art(side < 0 ? fx - 9 : fx + 5, low - 2 - (pose.propAt === side ? 1 : 0), ['.##.', '#bb#', '.##.'], fur);
  }
}
/** What it wears: its lowest row overlaps the head, whose first row is `top`. */
export function wears(cv, look, x, top, line) {
  const hat = hatOf(look);
  if (hat) cv.sticker(x - Math.floor(Math.max(...hat.rows.map((r) => r.length)) / 2), top - hat.rows.length + hat.sit - (hat.float ?? 0), hat.rows, PAL, line);
}
/** Drops, hearts, food ... around a head at (fx, top) that is `side` wide to each side. */
export function around(cv, pose, at) {
  if (pose.hot) { const d = { d: rgb('#7FC4F5') }; cv.art(at.cx - at.hw + 1, at.top - 1, ['.d', 'dd'], d); cv.art(at.cx + at.hw - 3, at.top - 2, ['d.', 'dd'], d); }
  for (const [name, k] of pose.fx ?? []) effect(cv, name, k, { side: 12, ground: GROUND, ...at });
}

function effect(cv, name, k, at) {
  const left = at.fx - at.side, right = at.fx + at.side, put = (x, y, rows, map) => cv.sticker(x, y, rows, map, at.line);
  if (name === 'food' || name === 'spit') {
    const u = name === 'food' ? k / 3 : 1 - k / 3;
    for (const [side, late] of [[-1, 0], [1, 0.25]]) {
      const v = Math.max(0, Math.min(1, u * 1.25 - late));
      if (v >= 1) continue;
      const x = Math.round(lerp(at.fx + side * 19, at.fx, v)) - 2, y = Math.round(lerp(at.top, at.my, v) - Math.sin(v * Math.PI) * 9);
      put(x, y, side < 0 ? ['www.', 'wggw', 'wwww', 'wggw'] : ['bb..', 'bbbb', 'bbbb'], { w: rgb('#FFFDF5'), g: rgb('#A9A5B0'), b: rgb('#FFD36B') });
    }
  } else if (name === 'crumbs') {
    for (const [x, y] of [[-5, 1], [4, 2]]) cv.put(at.fx + x + (x < 0 ? -k : k), at.my + y + k, rgb('#F0D08A'));
  } else if (name === 'heart') {
    for (const [x, y, d] of [[right, at.top - 2, 0], [left - 4, at.top, 2]]) if (k >= d) put(x, y - (k - d), ['hh.hh', 'hwhhh', '.hhh.', '..h..'], { h: HEART, w: rgb('#FFC2CE') });
  } else if (name === 'stars') {
    [[left - 2, at.top - 2], [right + 1, at.top - 3], [left - 5, at.top + 3], [right + 4, at.top + 2]].forEach(([x, y], i) => cv.art(x - 1, y - 1, (i + k) % 2 ? ['.y.', 'yyy', '.y.'] : ['...', '.y.', '...'], { y: rgb('#FFD54A') }));
  } else if (name === 'confetti') {
    [[-17, -6, 'p'], [-12, -10, 'y'], [-7, -13, 'b'], [6, -13, 'g'], [11, -11, 'P'], [16, -7, 'y'], [-20, 0, 'g'], [19, 0, 'b']].forEach(([x, y, col], i) => cv.art(at.fx + x + (((k + i) % 3) - 1), at.top + y + k * 2, i % 2 ? ['aa'] : ['a', 'a'], { a: PAL[col] }));
  } else if (name === 'zzz') {
    [[0, 0], [4, -5], [9, -10]].slice(0, k + 1).forEach(([x, y]) => cv.art(right - 1 + x, at.top - 4 + y, ['zzz', '.z.', 'zzz'], { z: rgb('#8792C9') }));
  } else if (name === 'dream') {
    cv.put(right - 1, at.top + 1, WHITE); cv.put(right + 1, at.top - 1, WHITE);
    put(right + 1, at.top - 12, ['..wwwwwwww..', '.wwwwwwwwww.', 'wwwwwwwwwwww', 'wwwwwwwwwwww', '.wwwwwwwwww.', '..wwwwwwww..'], { w: WHITE });
    cv.art(right + 4, at.top - 11, [['bb....', 'bbbbbb', 'bbbbbb', 'bbbbbb'], ['.oook.', 'olloor', 'oloorr', '.orrr.'], ['.hh.hh', '.hhhhh', '..hhh.', '...h..']][k % 3], { ...PAL, b: rgb('#FFD36B'), h: HEART });
  } else if (name === 'puff') {
    cv.art(right + k * 2, at.my - 2 - k, k ? ['.ww.', 'wwww', '.ww.'] : ['ww'], { w: rgb('#DDE3EC') });
  } else if (name === 'ask') put(right + 1, at.top - 6, ['qqq', '..q', '.qq', '...', '.q.'], { q: rgb('#7F8FD6') });
  else if (name === 'call') put(right + 2, at.top - 7 - (k % 2), ['rr', 'rr', 'rr', '..', 'rr'], { r: rgb('#FF8A3D') });
  else if (name === 'note') cv.art(right + 1, at.top - 3 - k, ['.nnn', '.n.n', 'nn.n', 'nnnn'], { n: rgb('#8792C9') });
  else if (name === 'tick') put(right, at.top - 7, ['......g', '.....gg', 'g...gg.', 'gg.gg..', '.ggg...', '..g....'], { g: rgb('#5CC48B') });
  else if (name === 'stack') {
    // The heap of paper it jumps on: k sheets are left of its height, and what gets lower gets wider.
    const half = at.hw + 5 - k, sheet = (i) => { const l = (i % 2 ? 'g' : 'w').repeat(half * 2 - 2); return i % 3 === 1 ? '..' + l : i % 3 === 2 ? l + '..' : `.${l}.`; };
    put(at.cx - half, at.ground - k, Array.from({ length: k }, (_, i) => sheet(i)), { w: rgb('#FFFDF5'), g: rgb('#D3CBBB') });
  } else if (name === 'biteL' || name === 'biteR') {
    // A scrap from the pile beside it jumps into its mouth.
    const side = name === 'biteL' ? -1 : 1, v = Math.min(1, k / 3);
    put(Math.round(lerp(at.cx + side * (at.hw + 6), at.fx + side, v)) - 1, Math.round(lerp(at.ground - 4, at.my, v) - Math.sin(v * Math.PI)) - 1, ['ww.', 'wgw', 'www'], { w: rgb('#FFFDF5'), g: rgb('#A9A5B0') });
  } else if (name === 'fly') {
    // A butterfly that comes in from the right, sits on the hat for a moment and leaves to the left.
    const spot = [[20, -6], [15, -12], [10, -9], [5, -14], [1, -12], [1, -12], [1, -12], [-5, -16], [-12, -11], [-19, -15]][k];
    if (spot) cv.art(at.fx + spot[0] - 3, at.top + spot[1] - 2, k % 2 ? ['bb...bb', 'bBbnbBb', '.bBnBb.', '..b.b..'] : ['.bb.bb.', '.bBnBb.', '..BnB..', '..b.b..'], { b: rgb('#8FB8FF'), B: rgb('#5E86E0'), n: INK });
  } else if (name === 'thud') {
    for (const side of [-1, 1]) cv.art(at.cx + side * (at.hw + 2 + k) - 1, at.ground - 2 - k, ['.w.', 'www'], { w: rgb('#DDE3EC') });
  } else if (name === 'phones') {
    for (const side of [-1, 1]) cv.art(side < 0 ? left : right - 3, at.top + 5, ['nnn', 'nNn', 'nNn', 'nnn'], { n: rgb('#6C7BB5'), N: rgb('#94A3DC') });
    for (let i = 2 - at.side; i < at.side - 2; i++) if (Math.abs(i + 0.5) > 4) cv.put(at.fx + i, at.top - 1, rgb('#4B5688'));
    for (let j = 0; j < 5; j++) { cv.put(left + 1, at.top + j, rgb('#4B5688')); cv.put(right - 2, at.top + j, rgb('#4B5688')); }
  }
}

// ---------- what others leave on the floor ----------
/** The pile it eats bite by bite: n pictures of w x h cells, from a big heap (0) down to the last crumbs. */
export const PILE = { w: 28, h: 15, n: 4 };
const LEFT = { claude: ['#E08A62', '#F4B598', '#B9643F'], codex: ['#6E93C4', '#A9C3E4', '#4A6C9B'], other: ['#CDA36C', '#EBD0A0', '#A17A48'] };
const SCRAPS = { paper: ['www.', 'wggw', 'wwww', 'wggw'], ball: ['.ww.', 'wwgw', 'wgww', '.ww.'], box: ['bbba', 'baad', 'baad', 'addd'], chip: ['bba', 'bad', 'add'], crumb: ['ba', 'ad'], dot: ['a'] };
// Back to front: [what, left edge, how high it lies, whose colour].
const HEAPS = [
  [['paper', 11, 7, 0], ['chip', 8, 5, 1], ['box', 14, 5, 0], ['ball', 5, 3, 0], ['chip', 19, 3, 2], ['paper', 10, 4, 0], ['box', 3, 0, 1], ['paper', 16, 1, 0], ['chip', 8, 0, 0], ['ball', 12, 0, 0], ['chip', 21, 0, 0], ['crumb', 24, 0, 1]],
  [['paper', 11, 3, 0], ['chip', 8, 2, 1], ['chip', 15, 2, 0], ['box', 6, 0, 0], ['ball', 11, 0, 0], ['chip', 16, 0, 2], ['crumb', 20, 0, 1], ['dot', 4, 0, 0]],
  [['chip', 11, 0, 0], ['ball', 14, 0, 0], ['crumb', 8, 0, 1], ['dot', 19, 0, 2]],
  [['crumb', 13, 0, 0], ['dot', 10, 0, 1], ['dot', 17, 0, 2]],
];
export function pile(whose, stage) {
  const cv = new Canvas(PILE.w, PILE.h), line = rgb('#4A3540');
  for (const [what, x, up, i] of HEAPS[stage]) {
    const [a, b, d] = LEFT[whose[i % whose.length]].map(rgb), rows = SCRAPS[what];
    cv.sticker(x, PILE.h - 1 - up - rows.length, rows, { a, b, d, w: rgb('#FFFDF5'), g: rgb('#B9B4C0') }, line);
  }
  return cv.px;
}

// ---------- animations: each is a list of [pose, milliseconds] ----------
const seq = (n, ms, f) => Array.from({ length: n }, (_, i) => [f(i), ms]);
const breathe = (extra = {}) => [[{ ...extra }, 620], [{ ...extra, squash: 1 }, 760], [{ ...extra }, 620], [{ ...extra, squash: 1 }, 700], [{ ...extra, squash: 1, eyes: 'closed' }, 120], [{ ...extra }, 620], [{ ...extra, squash: 1 }, 760]];
/** Where the eyes go while it only sits there: idle0 .. idle8 = 3 columns of (left, middle, right) x 3 rows of (up, level, down). */
const gazes = Object.fromEntries([-1, 0, 1].flatMap((gx, i) => [-1, 0, 1].map((gy, j) => [`idle${i * 3 + j}`, { loop: true, frames: breathe(gx || gy ? { hx: gx, lookX: gx, lookY: gy } : {}) }])));

const DEAD = { mouth: 'line' };   // the straight face that makes an absurd move funny
const typing = (i) => ({ prop: 'laptop', paws: 'none', propAt: i % 2 ? 1 : -1, lookY: 1, squash: i === 4 ? 1 : 0 });
/** The same move towards something on the floor to the left (L) and to the right (R). */
const beside = (name, f) => ({ [name + 'L']: f(-1, 'biteL'), [name + 'R']: f(1, 'biteR') });
/** One jump onto the heap that is k high: up, down with all its weight, and it is one lower. */
const stomp = (k) => [[{ dy: -Math.min(5, k + 2), squash: -1, paws: 'up', eyes: 'happy', mouth: 'o', hop: 1, fx: [['stack', k]] }, 150], [{ dy: -k, squash: 3, jiggle: 1, eyes: 'squeeze', mouth: 'line', fx: [['stack', k]] }, 90], [{ dy: -(k - 1), squash: 3, jiggle: 1, eyes: 'squeeze', mouth: 'line', fx: [['stack', k - 1], ['thud', 0]] }, 130], [{ dy: -(k - 1), squash: 1, eyes: 'open', mouth: 'smile', fx: [['stack', k - 1]] }, 240]];
/** The absurd ones, for the menu and for now and then. */
export const ODDS = ['spin', 'tube', 'melt', 'glitch', 'clones', 'stare', 'upside', 'mosaic'];
export const ANIMS = {
  idle: { loop: true, frames: breathe() }, ...gazes,
  look: { frames: [[{ hx: -1, lookX: -1 }, 700], [{ hx: -1, lookX: -1, eyes: 'closed' }, 120], [{}, 200], [{ hx: 1, lookX: 1 }, 700], [{ hx: 1, ear: 1 }, 140], [{ hx: 1 }, 140], [{ hx: 1, ear: 1 }, 140], [{}, 200]] },
  yawn: { frames: [[{ eyes: 'closed' }, 260], [{ eyes: 'closed', open: 1, squash: 1 }, 220], [{ eyes: 'squeeze', open: 3, squash: -1 }, 800], [{ eyes: 'closed', open: 1 }, 160], [{ eyes: 'sleepy' }, 500], [{ eyes: 'closed' }, 180]] },
  stretch: { frames: [[{ squash: 2, eyes: 'closed' }, 320], [{ squash: 3, eyes: 'squeeze', mouth: 'line' }, 260], [{ squash: -1, eyes: 'squeeze', mouth: 'o', paws: 'up' }, 180], [{ squash: -2, eyes: 'squeeze', mouth: 'o', paws: 'up', pawUp: 2 }, 800], [{ squash: 1, jiggle: 1, eyes: 'happy' }, 140], [{ jiggle: -1, eyes: 'happy' }, 120], [{ eyes: 'happy', mouth: 'smile' }, 420]] },
  hum: { frames: seq(12, 240, (i) => ({ hx: [0, 1, 0, -1][i % 4], wobble: [1, 0, -1, 0][i % 4], squash: i % 2, eyes: 'happy', mouth: 'smile', fx: [['note', i % 4]] })) },
  dance: { frames: seq(16, 170, (i) => ({ dx: [0, 1, 0, -1][i % 4], squash: i % 2 ? 1 : -1, tap: i % 4 < 2 ? 1 : -1, eyes: 'happy', mouth: i % 8 < 4 ? 'joy' : 'smile', hop: i % 2 ? 0 : 1, fx: [['note', i % 4]] })) },
  sneeze: { frames: [[{ eyes: 'closed', open: 1 }, 260], [{ eyes: 'closed', open: 2, squash: -1 }, 420], [{ eyes: 'closed', open: 2, squash: -2, hop: 0 }, 300], [{ eyes: 'squeeze', open: 1, squash: 3, hop: 3, fx: [['puff', 0]] }, 90], [{ eyes: 'squeeze', mouth: 'line', squash: 2, hop: 2, fx: [['puff', 1]] }, 110], [{ eyes: 'wide', mouth: 'line', fx: [['puff', 2]] }, 420], [{ eyes: 'happy', mouth: 'wavy', blush: 1 }, 600]] },
  butterfly: { frames: [[1, 0], [1, -1], [1, -1], [0, -1], [0, -1], [0, -1], [0, -1], [0, -1], [-1, -1], [-1, -1]].map(([x, y], k) => [{ hx: x, lookX: x, lookY: y, eyes: k > 3 && k < 7 ? 'wide' : 'open', mouth: k > 3 && k < 7 ? 'o' : 'smile', fx: [['fly', k]] }, k > 3 && k < 7 ? 420 : 240]) },
  sleep: { loop: true, frames: seq(12, 620, (i) => ({ eyes: 'closed', mouth: 'line', squash: i % 6 < 3 ? 2 : 1, fx: i < 6 ? [['zzz', i % 3]] : [['dream', Math.floor((i - 6) / 2)]] })) },
  dnd: { loop: true, frames: seq(4, 700, (i) => ({ eyes: 'closed', mouth: 'smile', squash: i < 2 ? 1 : 0, fx: [['phones', 0]] })) },
  // Beside a working AI: typing on its own tiny laptop, now and then a look at the user.
  work: { loop: true, frames: [...seq(6, 190, typing), [{ prop: 'laptop', paws: 'none', lookY: 1 }, 1300], ...seq(5, 190, typing), [{ prop: 'laptop', paws: 'none', eyes: 'closed' }, 140], [{ prop: 'laptop', paws: 'none', mouth: 'smile' }, 2200], [{ prop: 'laptop', paws: 'none', eyes: 'closed' }, 140]] },
  // Squeezing: it jumps on a heap of paper until that is flat, looks proud, and the next heap comes.
  press: { loop: true, frames: [...[4, 3, 2].flatMap(stomp), [{ dy: -1, eyes: 'happy', mouth: 'joy', fx: [['stack', 1]] }, 900], [{ dy: -5, squash: -1, paws: 'up', eyes: 'happy', mouth: 'joy', fx: [['stack', 4]] }, 140]] },
  call: { loop: true, frames: [...seq(4, 230, (i) => ({ paws: 'wave', pawUp: i % 2 ? 3 : 1, eyes: 'open', mouth: 'o', squash: i % 2 ? -1 : 0, fx: [['call', i]] })), [{ paws: 'wave', pawUp: 1, fx: [['call', 0]] }, 2600], [{ paws: 'wave', pawUp: 1, eyes: 'closed', fx: [['call', 0]] }, 130]] },
  tapL: { frames: [[{ tap: -1, squash: 1, eyes: 'happy' }, 120]] },
  tapR: { frames: [[{ tap: 1, squash: 1, eyes: 'happy' }, 120]] },
  wave: { frames: seq(8, 150, (i) => ({ paws: 'wave', pawUp: i % 2 ? 3 : 1, eyes: 'happy', mouth: 'joy', wobble: i % 2 })) },
  done: { frames: [[{ squash: 2, eyes: 'star', mouth: 'smile', fx: [['tick', 0]] }, 260], [{ dy: -3, squash: -1, paws: 'up', eyes: 'star', mouth: 'joy', hop: 1, fx: [['confetti', 0], ['tick', 0]] }, 100], [{ dy: -4, squash: -1, paws: 'up', pawUp: 1, eyes: 'star', mouth: 'joy', hop: 2, fx: [['confetti', 1], ['tick', 0]] }, 140], [{ squash: 2, eyes: 'happy', mouth: 'joy', fx: [['confetti', 2], ['tick', 0]] }, 120], ...seq(6, 170, (i) => ({ paws: 'up', pawUp: i % 2, eyes: 'happy', mouth: 'joy', fx: [['confetti', 3 + i], ['tick', 0]] }))] },
  held: { loop: true, frames: seq(4, 190, (i) => ({ air: i % 2 ? 2 : 1, dy: -2, squash: -1, dx: [0, 1, 0, -1][i], paws: 'up', pawUp: i % 2, eyes: 'wide', mouth: 'o' })) },
  land: { frames: [[{ squash: 3, eyes: 'squeeze', mouth: 'line', fx: [['thud', 0]] }, 100], [{ squash: 2, eyes: 'squeeze', mouth: 'line', fx: [['thud', 1]] }, 90], [{ squash: -1, eyes: 'happy', mouth: 'smile' }, 110], [{ jiggle: 1, eyes: 'happy', mouth: 'smile' }, 120], [{ eyes: 'happy', mouth: 'smile' }, 260]] },
  stroke: { frames: seq(10, 150, (i) => ({ hx: [0, 1, 1, 0, -1, -1][i % 6], squash: [1, 2][i % 2], eyes: 'happy', mouth: 'cat', blush: 1, ear: i % 2, fx: [['heart', i % 5]] })) },
  cheer: { frames: [[{ squash: 2, eyes: 'closed' }, 260], ...seq(9, 160, (i) => ({ dy: [-2, -4, -2, 0][i % 4], squash: i % 4 === 3 ? 2 : -1, paws: 'up', pawUp: i % 2, eyes: 'heart', mouth: 'joy', blush: 1, hop: [1, 2, 1, 0][i % 4], fx: [['confetti', i], ['stars', i]] }))] },
  wait: { loop: true, frames: seq(4, 170, (i) => ({ open: i % 2 ? 3 : 2, eyes: 'wide', squash: i % 2 ? -1 : 0 })) },
  eat: { frames: [...[0, 1, 2].map((i) => [{ eyes: 'wide', open: 3, fx: [['food', i]] }, 100]), [{ eyes: 'wide', open: 2, fx: [['food', 3]] }, 70], [{ eyes: 'squeeze', puff: 1, squash: 1, mouth: 'line' }, 170]] },
  chew: { frames: seq(10, 130, (i) => ({ puff: i % 2, eyes: 'happy', paws: 'mouth', mouth: i % 2 ? 'line' : 'wavy', squash: i % 2, fx: i % 2 ? [['crumbs', (i >> 1) % 3]] : [] })) },
  gulp: { frames: [[{ eyes: 'closed', mouth: 'line' }, 180], [{ eyes: 'squeeze', mouth: 'line', squash: 2 }, 160], [{ jiggle: 2, eyes: 'happy', mouth: 'smile' }, 120], [{ jiggle: -1, eyes: 'happy', mouth: 'smile' }, 120], [{ jiggle: 1, eyes: 'happy', mouth: 'smile' }, 120]] },
  // `at` = the frame from which the new body size is shown.
  grow: { at: 3, frames: [[{ squash: 2, eyes: 'squeeze', mouth: 'line' }, 140], [{ jiggle: -1, eyes: 'wide', mouth: 'o' }, 110], [{ squash: 1, eyes: 'wide', mouth: 'o' }, 110], [{ jiggle: 3, eyes: 'wide', mouth: 'o' }, 130], [{ jiggle: -2, eyes: 'happy', mouth: 'joy', paws: 'up', fx: [['stars', 0]] }, 130], [{ jiggle: 2, eyes: 'happy', mouth: 'joy', paws: 'up', fx: [['stars', 1]] }, 130], [{ jiggle: -1, eyes: 'happy', mouth: 'joy', paws: 'up', fx: [['stars', 0]] }, 160], [{ eyes: 'happy', mouth: 'smile', fx: [['stars', 1]] }, 260]] },
  shrink: { at: 4, frames: [[{ jiggle: 1, eyes: 'closed' }, 200], [{ eyes: 'closed' }, 200], [{ jiggle: 1, eyes: 'closed' }, 200], [{ open: 1, eyes: 'closed', fx: [['puff', 0]] }, 180], [{ open: 1, eyes: 'closed', fx: [['puff', 1]] }, 180], [{ fx: [['puff', 2]] }, 180], [{ eyes: 'happy', mouth: 'smile' }, 260]] },
  burp: { frames: [[{ eyes: 'wide', mouth: 'line', puff: 1 }, 260], [{ eyes: 'squeeze', open: 2, squash: -1, fx: [['puff', 0]] }, 180], [{ eyes: 'squeeze', open: 1, fx: [['puff', 1]] }, 180], [{ eyes: 'closed', mouth: 'smile', blush: 1, fx: [['puff', 2]] }, 220], [{ eyes: 'happy', mouth: 'smile', blush: 1 }, 400]] },
  rub: { frames: seq(8, 190, (i) => ({ eyes: 'happy', mouth: i < 5 ? 'cat' : 'lick', blush: 1, jiggle: i % 2, tap: i % 2 ? 1 : -1 })) },
  full: { frames: seq(8, 240, (i) => ({ eyes: 'closed', open: i % 2 ? 1 : 2, hot: i % 4 < 2 ? 1 : 0, jiggle: i % 2 ? 2 : 0, blush: 1 })) },
  pat: { frames: seq(7, 150, (i) => ({ squash: [1, 2, 1, 0, 1, 0, 0][i], eyes: 'happy', mouth: 'cat', blush: 1, ear: i % 2, fx: [['heart', i]] })) },
  shy: { frames: seq(8, 130, (i) => ({ dx: [-1, 1][i % 2], eyes: 'squeeze', mouth: 'smile', blush: 1, paws: 'mouth' })) },
  jump: { frames: [[{ squash: 2, eyes: 'happy' }, 120], [{ dy: -3, squash: -1, paws: 'up', eyes: 'happy', mouth: 'joy', hop: 1 }, 80], [{ dy: -5, squash: -1, paws: 'up', eyes: 'happy', mouth: 'joy', hop: 2, fx: [['stars', 0]] }, 130], [{ dy: -3, paws: 'up', eyes: 'happy', mouth: 'joy', hop: 3, fx: [['stars', 1]] }, 80], [{ squash: 2, jiggle: 1, eyes: 'happy', mouth: 'joy', fx: [['thud', 0]] }, 110], [{ jiggle: -1, eyes: 'happy', mouth: 'smile' }, 110], [{ jiggle: 1, eyes: 'happy', mouth: 'smile' }, 110]] },
  refuse: { frames: seq(8, 120, (i) => ({ hx: i < 6 ? [-2, 2][i % 2] : 0, eyes: 'closed', mouth: 'sad', puff: 1 })) },
  spit: { frames: [[{ squash: 2, eyes: 'squeeze', mouth: 'line', puff: 1 }, 220], ...[0, 1, 2, 3].map((i) => [{ open: 3 - (i >> 1), eyes: 'wide', squash: -1, fx: [['spit', i]] }, 110]), [{ eyes: 'happy', mouth: 'lick' }, 400]] },
  think: { frames: seq(8, 240, (i) => ({ hx: 1, lookX: 1, lookY: -1, mouth: 'wavy', fx: i >= 2 ? [['ask', 0]] : [] })) },
  // The absurd ones. Each ends with a straight face, as if nothing had happened.
  spin: { frames: [[{ ...DEAD, squash: 2 }, 260], ...[...seq(8, 85, (i) => i), ...seq(16, 45, (i) => i), ...seq(8, 60, (i) => i), ...seq(9, 95, (i) => i)].map(([i, ms]) => [{ ...DEAD, xs: Math.round((Math.cos(((i + 1) / 8) * Math.PI * 2) - 1) * 50) / 5 }, ms]), [{ ...DEAD, eyes: 'dizzy', wobble: 1, fx: [['stars', 0]] }, 200], [{ ...DEAD, eyes: 'dizzy', wobble: -1, fx: [['stars', 1]] }, 200], [{ ...DEAD, eyes: 'dizzy', wobble: 1, fx: [['stars', 0]] }, 200], [{ ...DEAD }, 1100]] },
  tube: { frames: [[{ squash: 3, eyes: 'closed' }, 220], ...seq(50, 62, (i) => ({ ys: i % 10 > 7 ? 3.4 : 6, xs: -3, wave: 6, phase: ((i % 10) * 12) / 10, eyes: 'wide', mouth: 'joy' })), [{ ys: -4, xs: 2, eyes: 'closed', ...DEAD }, 160], [{ ...DEAD }, 1000]] },
  melt: { frames: [[{ eyes: 'sleepy', ...DEAD }, 500], ...[[-1, 0.6], [-2, 1.2], [-3.4, 2.2], [-4.6, 3], [-5.6, 3.8], [-6.2, 4.4]].map(([ys, xs]) => [{ ys, xs, eyes: 'sleepy', ...DEAD }, 210]), [{ ys: -6.6, xs: 4.8, eyes: 'open', ...DEAD }, 1300], [{ ys: -6.6, xs: 4.8, eyes: 'closed', ...DEAD }, 130], [{ ys: -6.6, xs: 4.8, eyes: 'open', ...DEAD }, 900], [{ ys: -7, xs: 5, eyes: 'closed', ...DEAD }, 160], [{ ys: 4, xs: -2, eyes: 'wide', mouth: 'o' }, 110], [{ ys: -1.4, xs: 1, eyes: 'open', ...DEAD }, 100], [{ ys: 1, xs: -0.6, ...DEAD }, 90], [{ ...DEAD }, 800]] },
  glitch: { frames: [[{}, 700], [{ glitch: 1 }, 70], [{}, 260], [{ glitch: 2 }, 60], [{ glitch: 3 }, 60], [{ glitch: 4, dx: 2 }, 70], [{ mosaic: 2, dx: 2 }, 90], [{ glitch: 5, eyes: 'dizzy' }, 60], [{ glitch: 6, eyes: 'dizzy' }, 60], [{ eyes: 'dizzy', open: 2, dx: -2 }, 1300], [{ glitch: 7, eyes: 'dizzy' }, 60], [{ glitch: 8 }, 60], [{ mosaic: 3 }, 90], [{ glitch: 9 }, 70], [{ eyes: 'closed' }, 260], [{ ...DEAD }, 1100]] },
  clones: { frames: [[{ squash: 3, eyes: 'squeeze', ...DEAD }, 260], [{ split: 5, eyes: 'wide', mouth: 'o' }, 90], [{ split: 11, eyes: 'wide', mouth: 'o' }, 90], ...seq(22, 110, (i) => ({ split: 17, phase: (i * 2) % 12, eyes: 'happy', mouth: i % 4 < 2 ? 'joy' : 'smile', hx: [0, 1, 0, -1][i % 4], tap: i % 4 < 2 ? 1 : -1 })), [{ split: 17, ...DEAD }, 900], [{ split: 9, eyes: 'closed', ...DEAD }, 80], [{ squash: 2, eyes: 'squeeze', ...DEAD }, 150], [{ ...DEAD }, 700]] },
  stare: { frames: [[{ ...DEAD }, 500], ...[0.6, 1.4, 2.4, 3.6, 5].map((v) => [{ xs: v, ys: v, eyes: 'wide', ...DEAD }, 260]), [{ xs: 6, ys: 6, eyes: 'wide', ...DEAD }, 1900], [{ xs: 6, ys: 6, eyes: 'closed', ...DEAD }, 140], [{ xs: 6, ys: 6, eyes: 'wide', ...DEAD }, 1200], [{ xs: -1, ys: -1, eyes: 'open', ...DEAD }, 110], [{ ...DEAD }, 600]] },
  upside: { frames: [[{ squash: 3, ...DEAD }, 200], ...[3, 6, 9].map((rot) => [{ rot, eyes: 'wide', mouth: 'o' }, 70]), [{ rot: 12, ...DEAD }, 1100], [{ rot: 12, eyes: 'closed', ...DEAD }, 130], ...seq(10, 150, (i) => ({ rot: 12 + [0.8, 0, -0.8, 0][i % 4], dx: [-1, -2, -1, 0, 1, 2, 3, 2, 1, 0][i], ...DEAD })), [{ rot: 12, eyes: 'closed', ...DEAD }, 130], [{ rot: 12, ...DEAD }, 700], ...[15, 18, 21].map((rot) => [{ rot, eyes: 'wide', mouth: 'o' }, 70]), [{ rot: 24, squash: 3, eyes: 'squeeze', ...DEAD, fx: [['thud', 0]] }, 120], [{ ...DEAD }, 800]] },
  mosaic: { frames: [[{ eyes: 'happy', mouth: 'smile' }, 400], [{ mosaic: 2 }, 160], [{ mosaic: 3 }, 160], ...seq(16, 140, (i) => ({ mosaic: 4, dx: [0, 1, 0, -1][i % 4] * 2, squash: i % 2 ? 2 : -1 })), [{ mosaic: 4 }, 900], [{ mosaic: 3 }, 160], [{ mosaic: 2 }, 160], [{ ...DEAD, blush: 1 }, 1100]] },
  // Crumbs on the floor: it notices them, sniffs, and eats. `at` = the moment a bite is gone from the pile.
  ...beside('notice', (s) => ({ frames: [[{ hx: s, lookX: s, lookY: 1, eyes: 'wide', mouth: 'o', squash: -1, ear: 1, hop: 1 }, 190], [{ hx: s, lookX: s, lookY: 1, eyes: 'wide', mouth: 'o' }, 420], [{ hx: s, eyes: 'closed' }, 110], [{ hx: s, lookX: s, lookY: 1, mouth: 'lick' }, 460]] })),
  ...beside('sniff', (s) => ({ loop: true, frames: [...seq(4, 150, (i) => ({ hx: 2 * s, lookX: s, lookY: 1, squash: 2 + (i % 2), ear: i % 2, mouth: 'line' })), [{ hx: 2 * s, eyes: 'closed', squash: 2, mouth: 'line' }, 520], [{ hx: s, lookY: -1, mouth: 'wavy' }, 620]] })),
  ...beside('munch', (s, bite) => ({ at: 2, frames: [[{ hx: s, lookX: s, lookY: 1, open: 1, squash: -1 }, 130], [{ hx: 2 * s, lookX: s, lookY: 1, eyes: 'wide', open: 3, squash: 3 }, 90], ...[0, 1, 2, 3].map((k) => [{ hx: 2 * s, eyes: 'wide', open: k < 3 ? 3 : 2, squash: 2, fx: [[bite, k]] }, 75]), [{ hx: s, eyes: 'squeeze', puff: 1, mouth: 'line', squash: 1 }, 150], [{ hx: s, eyes: 'happy', puff: 1, mouth: 'wavy' }, 140], [{ hx: s, eyes: 'happy', mouth: 'line', squash: 1 }, 130]] })),
  walk: { loop: true, frames: [[{ foot: -1, squash: 1, wobble: 1 }, 120], [{ foot: -1, dy: -1 }, 110], [{}, 100], [{ foot: 1, squash: 1, wobble: -1 }, 120], [{ foot: 1, dy: -1 }, 110], [{}, 100]] },
};
