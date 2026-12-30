// The page's side of moving and removing: the real head, the real chore, spoken to the way the page does it. In a sandbox.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as J from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OLD = new Date(Date.now() - 20 * J.DAY);
const file = (p, text = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); fs.utimesSync(p, OLD, OLD); return p; };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function open(t, alone = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-page-test-')), env = J.sandboxEnv(root), says = [];
  for (const d of [env.temp, env.claude, env.codex, path.join(root, 'big')]) fs.mkdirSync(d, { recursive: true });
  const p = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), ...(alone ? ['page'] : [])], { env: { ...process.env, JAJA_SANDBOX: root, JAJA_LANG: 'zh' }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  t.after(async () => { await new Promise((ok) => { if (p.exitCode !== null) return ok(); p.once('exit', ok); if (alone) p.kill(); else p.stdin.end(); }); await wait(300); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  let url = null, base = null;
  readline.createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.t === 'open') url = m.url; if (m.base) base = m.base; for (const i of m.items ?? []) if (i?.say) says.push(i.say); });
  const say = (m) => p.stdin.write(JSON.stringify(m) + '\n');
  if (!alone) { say({ t: 'hello' }); say({ t: 'home', tab: 'clean' }); }
  for (let i = 0; i < 100 && !url; i++) await wait(50);
  const { origin, hash } = new URL(url), key = new URLSearchParams(hash.slice(1)).get('k');
  const api = async (name, body = {}) => { const r = await (await fetch(`${origin}/api/${name}`, { method: 'POST', headers: { 'x-jaja': key }, body: JSON.stringify(body) })).json(); if (r.error) throw new Error(r.error); return r.ok; };
  const over = async () => { let q; for (const end = Date.now() + 60_000; Date.now() < end; await wait(100)) { q = await api('progress'); if (q.over) return q; } throw new Error('never over: ' + JSON.stringify(q)); };
  return { root, env, says, say, api, over, p, url: () => url, base: () => base, tab: new URLSearchParams(hash.slice(1)).get('tab') };
}

test('moving, told by the page: looked at, moved, confirmed, brought back; meanwhile it works and lets nobody else in', async (t) => {
  const { env, says, api, over, base, tab } = await open(t), from = path.join(env.home, '.cache', 'torch');
  for (let i = 0; i < 6; i++) file(path.join(from, 'hub', `model-${i}.bin`), Buffer.alloc(20_000_000, i));
  assert.equal(tab, 'clean');
  const seen = await api('places'), i = seen.items.find((x) => x.id === 'torch');
  assert.deepEqual([seen.here, seen.best, i.held, i.bytes, i.how.length], ['C:', 'Z:', null, 120_000_000, 1]);
  for (const bad of [{ id: '../x', drive: 'Z:' }, { id: 'torch' }, { id: 5, drive: 'Z:' }]) await assert.rejects(api('move', bad), /没有这一项/);
  const first = await api('move', { id: 'torch', drive: 'Z:' });
  assert.deepEqual([first.over, 'child' in first], [false, false]);
  await assert.rejects(api('move', { id: 'npm', drive: 'Z:' }), /正在做/); await assert.rejects(api('scan'), /正在忙/);
  assert.equal(base(), 'work');
  const done = await over();
  assert.equal(done.error, null);
  assert.ok(fs.lstatSync(from).isSymbolicLink());
  assert.ok(says.some((s) => /120|114\.4 MB 现在在/.test(s)), says.join('|'));
  assert.equal((await api('places')).items.find((x) => x.id === 'torch').oldBytes, 120_000_000);
  await api('finish', { id: 'torch' }); assert.equal((await over()).error, null);
  assert.ok(!fs.existsSync(from + '.jaja-old') && fs.existsSync(path.join(from, 'hub', 'model-3.bin')));
  await api('back', { id: 'torch' }); assert.equal((await over()).error, null);
  assert.deepEqual([fs.lstatSync(from).isSymbolicLink(), fs.readdirSync(path.join(from, 'hub')).length, (await api('state')).moved], [false, 6, 0]);
  // Stopped half way: as if nothing had been.
  await api('move', { id: 'torch', drive: 'Z:' }); await api('stop');
  const cut = await over();
  if (cut.error) { assert.match(cut.error, /停下来了/); assert.deepEqual([fs.lstatSync(from).isSymbolicLink(), fs.readdirSync(env.drives[1].root)], [false, []]); }
});

