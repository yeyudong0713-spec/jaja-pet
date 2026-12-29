// The user's own pets: one folder each with the cut-out (cut.png) and its joints (rig.json). Everything stays on this computer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { png, unpng } from './png.mjs';
import { prepare, topOfRig, smoothMove, MOVES } from './rig.mjs';
import { HATS } from './art.mjs';
import { tr } from '../lang.mjs';

const MOST = 12, SIDE = 460;
const NEED = ['crown', 'head', 'neck', 'body', 'foot'], MAY = ['mouth', 'eyeL', 'eyeR', 'earL', 'earLRoot', 'earR', 'earRRoot', 'tail', 'tailRoot', 'pawL', 'pawR'];
export const idOk = (id) => typeof id === 'string' && /^[a-z0-9]{6,12}$/.test(id);

/** Only what a rig may hold, as numbers inside the picture. Throws on nonsense. */
export function checkRig(rig, w, h) {
  const num = (v, lo, hi) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(tr`骨骼数据不对`); return Math.round(Math.min(hi, Math.max(lo, v)) * 10) / 10; };
  if (!rig || typeof rig !== 'object' || !rig.joints) throw new Error(tr`骨骼数据不对`);
  const joints = {};
  for (const n of [...NEED, ...MAY]) {
    const p = rig.joints[n];
    if (p === undefined || p === null) { if (NEED.includes(n)) throw new Error(tr`骨骼数据不全`); continue; }
    if (!Array.isArray(p)) throw new Error(tr`骨骼数据不对`);
    joints[n] = [num(p[0], -w, w * 2), num(p[1], -h, h * 2)];
  }
  // An ear or a tail needs both its ends.
  for (const n of ['earL', 'earR', 'tail']) if (!joints[n] || !joints[`${n}Root`]) { delete joints[n]; delete joints[`${n}Root`]; }
  return {
    v: 1, name: String(rig.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 20) || tr`我的宠物`, kind: ['front', 'side', 'face'].includes(rig.kind) ? rig.kind : 'front', style: rig.style === 'pixel' ? 'pixel' : 'photo',
    fat: rig.fat !== false, w, h, eye: num(rig.eye ?? 0, 0, w), headR: num(rig.headR, 4, Math.max(w, h)), joints,
  };
}

export function listMine(dir) {
  let ids = [];
  try { ids = fs.readdirSync(dir).filter(idOk); } catch { /* none yet */ }
  return ids.flatMap((id) => {
    try { const r = JSON.parse(fs.readFileSync(path.join(dir, id, 'rig.json'), 'utf8')); return [{ id, name: r.name, style: r.style, kind: r.kind, made: r.made ?? 0 }]; } catch { return []; }
  }).sort((a, b) => a.made - b.made);
}
export function loadMine(dir, id) {
  if (!idOk(id)) throw new Error(tr`没有这个宠物`);
  const d = path.join(dir, id), text = fs.readFileSync(path.join(d, 'rig.json')), file = fs.readFileSync(path.join(d, 'cut.png'));
  return { rig: JSON.parse(text), cut: unpng(file), file, rev: crypto.createHash('sha1').update(text).update(file).digest('hex').slice(0, 8) };
}
/** Save a new pet, or an old one again (id). `picture` = the cut-out as PNG bytes; it is read and written anew, so nothing else can hide in it. */
export function saveMine(dir, { id, rig, picture }) {
  const cut = unpng(picture, SIDE);
  if (cut.w < 16 || cut.h < 16) throw new Error(tr`图片太小了`);
  const clean = checkRig(rig, cut.w, cut.h);
  prepare(clean, cut);
  const all = listMine(dir), old = all.find((m) => m.id === id);
  if (!old && all.length >= MOST) throw new Error(tr`最多放 ${MOST} 个，先删掉一个吧`);
  const to = old ? id : crypto.randomBytes(5).toString('hex'), d = path.join(dir, to);
  fs.mkdirSync(d, { recursive: true });
  const write = (n, data) => { fs.writeFileSync(path.join(d, n + '.new'), data); fs.renameSync(path.join(d, n + '.new'), path.join(d, n)); };
  write('cut.png', png(cut.w, cut.h, cut.px, 9, true));
  write('rig.json', JSON.stringify({ ...clean, made: old?.made || Date.now() }));
  return to;
}
export function removeMine(dir, id) { if (idOk(id)) fs.rmSync(path.join(dir, id), { recursive: true, force: true }); }

let moves = null;
/** The timeline is the same for every photo pet: { anims: { name: { loop, at, frames: [[picture, ms]] } }, poses: { name: [pose, ...] } }. */
export function timeline() {
  if (moves) return moves;
  moves = { anims: {}, poses: {} };
  for (const n of MOVES) {
    const m = smoothMove(n), seen = new Map(), poses = [];
    const frames = m.frames.map(([pose, ms, key]) => {
      if (!seen.has(key)) { seen.set(key, poses.length); poses.push(pose); }
      return [seen.get(key), Math.round(ms)];
    });
    moves.anims[n] = { loop: !!m.loop, at: m.at ?? 0, frames };
    moves.poses[n] = poses;
  }
  return moves;
}

/** What the window has to know about a photo pet at a size, for every hat. */
export function measure({ rig, cut }, size) {
  const m = prepare(rig, cut), pixel = rig.style === 'pixel', per = pixel ? 1 : size, tops = {};
  for (const hat of ['none', 'own', ...Object.keys(HATS)]) tops[hat] = Math.round(topOfRig(m, { hat }) * per);
  return {
    per, px: pixel ? size : 1, w: Math.round(m.W * per), h: Math.round(m.H * per), ground: Math.round(m.ground * per), gap: 2 * per, tops, half: [Math.ceil(m.half), Math.ceil(m.reach)],
    faces: rig.kind === 'side' ? Math.sign(rig.joints.head[0] - rig.joints.body[0]) || 1 : 0,
  };
}
