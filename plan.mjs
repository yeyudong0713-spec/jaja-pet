// "This drive needs 20 GB more": finds the way that loses the least and, among those, touches the fewest folders. It only counts, out of what the
// last look found; carry() does it after the user said yes, one step after the other, and stops as soon as there is enough.
import fs from 'node:fs';
import path from 'node:path';
import * as J from './lib.mjs';
import * as Q from './squeeze.mjs';
import * as M from './move.mjs';
import * as D from './drop.mjs';
import { tr } from './lang.mjs';

const MB = 1024 ** 2, GB = 1024 ** 3;
const LEAST = 20 * MB, ROOM = 5 * GB;
/** What squeezing wins is estimated from samples (a few percent off, either way): a little more is planned than was asked for. */
const SPARE = 1.05;
/** From "nothing is lost" to "gone for good". A later one is only used when everything before it is not enough. */
export const ORDER = ['squeeze', 'finish', 'move', 'digest', 'drop'];

const ONES = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** "C 盘要多 20 GB", "20", "drive D 500 MB", "五十个 G" -> { drive: 'C:' | null, bytes } or null. A number alone means GB. */
export function wish(text) {
  const s = String(text ?? '').replace(/一(点|些|下)/g, '').replace(/([一二两三四五六七八九]?)百([一二三四五六七八九]?)(十?)([一二三四五六七八九]?)/g, (_, a, b, c, d) => ` ${(ONES[a] ?? 1) * 100 + (c ? (ONES[b] ?? 1) * 10 : 0) + (ONES[d] ?? 0)} `)
    .replace(/([一二三四五六七八九]?)十([一二三四五六七八九]?)/g, (_, a, b) => ` ${(ONES[a] ?? 1) * 10 + (ONES[b] ?? 0)} `).replace(/[一二两三四五六七八九]/g, (c) => ` ${ONES[c]} `);
  const n = /(\d+(?:[.,]\d+)?)\s*个?\s*([tgm]?)/i.exec(s), d = /(?:^|[^a-z])([a-z])\s*(?:盘|:|：)|drive\s+([a-z])(?![a-z])|(?:^|[^a-z])([a-z])\s+drive/i.exec(s);
  if (!n) return null;
  const bytes = Math.round(Number(n[1].replace(',', '.')) * { t: 1024 * GB, g: GB, m: MB }[(n[2] || 'g').toLowerCase()]);
  return bytes >= MB ? { drive: d ? `${(d[1] ?? d[2] ?? d[3]).toUpperCase()}:` : null, bytes } : null;
}

export const letterOf = (env, p) => (env.drives ? env.drives.filter((d) => J.isWithin(p, d.root)).sort((a, b) => b.root.length - a.root.length)[0]?.letter : p.slice(0, 2).toUpperCase());
const rootOf = (env, letter) => env.drives?.find((d) => d.letter === letter)?.root ?? letter + '\\';

/**
 * Everything on one drive that could make room, each folder once, with the ways to do it: [{ id, path, label, kind, ways: { squeeze: { frees }, move: { frees, to },
 * drop: { frees } ... }, tired }]. The ways of one folder exclude each other. frees = what it takes now, with what was squeezed before already off.
 * map = the last look, places = what M.overview() said.
 */
