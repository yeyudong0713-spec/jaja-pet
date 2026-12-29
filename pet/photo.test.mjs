// Pets made from a picture, and the page they are made on. The test picture is drawn here: a bear on a noisy meadow.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import * as J from '../lib.mjs';
import { png, unpng } from './png.mjs';
import { resize, findFigure, ownFigure, ownMask, lift, closer } from './cut.mjs';
import { findJoints } from './find.mjs';
import { eye, spread, around } from './segment.mjs';
import { prepare, drawRig, smoothMove, topOfRig, MOVES } from './rig.mjs';
import { ODDS, isOdd } from './art.mjs';
import * as M from './mine.mjs';
import { pack, bake } from './bake.mjs';
import { Home } from './home.mjs';
import { CHORES } from './chore.mjs';

const EYES = [[168, 96], [212, 96]];
/** { w, h, px, truth }: body, head, ears, eyes; `clear` = without background. */
function bear(clear = false) {
  const w = 380, h = 320, px = new Uint8ClampedArray(w * h * 4), truth = new Uint8Array(w * h);
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 14;
  const inside = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c = y < 150 ? [150, 190, 220] : [120, 165, 110], a = clear ? 0 : 255;
    const body = inside(x, y, 190, 215, 78, 80), head = inside(x, y, 190, 100, 66, 58), ears = inside(x, y, 140, 52, 22, 22) || inside(x, y, 240, 52, 22, 22);
    if (body || head || ears) {
      c = [150, 98, 58]; a = 255; truth[y * w + x] = 1;
      if (inside(x, y, 190, 225, 44, 50) || inside(x, y, 190, 122, 24, 17)) c = [226, 190, 150];
      if (EYES.some(([ex, ey]) => inside(x, y, ex, ey, 7, 8)) || inside(x, y, 190, 115, 7, 5)) c = [28, 20, 22];
    }
    const n = noise(), i = (y * w + x) * 4;
    px[i] = c[0] + n; px[i + 1] = c[1] + n; px[i + 2] = c[2] + n; px[i + 3] = a;
  }
  return { w, h, px, truth };
}
const clearMask = (img) => Float32Array.from({ length: img.w * img.h }, (_, i) => img.px[i * 4 + 3] / 255);
function same(mask, truth) { let both = 0, any = 0; for (let i = 0; i < truth.length; i++) { const m = mask[i] > 0.5, t = truth[i] === 1; if (m && t) both++; if (m || t) any++; } return both / any; }
const cutBear = () => { const b = bear(true); return lift(b, clearMask(b)); };
function box(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-photo-test-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }

test('PNG files come back pixel for pixel, with and without the photo filter', () => {
  const b = bear(true), same4 = (p) => Buffer.from(p.px.buffer, p.px.byteOffset, p.px.byteLength).equals(Buffer.from(b.px.buffer));
  for (const sub of [false, true]) { const p = unpng(png(b.w, b.h, b.px, 3, sub)); assert.deepEqual([p.w, p.h], [b.w, b.h]); assert.ok(same4(p)); }
  assert.throws(() => unpng(Buffer.from('not a picture at all')));
  assert.throws(() => unpng(png(b.w, b.h, b.px), 200), 'bigger than allowed');
});

test('finds the figure in a photo without help, and strokes of the user win', () => {
  const b = bear(), { truth } = b;
  assert.equal(ownMask(b), false);
  assert.equal(ownMask(bear(true)), true);
  assert.ok(same(findFigure(b), truth) > 0.93);
  const without = findFigure(b, { drop: [[140, 45, 12], [132, 52, 12]] });
  assert.ok(without[45 * b.w + 140] < 0.5, 'what was rubbed out is gone');
  const more = findFigure(b, { keep: [[60, 250, 14]] });
  assert.ok(more[250 * b.w + 60] > 0.5, 'what was painted back is there');
});

