// Look at the pet without starting it, and measure what makes it readable at real size.
//   node look.mjs check                                   numbers, exit code 1 when one is off
//   node look.mjs <out.png> faces|fat|poses|hats|colors|pile|anim:<name>|show [zoom] [animal] [step]
//   node look.mjs <out.png> film:pets|film:eat|film:press [zoom]      moving pictures (APNG) for the README
import fs from 'node:fs';
import * as A from './art.mjs';
import { tile } from './sheets.mjs';
import { png, chunk, MARK } from './png.mjs';

const kinds = Object.keys(A.ANIMALS);
const light = (px, i) => 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];

/** Problems of one body: light from the top left, no lonely pixels, readable on black and on white, few colours. */
export function problems(look, step) {
  const px = A.draw({ ...look, hat: 'none' }, step, {}), at = (x, y) => (y * A.W + x) * 4, solid = (x, y) => px[at(x, y) + 3] === 255;
  const out = [], colours = new Set(), rim = [], CX = 36;
  let sum = 0, n = 0, area = 0, lonely = 0, inner = 0;
  for (let y = 1; y < A.H - 1; y++) for (let x = 1; x < A.W - 1; x++) {
    if (!solid(x, y)) continue;
    const i = at(x, y), same = (dx, dy) => solid(x + dx, y + dy) && px.compare(px, i, i + 3, at(x + dx, y + dy), at(x + dx, y + dy) + 3) === 0;
    area++; colours.add(px.readUInt32BE(i));
    if (![-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => (dx || dy) && same(dx, dy)))) lonely++;
    if (!solid(x - 1, y) || !solid(x + 1, y) || !solid(x, y - 1) || !solid(x, y + 1)) { rim.push(light(px, i)); continue; }
    inner += light(px, i);
    // Each pixel of the left half against its mirror image, so that a white belly counts on both sides.
    if (x < CX - 6 && solid(2 * CX - 1 - x, y)) { sum += light(px, i) - light(px, at(2 * CX - 1 - x, y)); n++; }
  }
  const lit = sum / n, edge = rim.reduce((a, b) => a + b, 0) / rim.length, fur = inner / (area - rim.length);
  if (!(lit > 4)) out.push(`光不像从左上来（左边只比右边亮 ${lit.toFixed(0)}）`);
  if (lonely > 14) out.push(`杂点 ${lonely} 个`);
  if (fur - edge < 45) out.push(`描边和毛色太接近（差 ${(fur - edge).toFixed(0)}）`);
  if (edge > 120) out.push('描边在白色壁纸上看不清');
  if (fur < 90) out.push('身体在黑色壁纸上看不清');
  if (colours.size > 20) out.push(`颜色太多（${colours.size}）`);
  return { out, lit, lonely, gap: fur - edge, colours: colours.size };
}