export function things(env, drive, { map, places = null, now = Date.now() }) {
  const out = new Map(), here = (p) => letterOf(env, p) === drive, book = Q.squeezed(env);
  const thing = (p, label, kind) => { const id = J.norm(p); if (!out.has(id)) out.set(id, { id, path: p, label, kind, ways: {} }); return out.get(id); };
  // Written after the look, too: what was squeezed since then.
  const less = (p) => Math.max(book.filter((e) => J.isWithin(e.path, p)).reduce((n, e) => n + e.saved, 0), map.flat?.find((f) => f.path === p)?.saved ?? 0);
  for (const f of map.flat ?? []) {
    if (f.saves < LEAST || !here(f.path) || !fs.existsSync(f.path)) continue;
    const t = thing(f.path, f.label, f.kind), e = book.find((x) => J.norm(x.path) === t.id);
    t.ways.squeeze = { frees: f.saves, bytes: f.bytes };
    if (Q.tired(e, now)) t.tired = e.back;
  }
  for (const k of map.kinds) for (const i of k.items) {
    if (!['build', 'deps'].includes(k.id) || i.keep !== null || !here(i.path) || !fs.existsSync(i.path)) continue;
    const frees = i.bytes - less(i.path);
    if (frees >= LEAST) Object.assign(thing(i.path, i.label, k.id), { programs: i.programs?.length ?? 0 }).ways.drop = { frees, bytes: i.bytes };
  }
  const to = places?.drives.find((d) => d.letter === places.best);
  let fits = (to?.free ?? 0) - ROOM;
  for (const i of places?.items ?? []) {
    if (i.held || i.away || i.lost) continue;
    if (i.state === 'moved') { if (i.oldBytes && here(i.path)) out.set(`old ${i.id}`, { id: `old ${i.id}`, path: i.path, label: i.name, kind: 'old', ways: { finish: { frees: i.oldBytes, move: i.id } } }); continue; }
    const p = J.real(i.path), frees = i.bytes - (i.twins ?? 0) - less(p);
    if (places.here !== drive || !to || frees < LEAST || i.bytes > fits) continue;
    fits -= i.bytes;
    thing(p, i.name, 'caches').ways.move = { frees, bytes: i.bytes, to: places.best, move: i.id };
  }
  const known = Q.bellyLess(env), old = J.expired(env, now).filter((b) => !J.isFed(b) && here(b.dir) && b.m.items.some((i) => !i.restored)), full = old.reduce((n, b) => n + Math.max(0, J.batchBytes(b.m) - (known[b.m.batch] ?? 0)), 0);
  if (full >= MB) out.set('belly', { id: 'belly', path: null, label: null, kind: 'belly', ways: { digest: { frees: full, batches: old.map((b) => b.m.batch) } } });
  return [...out.values()];
}

/** The fewest of `list` ([{ gain }]) that reach `need`; the last one is the smallest that is enough. All of them when nothing is. */
function fewest(list, need) {
  const rest = [...list].sort((a, b) => b.gain - a.gain), out = [];
  while (rest.length && need > 0) {
    const last = rest.findLastIndex((x) => x.gain >= need), x = rest.splice(Math.max(0, last), 1)[0];
    out.push(x); need -= x.gain;
  }
  return out;
}
/**
 * Which way for which thing: { got: Map id -> way, all } with all = the room when everything is used. What did not last the other time is left for the
 * user to pick. When not even everything is enough, nothing is chosen that would be gone for good: it would be gone for nothing.
 */
export function choose(list, want) {
  const got = new Map(), of = (t) => (got.has(t.id) ? t.ways[got.get(t.id)].frees : 0), sum = () => list.reduce((n, t) => n + of(t), 0), need = want * SPARE;
  const rounds = [['squeeze', (t) => t.kind !== 'apps'], ['squeeze', (t) => t.kind === 'apps'], ['finish'], ['move'], ['digest'], ['drop', (t) => t.kind === 'build'], ['drop', (t) => t.kind !== 'build']];
  let kept = null;
  for (const [how, may = () => true] of rounds) {
    if (sum() >= need) break;
    if (how === 'digest') kept = new Map(got);
    for (const { t } of fewest(list.filter((t) => t.ways[how] && may(t) && !(how === 'squeeze' && t.tired)).map((t) => ({ t, gain: t.ways[how].frees - of(t) })).filter((x) => x.gain > 0), need - sum())) got.set(t.id, how);
  }
  const all = sum();
  if (all < want && kept) { got.clear(); for (const [k, v] of kept) got.set(k, v); }
  // Something bigger came later: then a few of the small ones are not needed any more.
  for (const t of list.filter((t) => got.get(t.id) === 'squeeze').sort((a, b) => of(a) - of(b))) if (sum() - of(t) >= need) got.delete(t.id);
  return { got, all };
}

