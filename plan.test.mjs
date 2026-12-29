// "I need so much more room": what is chosen, and what really happens.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as J from './lib.mjs';
import * as Q from './squeeze.mjs';
import * as S from './space.mjs';
import * as M from './move.mjs';
import * as D from './drop.mjs';
import * as P from './plan.mjs';

const MB = 1024 ** 2, GB = 1024 ** 3, OLD = new Date(Date.now() - 20 * J.DAY), WORDS = 'JaJa sits on this line until it is flat. '.repeat(1000);
function box(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const env = J.sandboxEnv(root);
  for (const d of [env.temp, env.claude, env.codex, env.drives[1].root]) fs.mkdirSync(d, { recursive: true });
  return env;
}
const file = (p, body = WORDS, at = OLD) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); if (at) fs.utimesSync(p, at, at); return p; };
const thing = (id, kind, ways, extra = {}) => ({ id, path: id, label: id, kind, ways: Object.fromEntries(Object.entries(ways).map(([k, v]) => [k, { frees: v * GB }])), ...extra });
const picked = (l, want) => { const { got, all } = P.choose(l, want * GB); return [Object.fromEntries(got), Math.round((all / GB) * 10) / 10]; };

test('a number in the user\'s own words', () => {
  const of = (s) => { const w = P.wish(s); return w && [w.drive, Math.round((w.bytes / GB) * 100) / 100]; };
  for (const [s, r] of [['20', [null, 20]], ['C 盘要多 20 GB', ['C:', 20]], ['20g', [null, 20]], ['drive D 500 MB', ['D:', 0.49]], ['五十个 G', [null, 50]], ['d盘 二十', ['D:', 20]], ['一百二十G', [null, 120]], ['1.5t', [null, 1536]], ['c: 5gb', ['C:', 5]], ['K盘多10个G', ['K:', 10]], ['give me 30 gb on drive c', ['C:', 30]], ['2,5 GB', [null, 2.5]]]) assert.deepEqual(of(s), r, s);
  for (const s of ['', 'abc', '我要一点地方', '0', null, undefined, '-']) assert.equal(of(s), null, String(s));
});

test('what loses nothing comes first, then as few folders as possible, and each folder counts once', () => {
  const l = [thing('big', 'build', { squeeze: 10, drop: 14 }), thing('mid', 'python', { squeeze: 3 }), thing('small', 'deps', { squeeze: 1, drop: 1.5 }), thing('cache', 'caches', { squeeze: 1, move: 4 }), thing('app', 'apps', { squeeze: 2 })];
  assert.deepEqual(picked(l, 2), [{ mid: 'squeeze' }, 3], 'one folder, and not a bigger one than needed');
  assert.deepEqual(picked(l, 9), [{ big: 'squeeze' }, 10]);
  assert.deepEqual(picked(l, 12), [{ big: 'squeeze', mid: 'squeeze' }, 13]);
  assert.deepEqual(picked(l, 16), [{ big: 'squeeze', mid: 'squeeze', small: 'squeeze', cache: 'squeeze', app: 'squeeze' }, 17], 'programs last');
  // 17 by squeezing; moving the cache instead of squeezing it: 3 more. Then the small ones are not needed any more.
  assert.deepEqual(picked(l, 18), [{ big: 'squeeze', mid: 'squeeze', cache: 'move', app: 'squeeze' }, 20]);
  // Deleting only the difference: 14 instead of 10, never 24.
  assert.deepEqual(picked(l, 21), [{ big: 'drop', mid: 'squeeze', cache: 'move', app: 'squeeze' }, 24]);
  // Not even everything is enough: then nothing is chosen that would be gone for good.
  assert.deepEqual(picked(l, 40), [{ big: 'squeeze', mid: 'squeeze', small: 'squeeze', cache: 'move', app: 'squeeze' }, 24.5]);
});