function picture(out, mode, zoom, animal, step) {
  const frames = [], plain = (a, s, pose = {}, hat) => frames.push(A.draw({ animal: a, color: 'natural', hat }, s, pose));
  const mid = (n) => { const f = A.ANIMS[n].frames; return f[Math.floor(f.length / 2)][0]; };
  let cols = 5;
  if (mode === 'faces') { cols = 3; for (const s of [0, 4, 9]) for (const a of kinds) plain(a, s); }
  else if (mode === 'fat') for (const a of kinds) for (const s of [0, 2, 4, 7, 9]) plain(a, s);
  else if (mode === 'poses') { cols = 7; for (const n of Object.keys(A.ANIMS)) if (!/^idle\d/.test(n)) plain(animal, step, mid(n)); }
  else if (mode === 'hats') { cols = 6; for (const h of [...Object.keys(A.HATS), 'none']) plain(animal, step, {}, h); }
  else if (mode === 'colors') { cols = 7; for (const a of kinds) for (const c of Object.keys(A.COLORS)) frames.push(A.draw({ animal: a, color: c }, step, {})); }
  else if (mode === 'show') {
    // One page for people: bodies, hats, what it does.
    cols = 6;
    for (const a of kinds) for (const s of [0, 5]) plain(a, s);
    for (const [a, h] of [['hamster', 'santa'], ['capy', 'chef'], ['bear', 'wizard'], ['hamster', 'crown'], ['capy', 'duck'], ['bear', 'mushroom']]) plain(a, 2, {}, h);
    for (const [a, n] of [['capy', 'work'], ['hamster', 'call'], ['bear', 'done'], ['capy', 'press'], ['hamster', 'jump'], ['bear', 'sleep'], ['capy', 'held'], ['hamster', 'cheer'], ['bear', 'butterfly'], ['capy', 'eat'], ['hamster', 'stroke'], ['bear', 'dnd']]) plain(a, 2, mid(n));
  } else if (mode === 'pile') {
    // What lies on the floor, at every bite, beside the one who eats it.
    cols = A.PILE.n;
    for (const who of [['claude'], ['codex'], ['other'], ['claude', 'codex', 'other']]) for (let s = 0; s < A.PILE.n; s++) {
      const f = A.draw({ animal, color: 'natural' }, step, { ...A.ANIMS.munchL.frames[1 + s][0], dx: 14 }), p = A.pile(who, s), x0 = 50 - A.halfWidth(step) - [12, 9, 8, 8][s] - A.PILE.w / 2;
      for (let y = 0; y < A.PILE.h; y++) for (let x = 0; x < A.PILE.w; x++) { const i = (y * A.PILE.w + x) * 4; if (p[i + 3] && x0 + x >= 0) f.set(p.subarray(i, i + 4), ((A.GROUND + 1 - A.PILE.h + y) * A.W + x0 + x) * 4); }
      frames.push(f);
    }
  } else if (A.ANIMS[mode.slice(5)]) { cols = 6; for (const [p] of A.ANIMS[mode.slice(5)].frames) plain(animal, step, p); }
  else throw new Error(`不认识：${mode}`);
  const t = tile(frames, cols), big = Buffer.alloc(t.w * zoom * t.h * zoom * 4);
  for (let y = 0; y < t.h * zoom; y++) for (let x = 0; x < t.w * zoom; x++) {
    const i = (Math.floor(y / zoom) * t.w + Math.floor(x / zoom)) * 4, a = t.px[i + 3] / 255, j = (y * t.w * zoom + x) * 4;
    for (let k = 0; k < 3; k++) big[j + k] = t.px[i + k] * a + [226, 232, 238][k] * (1 - a);
    big[j + 3] = 255;
  }
  fs.writeFileSync(out, png(t.w * zoom, t.h * zoom, big));
}