/** { drive, want, free, total, at, things, picks: [{ id, how }], sum, all, short, yours }. short = what is missing even with everything; yours = the biggest blocks only the user can decide about. */
export function plan(env, drive, want, { map, places, now } = {}) {
  let disk = { free: 0, total: 0 };
  try { const d = fs.statfsSync(rootOf(env, drive)); disk = { free: d.bavail * d.bsize, total: d.blocks * d.bsize }; } catch { throw new Error(tr`没有这个硬盘。`); }
  if (!(want >= MB) || want > disk.total) throw new Error(want > disk.total ? tr`${drive[0]} 盘一共才 ${J.human(disk.total)}。` : tr`要多少？写个数，比如 20。`);
  const list = things(env, drive, { map, places, now }), { got, all } = choose(list, want), sum = list.reduce((n, t) => n + (got.has(t.id) ? t.ways[got.get(t.id)].frees : 0), 0);
  const used = new Set(list.filter((t) => t.ways.drop).map((t) => t.id));
  const yours = map.kinds.flatMap((k) => k.items.filter((i) => letterOf(env, i.path) === drive && !used.has(J.norm(i.path)) && i.bytes >= GB / 2).map((i) => ({ kind: k.id, path: i.path, label: i.label, bytes: i.bytes, keep: i.keep ?? null }))).sort((a, b) => b.bytes - a.bytes).slice(0, 6);
  list.sort((a, b) => (got.has(b.id) - got.has(a.id)) || (got.has(a.id) ? ORDER.indexOf(got.get(a.id)) - ORDER.indexOf(got.get(b.id)) : 0) || most(b) - most(a));
  return { drive, want, ...disk, at: map.at, things: list, picks: list.filter((t) => got.has(t.id)).map((t) => ({ id: t.id, how: got.get(t.id) })), sum, all, short: Math.max(0, want - all), yours };
}
const most = (t) => Math.max(...Object.values(t.ways).map((w) => w.frees));

/**
 * Do what the user said yes to. steps = [{ how, id, path, label, kind, frees, ... }], want = stop as soon as the drive has that much more (null = do them all).
 * Every step looks again whether it still may. Returns { before, after, done: [{ how, label, path, guess, got, files }], left: [..], skipped: [[label, why]], waits, small,
 * stopped, seconds }; waits = the room that comes only when the old copies of a move are deleted.
 */
export async function carry(env, { drive, want = null, steps, map }, o = {}) {
  const root = rootOf(env, drive), free = () => Q.freeOn(root), begun = Date.now(), tell = o.tell ?? (() => {}), stopped = o.stopped ?? (() => false);
  const out = { drive, want, before: free(), after: 0, done: [], left: [], skipped: [], waits: 0, small: 0, files: 0, stopped: false, seconds: 0 }, all = [...steps].sort((a, b) => ORDER.indexOf(a.how) - ORDER.indexOf(b.how));
  let won = 0;
  for (const [n, s] of all.entries()) {
    if (stopped()) { out.stopped = true; out.left.push(s); continue; }
    if (want !== null && free() - out.before >= want) { out.left.push(s); continue; }
    const say = (p) => tell({ ...p, room: won + Math.max(0, p.room ?? 0), part: n + 1, parts: all.length, does: s.how, name: s.label }), oo = { ...o, tell: say };
    say({ step: 'look', done: 0, of: 0 });
    try {
      let got = 0, files = 0;
      if (s.how === 'squeeze') {
        const r = await Q.squeeze(env, [{ path: s.path, kind: s.kind, label: s.label }], oo);
        got = r.saved; files = r.files; out.files += r.files; out.small += r.small;
        if (!r.files) { if (!r.stopped) out.skipped.push([s.label, r.skipped[0]?.[1] ?? tr`硬盘太满，这次没压`]); continue; }
      } else if (s.how === 'finish') got = (await M.finish(env, s.move, oo)).bytes;
      else if (s.how === 'move') { const e = M.moved(env).find((x) => x.id === s.move), r = await M.move(env, s.move, s.to, oo); Q.forget(env, e?.from ?? s.path); out.waits += s.frees; got = 0; files = r.bytes ? 1 : 0; }
      else if (s.how === 'digest') { say({ step: 'drop' }); got = J.digest(env, { only: s.batches }).length ? s.frees : 0; }
      else if (s.how === 'drop') { say({ step: 'drop' }); const r = await D.drop(env, [{ kind: s.kind, path: s.path }], map, oo); if (!r.done.length) { out.skipped.push([s.label, r.skipped[0][1]]); continue; } got = s.frees; Q.forget(env, s.path); }
      won += got; out.done.push({ how: s.how, path: s.path, label: s.label, kind: s.kind, guess: s.frees, got, files });
    } catch (e) { out.skipped.push([s.label, e.message]); }
  }
  out.stopped ||= stopped();
  // Windows needs a moment until what was deleted is counted as free.
  await new Promise((ok) => setTimeout(ok, 400));
  return { ...out, won, after: free(), seconds: Math.round((Date.now() - begun) / 1000) };
}
