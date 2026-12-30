// One cleaning chore in a process of its own, so the pet keeps answering while thousands of files are looked at.
import fs from 'node:fs';
import os from 'node:os';
import * as J from '../lib.mjs';
import * as S from '../space.mjs';
import * as M from '../move.mjs';
import * as D from '../drop.mjs';
import * as Q from '../squeeze.mjs';
import * as G from '../guard.mjs';
import * as P from '../plan.mjs';
import { tr } from '../lang.mjs';

/** What moved to another drive lies there as new files. */
const anew = async (env, r) => { const e = M.moved(env).find((x) => x.id === r.id); for (const p of [e?.from, r.from]) if (p) Q.forget(env, p); return r; };
/** Every other program goes first; what is started from here inherits it. */
const gently = (how = 'PRIORITY_LOW') => { try { os.setPriority(os.constants.priority[how]); } catch { /* then at normal speed */ } };
/** Dropped on the pet, so the user means it: only what is being written right now is left alone, not everything of the last week. */
const RIGHT_NOW = 10 / 1440;

export const CHORES = {
  auto: (env, { running = J.runningNow(), calm = false }) => {
    if (calm) gently('PRIORITY_BELOW_NORMAL');
    return J.auto(env, running);
  },
  scan: (env, { running = J.runningNow() }) => J.deepGroups(env, running).filter((g) => g.items.length).map((g) => ({
    id: g.rule.id, label: g.rule.label, tier: g.rule.tier, items: g.items.map(({ path, bytes, files, held, least, tick, note }) => ({ path, bytes, files, held, least, tick, note })),
  })),
  /** Who takes up the space: only looks. Says of everything why it may not be removed, if so. hurry = somebody is waiting for it; else every other program goes first. */
  space: async (env, { roots = S.roots(env), minutes = 5, hurry = false }) => {
    if (!hurry) gently();
    const map = await S.look(env, roots, { until: Date.now() + minutes * 60_000, caches: M.stores(env), ...(hurry ? {} : { threads: 2 }) });
    // Did what was squeezed before last? When something else is at work just now: the next look.
    try { Q.recount(env); } catch { /* next time */ }
    let running = null;
    try { running = J.runningNow(); } catch { /* then nothing may be removed this time */ }
    return running ? D.judge(env, map, running) : { ...map, kinds: map.kinds.map((k) => ({ ...k, items: k.items.map((i) => ({ ...i, keep: tr`读不到正在运行的程序` })) })) };
  },
  /** Make old files smaller where they lie. dropped = the user threw it on the pet; calm = nobody asked, so nobody may notice. */
  squeeze: (env, { picks, dropped = false, calm = false }, o) => { if (calm) gently(); return Q.squeeze(env, picks, { ...o, jobs: calm ? 2 : 4, ...(dropped ? { days: RIGHT_NOW } : {}) }); },
  loosen: (env, { path }, o) => Q.loosen(env, path, o),
  belly: (env, _, o) => { gently(); return Q.belly(env, { ...o, jobs: 2 }); },
  /** How much room squeezing would make in what was just dropped: { bytes, saves, no }. */
  guess: (env, { paths }) => {
    const out = { bytes: 0, saves: 0, no: null, paths: [] };
    for (const p of paths) {
      const no = Q.whyNot(env, p);
      if (no) { out.no ??= no; continue; }
      const g = Q.weigh(p, { days: RIGHT_NOW, born: env.born !== false }).guess();
      if (g.saves) { out.paths.push(p); out.saves += g.saves; out.bytes += g.bytes; }
    }
    return out;
  },
  /** For the guard: which drives there are, and who fills one of them up. */
  letters: () => G.letters(),
  culprit: (env, { drive }) => G.culprit(env, drive),
  /** Remove for good what the user picked out of the map and confirmed. */
  drop: (env, { picks, map }) => D.drop(env, picks, map),
  /** Every step of a plan the user said yes to, one after the other. */
  carry: (env, m, o) => P.carry(env, m, o),
  /** Moving caches to a bigger drive: what could go, and the moves themselves. */
  places: (env, { least }) => M.overview(env, { least }),
  move: async (env, { id, drive }, o) => anew(env, await M.move(env, id, drive, o)),
  back: async (env, { id, lost }, o) => anew(env, await M.back(env, id, { ...o, lost })),
  finish: (env, { id }, o) => M.finish(env, id, o),
  recover: (env) => { try { Q.settle(env); } catch { /* the next thing that is squeezed does it */ } return M.recover(env); },
  /** Take exactly what the user ticked, and only what is still allowed right now: everything is looked at once more. */
  take: (env, { paths, tiers = null, running = J.runningNow() }) => {
    const want = new Set(paths.map(J.norm));
    const now = (tiers ? J.scan(env, running, tiers) : J.deepGroups(env, running)).flatMap((g) => g.items).filter((i) => want.has(J.norm(i.path)));
    const r = J.eat(env, now.filter((i) => !i.held), tiers ? 'auto' : 'deep');
    // Allowed when the list was made and no longer now: it stays, and the user hears why.
    const known = new Set(now.map((i) => J.norm(i.path)));
    r.skipped.push(...now.filter((i) => i.held).map((i) => [i.path, i.held]), ...paths.filter((p) => !known.has(J.norm(p))).map((p) => [p, fs.existsSync(p) ? tr`刚刚又被用过` : tr`已经不在了`]));
    return r;
  },
};

if (process.send && process.argv[2] === 'chore') {
  // Whoever asked ends this process once the answer is there. One that ends by itself now and then hangs on its way out, or is gone before its answer is.
  let stop = false, done = false;
  const send = (m) => { if (process.connected) process.send(m, () => { /* nobody there any more: see below */ }); }, end = () => process.kill(process.pid, 'SIGKILL');
  // The pet was closed: a move that only copies so far is given up and cleaned away, one that is past that ends properly.
  process.on('disconnect', () => { stop = true; if (done) end(); });
  process.on('message', async (m) => {
    if (m.stop) { stop = true; return; }
    let out;
    try { out = { ok: await CHORES[m.chore](m.env, m, { tell: (p) => send({ tell: p }), stopped: () => stop }) }; } catch (e) { out = { error: e.message }; }
    done = true;
    if (process.connected) send(out); else end();
  });
}