const HERE = import.meta.dirname, sum = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(HERE, 'model', f))).digest('hex');
test('the model files are exactly the ones that were checked, and their licences are with them', () => {
  assert.equal(sum('u2netp.onnx'), '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8');
  assert.equal(sum('ort-wasm-simd-threaded.wasm'), '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d');
  // The two scripts are text: git may have given them other line endings on the way.
  const script = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(HERE, 'model', f), 'latin1').replaceAll('\r\n', '\n'), 'latin1').digest('hex');
  assert.equal(script('ort.wasm.min.mjs'), 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234');
  assert.equal(script('ort-wasm-simd-threaded.mjs'), '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3');
  const text = fs.readFileSync(path.join(HERE, 'model', 'LICENSES.txt'), 'utf8');
  for (const s of ['Copyright (c) Microsoft Corporation', 'Permission is hereby granted', 'Apache License', 'Xuebin Qin']) assert.ok(text.includes(s), s);
});

test('the small model sees the figure, and strokes of the user still win over it', async () => {
  const at = path.join(HERE, 'model'), see = await eye(await import('./model/ort.wasm.min.mjs'), fs.readFileSync(path.join(at, 'u2netp.onnx')), fs.readFileSync(path.join(at, 'ort-wasm-simd-threaded.wasm')));
  const b = bear(), prior = await see(b);
  assert.equal(prior.length, b.w * b.h);
  for (const share of [0.5, 1]) assert.ok(same(findFigure(b, { prior, share }), b.truth) > 0.93, `share ${share}`);
  assert.ok(findFigure(b, { prior, drop: [[140, 45, 12], [132, 52, 12]] })[45 * b.w + 140] < 0.5);
  assert.ok(findFigure(b, { prior, keep: [[60, 250, 14]] })[250 * b.w + 60] > 0.5);
  const blank = { w: 60, h: 60, px: new Uint8ClampedArray(60 * 60 * 4).fill(200) }, seen = await see(blank);
  assert.ok(seen === null || seen.length === 3600, 'an empty picture does no harm');
});

test('a model that is unsure is not believed, and a wrong one can be outvoted by the picture', () => {
  assert.equal(spread(new Float32Array(320 * 320).fill(0.3), 50, 40), null, 'saw nothing');
  assert.equal(spread(new Float32Array(320 * 320).fill(1), 50, 40), null, 'saw everything');
  const dot = new Float32Array(200 * 160); for (let y = 60; y < 100; y++) for (let x = 20; x < 80; x++) dot[y * 200 + x] = 1;
  const [x, y, w, h] = around(dot, { w: 200, h: 160 });
  assert.ok(x < 20 && y < 60 && x + w > 80 && y + h > 100 && w < 120);
  assert.equal(around(new Float32Array(100 * 80).fill(1), { w: 100, h: 80 }), null, 'nothing to look closer at');
  const b = bear(), vague = Float32Array.from(b.truth, (_, i) => (Math.floor(i / b.w) < 60 ? 0.4 : 0.1)); // only a haze in the sky
  assert.ok(same(findFigure(b, { prior: vague }), b.truth) > 0.93);
});

test('a belly of another colour is not a hole; a gap one can look through is', () => {
  // A brown ball on a meadow; the model left out a round place in it. In the middle that is a belly, close to the outline it depends on the colour.
  const w = 300, h = 300, inside = (i, cy, r) => Math.hypot((i % w) - 150, Math.floor(i / w) - cy) < r;
  const middle = (cy, r, colour) => {
    const px = new Uint8ClampedArray(w * h * 4), prior = new Float32Array(w * h); let seed = 3;
    for (let i = 0; i < w * h; i++) { const n = ((seed = (seed * 16807) % 2147483647) % 9) - 4, hole = inside(i, cy, r), ball = inside(i, 160, 90), c = hole ? colour : ball ? [110, 60, 40] : [120, 165, 110]; px.set([c[0] + n, c[1] + n, c[2] + n, 255], i * 4); prior[i] = ball && !hole ? 1 : 0; }
    return findFigure({ w, h, px }, { prior, share: 1 })[cy * w + 150];
  };
  assert.ok(middle(160, 45, [245, 235, 215]) > 0.5, 'a light belly');
  assert.ok(middle(97, 21, [245, 235, 215]) > 0.5, 'a light spot close to the outline');
  assert.ok(middle(97, 21, [120, 165, 110]) < 0.5, 'the meadow seen through a gap');
});