test('squeezing by itself: only when it may, only while the user is away, without a word; it stops when the user is back and goes on another time', async (t) => {
  const { env, says, say, api, over, base } = await open(t), dir = path.join(env.home, 'web', 'node_modules'), text = 'export default function again() { return "again"; }\n'.repeat(20_000), N = 320;
  file(path.join(env.home, 'web', 'package.json'), '{}');
  for (let i = 0; i < N; i++) file(path.join(dir, 'x', `${i}.js`), text + i);
  const small = () => fs.readdirSync(path.join(dir, 'x')).filter((n) => { const s = fs.lstatSync(path.join(dir, 'x', n)); return s.blocks * 512 < s.size * 0.95; }).length, looked = () => fs.existsSync(path.join(env.jaja, 'pet', 'space.json'));
  const until = async (test, what) => { for (let i = 0; i < 1500; i++) { if (await test()) return; await wait(20); } throw new Error(what); };
  // Switched off, it looks around but squeezes nothing.
  say({ t: 'tick', away: 300, pids: [] }); await until(looked, 'the look');
  // It asks two more things before it would begin. Chores wait in a line, so behind the second one of ours both are answered.
  await api('scan'); await api('scan'); await wait(300);
  assert.deepEqual([small(), await api('progress')], [0, null]);
  await api('set', { key: 'squash', value: true }); await wait(200);
  // On battery, or with the user there, it waits.
  say({ t: 'time', add: 4 * J.DAY }); say({ t: 'tick', away: 300, pids: [], battery: true }); say({ t: 'tick', away: 10, pids: [] }); await wait(1500);
  assert.deepEqual([small(), await api('progress')], [0, null]);
  const words = says.length;
  say({ t: 'tick', away: 300, pids: [] }); await until(async () => { const p = await api('progress'); return p?.calm && (p.over || small() > 0); }, 'it begins');
  assert.notEqual(base(), 'press', 'nobody asked, so it does not jump about');
  say({ t: 'tick', away: 1, pids: [] });
  const first = await over(), done = small();
  assert.equal(first.error, null); if (done < N) assert.equal(first.result.stopped, true); else t.diagnostic('it was done before it could be stopped');
  await wait(500); assert.equal(small(), done, 'nothing goes on afterwards');
  assert.ok(!says.slice(words).some((s) => /压扁|腾出/.test(s) && !/不在的时候/.test(s)), says.slice(words).join('|'));
  for (let i = 0; i < N; i += 7) assert.equal(fs.readFileSync(path.join(dir, 'x', `${i}.js`), 'utf8'), text + i);
  say({ t: 'time', add: 4 * J.DAY }); say({ t: 'tick', away: 300, pids: [] }); await until(() => small() === N, 'the rest, another time');
  assert.equal((await over()).error, null);
});