/** Pictures one after the other in one PNG file; every browser plays it. list = [[RGBA, ms]] */
function apng(w, h, list) {
  const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; }, out = [MARK];
  let seq = 0;
  list.forEach(([px, ms], i) => {
    const one = png(w, h, px, 9), size = one.readUInt32BE(33), data = one.subarray(41, 41 + size), time = Buffer.alloc(6);
    time.writeUInt16BE(ms, 0); time.writeUInt16BE(1000, 2);
    if (!i) out.push(one.subarray(8, 33), chunk('acTL', u32(list.length, 0)));
    out.push(chunk('fcTL', Buffer.concat([u32(seq++, w, h, 0, 0), time])), i ? chunk('fdAT', Buffer.concat([u32(seq++), data])) : chunk('IDAT', data));
  });
  return Buffer.concat([...out, chunk('IEND', Buffer.alloc(0))]);
}
/** What an animal does at a moment: acts = [[name, how often]], one after the other. */
function at(acts, ms) {
  for (const [name, times] of acts) for (let k = 0; k < times; k++) for (const [pose, long] of A.ANIMS[name].frames) { if (ms < long) return pose; ms -= long; }
  return {};
}
const length = (acts) => acts.reduce((n, [name, times]) => n + times * A.ANIMS[name].frames.reduce((m, f) => m + f[1], 0), 0);
function film(out, what, zoom) {
  const STEP = 80, shots = [], put = (into, wide, px, w, h, x0, y0) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (px[i + 3] && x0 + x >= 0 && x0 + x < wide) into.set(px.subarray(i, i + 4), ((y0 + y) * wide + x0 + x) * 4); } };
  const paper = (wide) => { const b = Buffer.alloc(wide * A.H * 4); for (let i = 0; i < b.length; i += 4) b.set([223, 233, 227, 255], i); return b; };
  let wide;
  if (what === 'pets') {
    wide = A.W * 3;
    const who = [[{ animal: 'hamster', color: 'natural' }, 3, [['idle', 1], ['stroke', 1], ['wave', 1], ['spin', 1]]], [{ animal: 'capy', color: 'natural' }, 5, [['work', 1], ['done', 1], ['dance', 1], ['tube', 1]]], [{ animal: 'bear', color: 'natural' }, 7, [['sleep', 1], ['stretch', 1], ['butterfly', 1]]]];
    for (let t = 0, end = Math.min(...who.map((w) => length(w[2]))); t < end; t += STEP) { const p = paper(wide); who.forEach(([look, step, acts], i) => put(p, wide, A.draw(look, step, at(acts, t)), A.W, A.H, i * A.W, 0)); shots.push(p); }
  } else if (what === 'press') {
    // One round of the loop, each of the three a third of it later than the one beside it.
    wide = A.W * 3; const all = length([['press', 1]]);
    for (let t = 0; t < all; t += STEP) { const p = paper(wide); ['hamster', 'capy', 'bear'].forEach((animal, i) => put(p, wide, A.draw({ animal, color: 'natural' }, [2, 5, 3][i], at([['press', 1]], (t + (i * all) / 3) % all)), A.W, A.H, i * A.W, 0)); shots.push(p); }
  } else {
    // Its trade mark: a small heap appears, it notices, walks over, eats it bite by bite, and is content.
    wide = A.W + 70;
    const look = { animal: 'capy', color: 'natural' }, step = 4, home = 66, near = 26, heap = 2, top = A.GROUND + 1 - A.PILE.h, one = length([['walk', 1]]), go = one * 4;
    const scene = (anim, ms, x, left) => { for (let t = 0; t < ms; t += STEP) { const p = paper(wide), w = typeof x === 'function' ? x(t / ms) : x; if (left < A.PILE.n) put(p, wide, A.pile(['claude', 'codex'], left), A.PILE.w, A.PILE.h, heap, top); put(p, wide, A.draw(look, step, at([[anim, 9]], t)), A.W, A.H, Math.round(w), 0); shots.push(p); } };
    scene('idle', 900, home, A.PILE.n); scene('noticeL', length([['noticeL', 1]]), home, 0); scene('walk', go, (k) => home + (near - home) * k, 0);
    for (let s = 0; s < A.PILE.n; s++) scene('munchL', length([['munchL', 1]]), near, s);
    scene('burp', length([['burp', 1]]), near, A.PILE.n); scene('walk', go, (k) => near + (home - near) * k, A.PILE.n); scene('done', length([['done', 1]]), home, A.PILE.n);
  }
  // Equal pictures one after the other become one that stays longer.
  const list = [];
  for (const p of shots) { const last = list.at(-1); if (last?.[0].equals(p)) last[1] += STEP; else list.push([p, STEP]); }
  const big = list.map(([p, ms]) => { const b = Buffer.alloc(p.length * zoom * zoom); for (let y = 0; y < A.H * zoom; y++) for (let x = 0; x < wide * zoom; x++) p.copy(b, (y * wide * zoom + x) * 4, (Math.floor(y / zoom) * wide + Math.floor(x / zoom)) * 4, (Math.floor(y / zoom) * wide + Math.floor(x / zoom)) * 4 + 4); return [b, ms]; });
  fs.writeFileSync(out, apng(wide * zoom, A.H * zoom, big));
}

if (process.argv[1]?.endsWith('look.mjs')) {
  const [, , first, mode = 'faces', zoom = '4', animal = 'capy', step = '4'] = process.argv;
  if (first === 'check') {
    let bad = 0;
    for (const animal of kinds) for (const color of Object.keys(A.COLORS)) for (const step of [0, 4, 9]) {
      const r = problems({ animal, color }, step);
      if (r.out.length) { bad++; console.log(`${animal} ${color} ${step}: ${r.out.join('；')}`); }
      else if (color === 'natural') console.log(`${animal} ${step}: 好（左边亮 ${r.lit.toFixed(0)}，杂点 ${r.lonely}，描边差 ${r.gap.toFixed(0)}，${r.colours} 色）`);
    }
    console.log(bad ? `${bad} 个有问题` : '63 个组合都没有问题');
    process.exitCode = bad ? 1 : 0;
  } else if (mode.startsWith('film:')) film(first, mode.slice(5), Number(zoom));
  else picture(first, mode, Number(zoom), animal, Number(step));
}