test('finds eyes, ears and the way it sits; what the user dragged is taken as it is', () => {
  const cut = cutBear(), f = findJoints(cut), back = (p) => [p[0] * cut.s + cut.x, p[1] * cut.s + cut.y];
  for (const [n, e] of [['eyeL', EYES[0]], ['eyeR', EYES[1]]]) assert.ok(Math.hypot(back(f.joints[n])[0] - e[0], back(f.joints[n])[1] - e[1]) < 6, n);
  assert.equal(f.kind, 'front');
  assert.ok(f.joints.earL && f.joints.earR && f.joints.pawL && f.joints.pawR);
  assert.ok(f.joints.neck[1] > f.joints.head[1] && f.joints.body[1] > f.joints.neck[1]);
  const g = findJoints(cut, { eyeL: [120, 80], eyeR: [170, 80] });
  assert.ok(Math.hypot(g.joints.eyeL[0] - 120, g.joints.eyeL[1] - 80) < 3);
});

test('a cartoon in loose parts stays whole, and shining eyes in a dark face are eyes', () => {
  // A robot: head, body and hands float apart; light eyes on a dark screen.
  const robot = (clear) => {
    const w = 320, h = 360, px = new Uint8ClampedArray(w * h * 4), truth = new Uint8Array(w * h), box4 = (x, y, a, b, c, d) => x >= a && x < c && y >= b && y < d;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, eye = [130, 190].some((X) => Math.hypot(x - X, y - 105) < 11);
      const c = eye ? [130, 240, 230] : box4(x, y, 100, 75, 220, 145) ? [40, 48, 80] : box4(x, y, 80, 50, 240, 170) || box4(x, y, 95, 182, 225, 290) || box4(x, y, 60, 190, 84, 250) || box4(x, y, 236, 190, 260, 250) || box4(x, y, 115, 290, 145, 330) || box4(x, y, 175, 290, 205, 330) ? [150, 172, 214] : null;
      truth[i] = c ? 1 : 0; px.set(c ? [...c, 255] : clear ? [0, 0, 0, 0] : [250, 250, 250, 255], i * 4);
    }
    return { w, h, px, truth };
  };
  const own = robot(true), mask = ownFigure(own);
  assert.ok(same(mask, own.truth) > 0.99, 'its own transparency is taken as it is');
  assert.ok(ownFigure(own, { drop: [[150, 240, 20]] })[240 * own.w + 150] === 0, 'what was wiped out is gone');
  const seen = robot(false), prior = Float32Array.from(seen.truth);
  assert.ok(same(findFigure(seen, { prior }), seen.truth) > 0.95, 'parts next to the body belong to it');
  const cut = lift(own, mask), { joints } = findJoints(cut);
  for (const [n, X] of [['eyeL', 130], ['eyeR', 190]]) assert.ok(joints[n] && Math.hypot(joints[n][0] * cut.s + cut.x - X, joints[n][1] * cut.s + cut.y - 105) < 8, n);
});

test('a photo pet plays the absurd moves inside its window, turns forward only, and needs few pictures for them', () => {
  const cut = cutBear(), m = prepare({ v: 1, style: 'photo', ...findJoints(cut) }, cut); let many = 0;
  for (const n of ODDS) {
    const f = smoothMove(n).frames; many += new Set(f.map((x) => x[2])).size;
    assert.ok(!isOdd(f.at(-1)[0]), n);
    for (let i = 0; i < f.length; i += 3) { const { w, h, px } = drawRig(m, { hat: 'party' }, 9, f[i][0], 1); for (let x = 0; x < w; x++) assert.ok(px[x * 4 + 3] < 60, `${n} ${i} touches the top`); for (let y = 0; y < h; y++) assert.ok(px[y * w * 4 + 3] < 60 && px[(y * w + w - 1) * 4 + 3] < 60, `${n} ${i} touches the side`); }
  }
  const turns = smoothMove('upside').frames.map(([p]) => p.rot ?? 0), from = turns.findIndex((r) => r > 13);
  for (let i = from + 1; i < turns.length && turns[i]; i++) assert.ok(turns[i] >= turns[i - 1], 'never wound back');
  assert.ok(many < 260, `${many} pictures`);
});