test('removing big blocks, told by the page: only what the map allowed, and the map forgets it', async (t) => {
  const { env, api, over } = await open(t), h = (...p) => path.join(env.home, ...p), big = (p) => { file(p); fs.truncateSync(p, 60 * 1024 ** 2); fs.utimesSync(p, OLD, OLD); };
  file(h('app', 'Cargo.toml')); file(h('app', 'target', 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55'); big(h('app', 'target', 'debug', 'a.o'));
  file(h('web', 'package.json'), '{}'); big(h('web', 'node_modules', 'x', 'i.js'));
  const map = await api('look'), of = (id) => map.kinds.find((k) => k.id === id).items[0];
  assert.deepEqual([of('build').keep === null || /Rust/.test(of('build').keep), /lock/.test(of('deps').keep)], [true, true]);
  await assert.rejects(api('drop', { picks: [{ kind: 'deps', path: h('web', 'node_modules') }] }), /过期/);
  await assert.rejects(api('drop', { picks: [{ kind: 'build', path: env.home }] }), /过期/); await assert.rejects(api('drop', { picks: [null] }), /过期/);
  if (of('build').keep) return t.diagnostic('cargo runs on this computer right now: the rest is not tried');
  await api('drop', { picks: [{ kind: 'build', path: h('app', 'target') }] });
  const r = await over();
  assert.deepEqual([r.error, r.result.done.length, fs.existsSync(h('app', 'target')), fs.existsSync(h('app', 'Cargo.toml'))], [null, 1, false, true]);
  assert.equal((await api('space')).kinds.find((k) => k.id === 'build').items.length, 0);
  assert.equal((await api('state')).log[0].what, 'drop');
});

test('squeezing, told by the page: only what the map named; it wins room, the map knows, and it goes back to normal', async (t) => {
  const { root, env, says, api, over, base } = await open(t), dir = path.join(env.home, 'web', 'node_modules'), text = 'export default function again() { return "again"; }\n'.repeat(30_000);
  file(path.join(env.home, 'web', 'package.json'), '{}');
  for (let i = 0; i < 40; i++) file(path.join(dir, 'x', `${i}.js`), text + i);
  await assert.rejects(api('squeeze', { paths: [dir] }), /过期/, 'nothing was looked at yet');
  const map = await api('look'), f = map.flat.find((x) => x.path === dir);
  assert.ok(f.saves > 40e6 && f.files === 40, JSON.stringify(f));
  for (const bad of [{ paths: [env.home] }, { paths: [] }, {}, { paths: [dir, 'C:\\Windows'] }]) await assert.rejects(api('squeeze', bad), /过期/);
  await assert.rejects(api('loosen', { path: dir }), /没有这一项/);
  await api('squeeze', { paths: [dir] }); assert.equal(base(), 'press');
  const r = await over();
  assert.deepEqual([r.error, r.result.files, r.result.saved > 40e6], [null, 40, true]);
  assert.ok(says.some((s) => /腾出 \d+\.\d MB。[^]*自己压，好吗/.test(s)), says.join('|'));
  assert.equal(fs.readFileSync(path.join(dir, 'x', '7.js'), 'utf8'), text + 7);
  const now = (await api('space')).flat.find((x) => x.path === dir), st = await api('state');
  assert.deepEqual([now.saves, now.saved, st.pressed.length, st.pressed[0].saved, st.room], [0, r.result.saved, 1, r.result.saved, r.result.saved]);
  await api('loosen', { path: dir }); assert.equal((await over()).error, null);
  assert.deepEqual([(await api('state')).pressed.length, fs.lstatSync(path.join(dir, 'x', '7.js')).blocks * 512 >= text.length], [0, true]);
  assert.ok(fs.existsSync(root));
});

/** Two folders worth squeezing: one can be built again. */
function twoFolders(env, N = 40) {
  const h = (...p) => path.join(env.home, ...p), text = 'export default function again() { return "again"; }\n'.repeat(30_000);
  file(h('web', 'package.json'), '{}'); for (let i = 0; i < N; i++) file(h('web', 'node_modules', 'x', `${i}.js`), text + i);
  file(h('app', 'Cargo.toml')); file(h('app', 'target', 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55'); for (let i = 0; i < N * 2; i++) file(h('app', 'target', `${i}.rlib`), text + i);
  return { web: h('web', 'node_modules'), app: h('app', 'target'), text };
}

test('"I need so much more": a plan first, then only what it named, and the real numbers afterwards', async (t) => {
  const { env, says, say, api, over, base, url } = await open(t), { web, app, text } = twoFolders(env);
  await assert.rejects(api('plan', { drive: 'C:', want: 30e6 }), /先看一遍/);
  await api('look');
  await assert.rejects(api('carry', { picks: [{ id: 'x', how: 'squeeze' }] }), /方案过期/, 'no plan yet');
  const p = await api('plan', { drive: 'C:', want: 80e6 });
  assert.deepEqual([p.picks.length, p.picks[0].how, p.things.find((x) => x.id === p.picks[0].id).path, p.short], [1, 'squeeze', app, 0], 'one folder is enough: the bigger one');
  for (const bad of [[{ id: 'nope', how: 'squeeze' }], [{ id: p.picks[0].id, how: 'eat' }], [{ id: p.picks[0].id, how: 'constructor' }], [p.picks[0], p.picks[0]], [], null, [null]]) await assert.rejects(api('carry', { picks: bad }), /方案过期/);
  await assert.rejects(api('plan', { drive: 'Q:', want: 1e9 }), /没有这个硬盘/); await assert.rejects(api('plan', { drive: '..', want: 1e9 }), /没有这一项/);
  await api('carry', { picks: p.picks, enough: false }); assert.equal(base(), 'press');
  const r = await over();
  assert.deepEqual([r.error, r.result.done.length, r.result.files, r.result.skipped], [null, 1, 80, []]);
  assert.ok(Math.abs(r.result.won - p.sum) < p.sum * 0.1, `${r.result.won} ${p.sum}`);
  assert.equal(fs.readFileSync(path.join(app, '7.rlib'), 'utf8'), text + 7); assert.equal((await api('state')).pressed.length, 1);
  assert.ok(says.some((s) => /够了|我腾出了/.test(s)), says.join('|'));
  await assert.rejects(api('carry', { picks: p.picks }), /方案过期/, 'a plan is good for once');
  // The map knows: the next plan offers only the other folder. Far too much: said plainly.
  const q = await api('plan', { drive: 'C:', want: p.total * 0.9 });
  assert.deepEqual([q.picks.map((x) => q.things.find((y) => y.id === x.id).path), q.short > p.total * 0.8], [[web], true]);
  // Everything back at once.
  await api('squeeze', { paths: [web] }); await over(); await assert.rejects(api('loosen', { path: 'C:\\nope' }), /没有这一项/);
  await api('loosen', { all: true }); const back = await over(); assert.deepEqual([back.error, back.result.files, (await api('state')).pressed.length], [null, 120, 0]);
  // Said to the pet.
  say({ t: 'askroom' }); say({ t: 'wish', value: '随便' }); say({ t: 'wish', value: 'c 盘 十五' });
  for (let i = 0; i < 60 && !/want=15/.test(url()); i++) await wait(50);
  assert.match(url(), /&tab=clean&want=15&drive=C$/); assert.ok(says.some((s) => /没听懂/.test(s)));
});

test('the page alone: no pet, no settings of the pet touched, over when the page is closed', async (t) => {
  const { env, api, over, p, says } = await open(t, true), { app } = twoFolders(env, 10), st = await api('state');
  assert.equal(st.page, true); await api('look'); await api('set', { key: 'squash', value: true });
  await api('squeeze', { paths: [app] }); assert.equal((await over()).error, null);
  assert.ok(!fs.existsSync(path.join(env.jaja, 'pet', 'pet.json')), 'its settings stay as they are');
  const gone = new Promise((ok) => p.once('exit', ok));
  // Loaded again: it stays. Closed: it goes.
  await api('bye'); await wait(500); await api('ping'); await wait(4500); assert.equal(p.exitCode, null);
  await api('bye'); await Promise.race([gone, wait(9000)]); assert.equal(p.exitCode, 0); assert.ok(says.length >= 0);
});

test('a helper gives its answer and waits to be ended; when the pet is gone it ends by itself', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-page-test-')), env = J.sandboxEnv(root), all = [], ask = (m = { chore: 'guess', paths: [] }) => {
    const c = fork(path.join(HERE, 'chore.mjs'), ['chore'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, JAJA_SANDBOX: root } }), over = new Promise((ok) => c.once('exit', ok)); all.push(c);
    const said = new Promise((ok) => c.on('message', (x) => { if (!x.tell) ok(x); })); c.send({ ...m, env }); return { c, said, over };
  };
  t.after(async () => { for (const c of all) c.kill(); await wait(300); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const a = ask(); assert.deepEqual((await a.said).ok, { bytes: 0, saves: 0, no: null, paths: [] });
  await wait(300); assert.equal(a.c.exitCode ?? a.c.signalCode, null, 'its answer cannot get lost'); a.c.disconnect(); await a.over;
  const b = ask(); b.c.disconnect(); await b.over;
  // Told to stop while it still looks at the folder: it does not even begin.
  const { app } = twoFolders(env, 5), c = ask({ chore: 'squeeze', picks: [{ path: app, kind: 'build', label: 'x' }], calm: true }); c.c.send({ stop: true });
  const { ok } = await c.said; assert.deepEqual([ok.stopped, ok.files, ok.saved], [true, 0, 0]);
});