test('what did not last is not chosen, and it never plans too tightly', () => {
  const l = [thing('tired', 'build', { squeeze: 10 }, { tired: 9 * GB }), thing('a', 'python', { squeeze: 5 }), thing('b', 'python', { squeeze: 1 })];
  assert.deepEqual(picked(l, 5), [{ a: 'squeeze', b: 'squeeze' }, 6], 'five by estimate is not five for sure');
  assert.deepEqual(picked(l, 8), [{ a: 'squeeze', b: 'squeeze' }, 6]);
});

/** A home with something of everything: { env, map, places, h }. */
async function home(t) {
  const env = box(t), h = (...p) => path.join(env.home, ...p), body = WORDS.repeat(26);   // about 1 MB
  file(h('app', 'Cargo.toml')); file(h('app', 'target', 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55'); for (let i = 0; i < 60; i++) file(h('app', 'target', 'debug', `${i}.rlib`), body + i);
  file(h('web', 'package.json'), '{}'); file(h('web', 'package-lock.json'), '{}'); for (let i = 0; i < 30; i++) file(h('web', 'node_modules', 'x', `${i}.js`), body + i);
  for (let i = 0; i < 40; i++) file(h('.cache', 'torch', `${i}.txt`), body + i);
  const look = async () => ({ map: D.judge(env, S.space(env, [env.home], { least: MB, vars: {}, win: MB, caches: M.stores(env) }), []), places: await M.overview(env, { least: MB, running: [], drives: M.drives(env) }) });
  return { env, h, look, ...(await look()) };
}
const steps = (p, only = null) => p.picks.filter((x) => !only || only.includes(x.how)).map((x) => { const t = p.things.find((y) => y.id === x.id); return { id: x.id, how: x.how, path: t.path, label: t.label, kind: t.kind, ...t.ways[x.how] }; });
const lean = (map) => ({ kinds: map.kinds.map((k) => ({ id: k.id, items: k.items.map((i) => ({ path: i.path })) })) });

test('a whole plan: what it promises is what there is afterwards, and what was squeezed does not count twice', async (t) => {
  const { env, h, map, places, look } = await home(t), p = P.plan(env, 'C:', 60 * MB, { map, places });
  const target = p.things.find((x) => x.path === h('app', 'target')), torch = p.things.find((x) => x.label.includes('PyTorch'));
  assert.deepEqual([Object.keys(target.ways).sort(), Object.keys(torch.ways).sort(), p.short], [['drop', 'squeeze'], ['move', 'squeeze'], 0]);
  assert.ok(p.picks.every((x) => x.how === 'squeeze'), JSON.stringify(p.picks));
  const r = await P.carry(env, { drive: 'C:', want: null, steps: steps(p), map: lean(map) }, { running: [] });
  assert.deepEqual([r.skipped, r.left, r.stopped, r.done.length], [[], [], false, p.picks.length]);
  assert.ok(Math.abs(r.won - p.sum) < p.sum * 0.1, `${r.won} ${p.sum}`);
  assert.equal(fs.readFileSync(h('app', 'target', 'debug', '7.rlib'), 'utf8'), WORDS.repeat(26) + 7);
  // Everything is squeezed now. What deleting would make is only what is left of it.
  const next = await look(), q = P.plan(env, 'C:', 60 * MB, next), now = q.things.find((x) => x.path === h('app', 'target'));
  assert.equal(now, undefined, 'nothing worth it is left there, not even by deleting');
});

test('moving makes room only when the old copy is gone, and the report says so; deleting really deletes; refused is told', async (t) => {
  const { env, h, map, places } = await home(t), p = P.plan(env, 'C:', 60 * MB, { map, places }), of = (label) => p.things.find((x) => x.path === label);
  const torch = p.things.find((x) => x.label.includes('PyTorch')), web = of(h('web', 'node_modules'));
  assert.ok(torch.ways.move.frees > 39 * MB && torch.ways.move.to === 'Z:');
  const s = [{ how: 'drop', path: web.path, label: web.label, kind: 'deps', ...web.ways.drop }, { how: 'move', path: torch.path, label: torch.label, kind: 'caches', ...torch.ways.move }, { how: 'drop', path: h('app'), label: 'app', kind: 'build', frees: 1 }];
  const r = await P.carry(env, { drive: 'C:', want: null, steps: s, map: lean(map) }, {});
  if (web.ways.drop && !r.skipped.some(([, w]) => /npm/.test(w))) assert.ok(!fs.existsSync(web.path));
  assert.ok(fs.lstatSync(h('.cache', 'torch')).isSymbolicLink());
  assert.deepEqual([r.waits, r.done.find((x) => x.how === 'move').got], [torch.ways.move.frees, 0]);
  assert.ok(r.skipped.some(([l]) => l === 'app') && fs.existsSync(h('app', 'target')), 'what the map did not name stays');
  const again = P.plan(env, 'C:', 60 * MB, { map, places: await M.overview(env, { least: MB, running: [], drives: M.drives(env) }) }), old = again.things.find((x) => x.kind === 'old');
  assert.ok(old.ways.finish.frees > 39 * MB);
  const f = await P.carry(env, { drive: 'C:', want: null, steps: [{ how: 'finish', label: old.label, ...old.ways.finish }], map: lean(map) }, {});
  assert.deepEqual([f.skipped, f.done.length, fs.existsSync(h('.cache', 'torch.jaja-old')), fs.readdirSync(h('.cache', 'torch')).length], [[], 1, false, 40]);
});

test('typed on the command line: first only the plan, with --yes the work, and everything back at once', async (t) => {
  const { env, h } = await home(t), root = env.only, run = (...a) => { const r = spawnSync(process.execPath, ['jaja.mjs', ...a], { cwd: import.meta.dirname, env: { ...process.env, JAJA_SANDBOX: root, JAJA_LANG: 'zh' }, encoding: 'utf8', input: '', timeout: 60_000, windowsHide: true }); return r.stdout + r.stderr; };
  assert.match(run('need'), /写个数/); assert.match(run('need', '20', 'Q'), /没有这个硬盘/);
  const plan = run('need', '0.04', 'C'); assert.match(plan, /压扁 .*target/); assert.match(plan, /一个文件都不删/); assert.match(plan, /--yes/); assert.deepEqual(Q.squeezed(env), []);
  assert.ok(!/[A-Z]:\\/.test(plan.replaceAll(root, '').replaceAll(fs.realpathSync.native(root), '')), 'nothing outside of the sandbox is named');
  const done = run('need', '0.04', 'C', '--yes'); assert.match(done, /我腾出的是 \d/); assert.deepEqual(Q.squeezed(env).map((e) => e.path), [h('app', 'target')]);
  assert.match(run('need', '900', 'C'), /一共才|凑不够/);
  run('squeeze', '--all', '--back'); assert.deepEqual(Q.squeezed(env), []); assert.equal(fs.readFileSync(h('app', 'target', 'debug', '7.rlib'), 'utf8'), WORDS.repeat(26) + 7);
});

test('it stops when there is enough, and when it is told to', async (t) => {
  const { env, map, places } = await home(t), p = P.plan(env, 'C:', 60 * MB, { map, places }), all = steps(p);
  assert.ok(all.length >= 2);
  const r = await P.carry(env, { drive: 'C:', want: -1e15, steps: all, map: lean(map) }, {});   // whatever others do on this drive meanwhile: enough from the start
  assert.deepEqual([r.done.length, r.left.length, Q.squeezed(env)], [0, all.length, []]);
  const s = await P.carry(env, { drive: 'C:', want: null, steps: all, map: lean(map) }, { stopped: () => true });
  assert.deepEqual([s.stopped, s.done.length, Q.squeezed(env)], [true, 0, []]);
  assert.throws(() => P.plan(env, 'C:', 1e18, { map, places }), /一共才/); assert.throws(() => P.plan(env, 'Q:', GB, { map, places }), /没有这个硬盘/); assert.throws(() => P.plan(env, 'C:', NaN, { map, places }), /写个数/);
});