test('eating makes a photo pet wider and never taller; no move leaves its window; both styles have a clean border', () => {
  const cut = cutBear(), found = findJoints(cut);
  for (const style of ['photo', 'pixel']) {
    const m = prepare({ v: 1, style, ...found }, cut);
    const edge = ({ w, h, px }) => { let lo = w, hi = -1, up = h, down = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 200) { lo = Math.min(lo, x); hi = Math.max(hi, x); up = Math.min(up, y); down = Math.max(down, y); } return { lo, hi, up, down, w, h }; };
    let last = 0, first = null;
    for (const step of [0, 3, 6, 9]) { const e = edge(drawRig(m, { hat: 'none' }, step, {}, 2)); first ??= e; assert.ok(e.hi - e.lo > last, `${style} ${step}`); assert.ok(Math.abs((e.down - e.up) - (first.down - first.up)) <= 2, `${style} ${step} height`); last = e.hi - e.lo; }
    for (const n of MOVES) { const f = smoothMove(n).frames; for (const i of [0, f.length >> 1, f.length - 1]) { const e = edge(drawRig(m, { hat: 'none' }, 9, { ...f[i][0], fx: [] }, 2)); assert.ok(e.lo > 0 && e.hi < e.w - 1 && e.down < e.h - 1, `${style} ${n}`); } }
    assert.ok(topOfRig(m, { hat: 'santa' }) < topOfRig(m, { hat: 'none' }));
  }
  const thin = prepare({ v: 1, style: 'photo', fat: false, ...found }, cut), a = Buffer.from(drawRig(thin, { hat: 'none' }, 0, {}, 2).px), c = Buffer.from(drawRig(thin, { hat: 'none' }, 9, {}, 2).px);
  assert.ok(a.equals(c), 'fattening can be switched off');
});

test('a saved pet comes back the same; nonsense and tricks with names are refused', (t) => {
  const dir = path.join(box(t), 'mine'), cut = cutBear(), picture = png(cut.w, cut.h, cut.px), rig = { name: '  团  子 ', style: 'photo', ...findJoints(cut), extra: 'x' };
  const id = M.saveMine(dir, { rig, picture }), back = M.loadMine(dir, id);
  assert.equal(back.rig.name, '团 子');
  assert.equal(back.rig.extra, undefined);
  assert.equal(M.saveMine(dir, { id, rig: { ...rig, name: '二号' }, picture }), id);
  assert.deepEqual(M.listMine(dir).map((m) => m.name), ['二号']);
  for (const bad of ['..', 'a/b', '..\\..\\x', '', null, 'ABC']) { assert.equal(M.idOk(bad), false); assert.throws(() => M.loadMine(dir, bad)); }
  for (const bad of [null, {}, { joints: {} }, { ...rig, headR: NaN }, { ...rig, joints: { ...rig.joints, body: ['1', 2] } }]) assert.throws(() => M.saveMine(dir, { rig: bad, picture }));
  assert.throws(() => M.saveMine(dir, { rig, picture: Buffer.from('<svg onload=x>') }));
  for (let i = 0; i < 11; i++) M.saveMine(dir, { rig, picture });
  assert.throws(() => M.saveMine(dir, { rig, picture }), /最多/);
  M.removeMine(dir, '..');
  assert.equal(M.listMine(dir).length, 12);
  M.removeMine(dir, id);
  assert.equal(M.listMine(dir).length, 11);
});

test('pictures drawn ahead of time are the same as those drawn live, and every move has one', (t) => {
  const dir = box(t), cut = cutBear(), m = prepare({ v: 1, style: 'photo', ...findJoints(cut) }, cut), tl = M.timeline();
  assert.deepEqual(Object.keys(tl.anims), MOVES);
  for (const n of MOVES) assert.ok(tl.anims[n].frames.every(([i, ms]) => tl.poses[n][i] && ms >= 30), n);
  assert.equal(bake(m, { dir, step: 2, hat: 'none', per: 2 }, 'pat'), true);
  assert.equal(bake(m, { dir, step: 2, hat: 'none', per: 2 }, 'pat'), false, 'not twice');
  const p = unpng(fs.readFileSync(path.join(dir, 'pat.png'))), rows = fs.readFileSync(path.join(dir, 'pat.txt'), 'utf8').split('\n').map((l) => l.split(' ').map(Number));
  assert.equal(rows.length, tl.poses.pat.length);
  const [sx, sy, w, h, ox, oy] = rows[3], live = drawRig(m, { hat: 'none' }, 2, tl.poses.pat[3], 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let e = 0; e < 4; e++) assert.equal(p.px[((sy + y) * p.w + sx + x) * 4 + e], live.px[((oy + y) * live.w + ox + x) * 4 + e]);
  assert.deepEqual(pack([{ w: 3, h: 3, px: new Uint8ClampedArray(36) }]).rows, [[0, 0, 1, 1, 0, 0]], 'an empty frame does no harm');
});

/** A plain picture painted by paint(x, y) -> [r, g, b] or [r, g, b, a]. */
const picture = (w, h, paint) => { const px = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = paint(x, y); px.set([c[0], c[1], c[2], c[3] ?? 255], (y * w + x) * 4); } return { w, h, px }; };
const disc = (x, y, cx, cy, rx, ry = rx) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

test('one click on the face puts eyes, head and mouth there, whatever the coat looks like', () => {
  // Seen from the side, with a coat full of dark spots that look more like eyes than the eye does.
  const coat = [[120, 130], [160, 130], [140, 165], [200, 140], [235, 150], [180, 175]];
  const cut = picture(420, 260, (x, y) => {
    if (!disc(x, y, 170, 150, 130, 70) && !disc(x, y, 330, 110, 56, 52) && !(y > 180 && y < 252 && (Math.abs(x - 100) < 14 || Math.abs(x - 240) < 14))) return [0, 0, 0, 0];
    if (coat.some(([a, b]) => disc(x, y, a, b, 8))) return [20, 16, 16];
    return disc(x, y, 345, 100, 6) ? [40, 30, 30] : [214, 170, 120];
  });
  const f = findJoints(cut, { face: [335, 108] }), eye = f.joints.eyeL ?? f.joints.eyeR, near = (p, x, y, d) => assert.ok(Math.hypot(p[0] - x, p[1] - y) < d, `${p} is not at ${x},${y}`);
  near(eye, 345, 100, 8); near(f.joints.head, 335, 108, 14); near(f.joints.mouth, 340, 132, 30);
  assert.ok(!('face' in f.joints) && f.sure >= 0.7 && f.kind === 'side');
  assert.ok(f.joints.body[0] < 230, 'the body stays where it is');
  // Beside the figure, on its edge or far outside: still an answer, never an error.
  for (const p of [[0, 0], [419, 259], [-50, 900], [386, 110]]) assert.ok(findJoints(cut, { face: p }).joints.head.every(Number.isFinite));
});

test('a small figure is taken from the big photo, a big one is left alone', () => {
  const full = picture(1600, 1200, (x, y) => (disc(x, y, 1200, 300, 90) ? [200, 60, 40] : [90, 140, 90])), img = resize(full, 640), near = closer(full, img, [440, 80, 80, 80]);
  assert.ok(near && Math.max(near.w, near.h) <= 640 && !('s' in near));
  let red = 0; for (let i = 0; i < near.w * near.h; i++) if (near.px[i * 4] > 150) red++;
  assert.ok(red > Math.PI * 90 * 90 * 0.97, 'every pixel of it that the photo has');
  assert.equal(closer(full, img, [20, 20, 560, 420]), null, 'fills the photo');
  assert.equal(closer(img, img, [440, 80, 80, 80]), null, 'no more pixels to get');
  const corner = closer(full, img, [600, 440, 40, 40]); assert.ok(corner.w > 60 && corner.h > 60, 'at the edge of the photo');
});

test('crumbs the model saw elsewhere do not widen the place to look at', () => {
  const at = (...discs) => around(Float32Array.from({ length: 400 * 300 }, (_, i) => (discs.some((d) => disc(i % 400, Math.floor(i / 400), ...d)) ? 1 : 0)), { w: 400, h: 300 });
  const one = at([120, 90, 40]);
  assert.ok(one[0] > 40 && one[0] + one[2] < 200);
  assert.deepEqual(at([120, 90, 40], [380, 280, 8]), one);
  const two = at([120, 90, 40], [250, 200, 30]); assert.ok(two[0] + two[2] > 280, 'a figure in two big pieces stays whole');
  assert.equal(at(), null);
});

test('what the model saw far away wins against a bright bush in front', () => {
  const img = picture(400, 300, (x, y) => { const n = ((x * 7 + y * 13) % 9) - 4; return disc(x, y, 130, 60, 26, 16) ? [168 + n, 128 + n, 84 + n] : disc(x, y, 230, 262, 80, 40) ? [40 + n * 3, 150 + n * 5, 30 + n] : [176 + n, 160 + n, 140 + n]; });
  const prior = Float32Array.from({ length: img.w * img.h }, (_, i) => (disc(i % img.w, Math.floor(i / img.w), 130, 60, 27, 17) ? 1 : 0)), mask = findFigure(img, { prior }), at = (x, y) => mask[y * img.w + x];
  assert.ok(at(130, 60) > 0.9 && at(230, 262) < 0.1);
  assert.ok(findFigure(img, { prior, keep: [[230, 262, 12]] })[262 * img.w + 230] > 0.9, 'the user still has the last word');
});

test('the worker beside the page: asks for a closer picture once, cuts it, answers only the newest', async (t) => {
  const said = [], wait = async (n) => { for (let i = 0; i < 600 && !said.some((m) => m.n === n); i++) await new Promise((ok) => { setTimeout(ok, 25); }); return said.find((m) => m.n === n); };
  const real = { fetch: globalThis.fetch, warn: console.warn };
  globalThis.self = { postMessage: (m) => said.push(m) }; console.warn = () => {};
  globalThis.fetch = async (u) => new Response(fs.readFileSync(new URL(u, new URL('.', import.meta.url))));
  t.after(() => { globalThis.fetch = real.fetch; console.warn = real.warn; delete globalThis.self; });
  const small = bear(true), big = picture(1200, 900, (x, y) => { const X = Math.round((x - 700) * 1.4), Y = Math.round((y - 300) * 1.4), i = (Y * small.w + X) * 4; return X >= 0 && Y >= 0 && X < small.w && Y < small.h && small.px[i + 3] ? [small.px[i], small.px[i + 1], small.px[i + 2]] : y < 500 ? [150, 190, 220] : [120, 165, 110]; });
  const img = resize(big, 640), send = (o) => globalThis.self.onmessage({ data: { own: false, way: 0, strokes: { keep: [], drop: [] }, zoom: false, ...o } });
  await import('./cutter.mjs');
  send({ n: 1, id: 1, img, zoom: true });
  const first = await wait(1); assert.equal(first.error, undefined); assert.ok(first.box && !first.mask, 'a small figure: come closer first');
  const near = closer(big, img, first.box); assert.ok(near.w < 640 || near.w / near.h < 2);
  send({ n: 2, id: 2, img: near });
  const second = await wait(2); assert.equal(second.error, undefined); assert.equal(second.ways, 3); assert.equal(second.mask.length, near.w * near.h);
  let got = 0; for (const v of second.mask) got += v > 0.5; let want = 0; for (const v of small.truth) want += v; want /= 1.4 ** 2; assert.ok(Math.abs(got / want - 1) < 0.15, `${got} pixels instead of ${Math.round(want)}`);
  for (const way of [1, 2]) { send({ n: 2 + way, id: 2, img: near, way }); assert.ok((await wait(2 + way)).mask, 'every way gives an answer'); }
  // Of two photos given quickly only the newer one gets an answer.
  send({ n: 5, id: 3, img }); send({ n: 6, id: 4, img: near, own: true }); assert.ok((await wait(6)).mask); assert.ok(!said.some((m) => m.n === 5));
});

test('the page answers only this computer, only with the key, and only what is on the list', async (t) => {
  const calls = [], home = new Home({ echo: (b) => { calls.push(b); return b; }, fail: () => { throw new Error('坏了'); } });
  t.after(() => home.close());
  const url = new URL(await home.open('clean')), key = new URLSearchParams(url.hash.slice(1)).get('k'), port = Number(url.port);
  const ask = (method, p, headers = {}, body) => new Promise((ok, no) => { const q = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (r) => { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => ok({ code: r.statusCode, body: s, head: r.headers })); }); q.on('error', no); q.end(body); });
  assert.equal(url.hostname, '127.0.0.1');
  const page = await ask('GET', '/');
  assert.equal(page.code, 200);
  assert.ok(page.head['content-security-policy'].includes("connect-src 'self'"));
  assert.ok(!page.body.includes(key));
  assert.ok(!/'unsafe-eval'|https?:/.test(page.head['content-security-policy']), 'no foreign code, no other address');
  assert.equal((await ask('GET', '/model/ort-wasm-simd-threaded.wasm')).head['content-type'], 'application/wasm');
  assert.equal((await ask('GET', '/model/LICENSES.txt')).code, 404, 'only what is on the list');
  for (const f of ['/home.js', '/home.css', '/rig.mjs', '/cut.mjs', '/find.mjs', '/art.mjs', '/cutter.mjs', '/segment.mjs', '/model/ort.wasm.min.mjs', '/model/u2netp.onnx']) assert.equal((await ask('GET', f)).code, 200, f);
  for (const f of ['/serve.mjs', '/../lib.mjs', '/%2e%2e/lib.mjs', '/constructor', '/api/echo']) assert.equal((await ask('GET', f)).code, 404, f);
  assert.equal((await ask('POST', '/api/echo', {}, '{}')).code, 403, 'no key');
  assert.equal((await ask('POST', '/api/echo', { 'x-jaja': 'x'.repeat(key.length) }, '{}')).code, 403, 'wrong key');
  assert.equal((await ask('POST', '/api/echo', { 'x-jaja': key, origin: 'http://evil.example' }, '{}')).code, 403, 'another site');
  assert.equal((await ask('GET', '/', { host: `evil.example:${port}` })).code, 403, 'another name for this address');
  assert.equal((await ask('POST', '/api/constructor', { 'x-jaja': key }, '{}')).code, 404);
  assert.equal(calls.length, 0);
  assert.deepEqual(JSON.parse((await ask('POST', '/api/echo', { 'x-jaja': key, origin: url.origin }, '{"a":1}')).body), { ok: { a: 1 } });
  assert.deepEqual(JSON.parse((await ask('POST', '/api/fail', { 'x-jaja': key }, '{}')).body), { error: '坏了' });
  assert.equal((await ask('POST', '/api/echo', { 'x-jaja': key }, 'not json')).code, 400);
});

test('the page is gone when nobody has looked at it for a while', async () => {
  const home = new Home({}, 120);
  await home.open();
  await new Promise((ok) => { setTimeout(ok, 400); });
  assert.equal(home.server, null);
});

test('cleaning from the list takes what was ticked and is still allowed, nothing else', (t) => {
  const env = J.sandboxEnv(box(t)), old = new Date(Date.now() - 20 * J.DAY), at = (n) => path.join(env.temp, n);
  fs.mkdirSync(env.temp, { recursive: true });
  for (const n of ['a.txt', 'b.txt', 'c.txt']) { fs.writeFileSync(at(n), 'x'); fs.utimesSync(at(n), old, old); }
  fs.writeFileSync(path.join(env.home, 'mine.txt'), 'x');
  assert.deepEqual(CHORES.scan(env, { running: [] }).flatMap((g) => g.items.map((i) => path.basename(i.path))), ['a.txt', 'b.txt', 'c.txt']);
  fs.writeFileSync(at('b.txt'), 'used again');
  const r = CHORES.take(env, { paths: [at('a.txt'), at('b.txt'), path.join(env.home, 'mine.txt')], running: [] });
  assert.deepEqual(r.eaten.map((i) => path.basename(i.original)), ['a.txt']);
  assert.deepEqual(r.skipped.map(([p, why]) => [path.basename(p), !!why]).sort(), [['b.txt', true], ['mine.txt', true]], 'what stayed is named, with the reason');
  assert.ok(fs.existsSync(at('b.txt')) && fs.existsSync(at('c.txt')) && fs.existsSync(path.join(env.home, 'mine.txt')));
});
