import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import * as J from './lib.mjs';
import * as Q from './squeeze.mjs';
import * as S from './space.mjs';
import * as D from './drop.mjs';

const OLD = new Date(Date.now() - 20 * J.DAY), WORDS = 'JaJa sits on this line until it is flat. '.repeat(4000);
function box(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const env = J.sandboxEnv(root);
  for (const d of [env.temp, env.claude, env.codex]) fs.mkdirSync(d, { recursive: true });
  return env;
}
const file = (p, body = WORDS, at = OLD) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); if (at) fs.utimesSync(p, at, at); return p; };
const room = (p) => fs.lstatSync(p).blocks * 512, isFlat = (p) => Q.flat(fs.lstatSync(p));
const go = (env, dir, o = {}) => Q.squeeze(env, [{ path: dir, kind: 'build', label: 'x' }], { running: [], ...o });

test('cold files get small, everything about them stays the same, and it can be taken back', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'), a = file(path.join(dir, 'a.rlib')), deep = file(path.join(dir, 'x', '中文 名字 & (1).txt')), locked = file(path.join(dir, 'ro.txt'));
  fs.chmodSync(locked, 0o444);
  const before = [a, deep, locked].map((p) => { const s = fs.lstatSync(p); return [s.size, s.mtimeMs, s.birthtimeMs, s.mode, s.ino, s.isSymbolicLink()]; });
  const guess = Q.weigh(dir, { born: false }).guess(), r = await go(env, dir);
  assert.deepEqual([r.files, r.done.length, r.skipped.length, r.stopped], [3, 1, 0, false]);
  assert.ok(r.saved > 3 * WORDS.length * 0.7 && Math.abs(guess.saves - r.saved) < 3 * WORDS.length * 0.2, `${guess.saves} ${r.saved}`);
  assert.deepEqual([a, deep, locked].map((p) => { const s = fs.lstatSync(p); return [s.size, s.mtimeMs, s.birthtimeMs, s.mode, s.ino, s.isSymbolicLink()]; }), before);
  for (const p of [a, deep, locked]) { assert.ok(isFlat(p), p); assert.equal(fs.readFileSync(p, 'utf8'), WORDS); }
  assert.deepEqual(Q.squeezed(env).map((e) => [e.path, e.files, e.saved]), [[dir, 3, r.saved]]);
  assert.equal(J.readLog(env).at(-1).action, 'squeeze');
  const again = Q.weigh(dir, { born: false }).guess();
  assert.deepEqual([again.files, again.saved], [0, r.saved], 'the next look knows what was won');
  assert.equal((await go(env, dir)).files, 0);
  const back = await Q.loosen(env, dir);
  assert.deepEqual([back.files, back.bytes, Q.squeezed(env)], [3, r.saved, []]);
  for (const p of [a, deep, locked]) { assert.ok(!isFlat(p)); assert.equal(fs.readFileSync(p, 'utf8'), WORDS); }
  fs.chmodSync(locked, 0o666);
});

test('what won only a block or two is in the list, too, and comes back with the rest', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'), body = crypto.randomBytes(400_000); body.fill(65, 100_000, 116_000);
  const little = file(path.join(dir, 'little.o'), body), big = file(path.join(dir, 'big.o')), full = [little, big].map(room), r = await go(env, dir), won = full[0] - room(little);
  assert.ok(won > 0 && won < 400_000 * 0.05, `${won}`); assert.equal(r.files, 2); assert.equal(r.saved, full[0] + full[1] - room(little) - room(big));
  assert.deepEqual([(await go(env, dir)).files, Q.weigh(dir, { born: false }).guess().saved], [0, r.saved], 'not tried again and again');
  const back = await Q.loosen(env, dir); assert.deepEqual([back.files, back.bytes, [little, big].map(room), Q.squeezed(env)], [2, r.saved, full, []]);
  assert.ok(fs.readFileSync(little).equals(body));
});

test('left alone: fresh ones, packed ones, databases, secrets, settings, Git data, virtual disks, what lies behind a link', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'), other = file(path.join(env.home, 'other', 'mine.txt'));
  const cold = file(path.join(dir, 'cold.o')), stay = ['a.sqlite', 'b.db-wal', 'id_rsa', 'x.pem', '.env', 'config.toml', 'my-token.txt', 'a.zip', 'p.png', 'm.gguf', 'disk.vhdx', '000003.ldb', '.git\\objects\\pack\\p.idx'].map((n) => file(path.join(dir, n)));
  stay.push(file(path.join(dir, 'fresh.o'), WORDS, new Date(Date.now() - 6 * J.DAY)), other);
  fs.symlinkSync(path.dirname(other), path.join(dir, 'link'), 'junction');
  const r = await go(env, dir);
  assert.equal(r.files, 1); assert.ok(isFlat(cold));
  for (const p of stay) assert.ok(!isFlat(p), p);
  const noise = file(path.join(dir, 'noise.bin'), crypto.randomBytes(300_000)), size = room(noise);
  assert.equal(Q.weigh(dir, { born: false }).guess().saves, 0, 'nothing is promised where nothing can be won');
  await go(env, dir); assert.equal(room(noise), size);
  const app = path.join(env.home, 'Editor'), exe = file(path.join(app, 'editor.exe')), about = file(path.join(app, 'recent.json'));
  assert.equal((await Q.squeeze(env, [{ path: app, kind: 'apps' }], { running: [] })).files, 1); assert.deepEqual([isFlat(exe), isFlat(about)], [true, false], 'of a program only the program');
});

test('a sandbox is shut: what lies outside is neither looked at nor touched, whoever asks', async (t) => {
  const env = box(t), other = box(t), dir = path.join(other.home, 'app', 'target'), f = file(path.join(dir, 'a.o')); file(path.join(other.home, 'app', 'Cargo.toml')); file(path.join(dir, 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55');
  assert.deepEqual(S.roots(env), [env.home]); assert.ok(S.roots(J.systemEnv()).length > 1);
  assert.deepEqual((await go(env, dir)).skipped, [[dir, '受保护的位置']]); assert.ok(!isFlat(f)); await assert.rejects(Q.loosen(env, dir), /受保护/);
  const map = S.space(env, [other.home], { least: 0, vars: {} }), r = await D.drop(env, [{ kind: 'build', path: dir }], map, { running: [] }); assert.deepEqual([r.done.length, r.skipped.length], [0, 1]);
  assert.equal(J.survey(env, f).blocked[1], '受保护的位置'); assert.ok(fs.existsSync(f));
});

test('whole places it never touches, and tools that are just at work', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'); file(path.join(dir, 'a.o'));
  const cloud = path.join(env.home, 'OneDrive - Work', 'project'); file(path.join(cloud, 'a.txt'));
  for (const p of [env.home, path.dirname(env.home), path.parse(env.home).root, env.jaja, 'C:\\Windows', 'C:\\Program Files\\Git', cloud, path.join(env.home, 'nope')]) { const r = await go(env, p); assert.equal(r.files, 0, p); assert.equal(r.skipped.length, 1, p); }
  assert.match((await go(env, dir, { running: ['cargo.exe | c:\\x\\cargo.exe | cargo build'] })).skipped[0][1], /Rust 正在运行/);
  assert.ok(!isFlat(path.join(dir, 'a.o')));
  assert.equal((await go(env, dir, { running: ['node.exe | node | node server.js'] })).files, 1, 'other programs do not matter');
  const one = file(path.join(env.home, 'big.log')), key = file(path.join(env.home, 'id_rsa'));
  assert.equal((await go(env, one)).files, 1, 'a single file will do'); assert.equal((await Q.loosen(env, one)).files, 1);
  const no = await go(env, key); assert.deepEqual([no.files, no.skipped.length, isFlat(key)], [0, 1, false]);
});

test('somebody reads while it works, somebody writes afterwards; a file that is held open for writing stays as it is', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'), l = Array.from({ length: 150 }, (_, i) => file(path.join(dir, `${i}.o`), WORDS + i));
  const held = fs.openSync(l[0], 'r+'); let end = false, reads = 0;
  const reader = (async () => { while (!end) { const i = reads++ % l.length; assert.equal(await fs.promises.readFile(l[i], 'utf8'), WORDS + i); } })();
  const r = await go(env, dir); end = true; await reader; fs.closeSync(held);
  assert.ok(reads > 5); assert.equal(r.files, 149); assert.ok(!isFlat(l[0]));
  fs.appendFileSync(l[1], '!'); assert.equal(fs.readFileSync(l[1], 'utf8'), WORDS + '1!');
  const h = fs.openSync(l[2], 'r+'); fs.writeSync(h, 'CHANGED', 9); fs.closeSync(h);
  assert.equal(fs.readFileSync(l[2], 'utf8'), WORDS.slice(0, 9) + 'CHANGED' + WORDS.slice(16) + '2');
});

test('stopping keeps what is done, and two names of one file count once', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'), l = Array.from({ length: 700 }, (_, i) => file(path.join(dir, `${i}.o`)));
  let calls = 0;
  const r = await go(env, dir, { stopped: () => ++calls > 6 });
  assert.ok(r.stopped && r.files > 0 && r.files < 700, String(r.files));
  assert.equal(l.filter(isFlat).length, r.files); assert.equal(Q.squeezed(env)[0].saved, r.saved);
  const rest = await go(env, dir); assert.equal(r.files + rest.files, 700); assert.equal(Q.squeezed(env)[0].files, 700);
  const twin = path.join(env.home, 'b', 'target'), one = file(path.join(twin, 'a.exe')); fs.linkSync(one, path.join(twin, 'b.exe'));
  assert.equal(Q.weigh(twin, { born: false }).bytes, WORDS.length);
  assert.equal((await go(env, twin)).files, 1); assert.ok(isFlat(path.join(twin, 'b.exe')));
});

test('killed in the middle, again and again: the list still says exactly what is squeezed, and everything can be taken back', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'), N = 1500, l = Array.from({ length: N }, (_, i) => file(path.join(dir, String(i % 7), `${i}.o`), WORDS + i));
  const foreign = file(path.join(dir, 'theirs.o')); execFileSync('compact.exe', ['/c', '/q', '/exe:xpress16k', foreign], { stdio: 'ignore', windowsHide: true });
  const same = (when) => { const n = l.filter(isFlat), e = Q.squeezed(env).find((x) => x.path === dir), won = n.reduce((s, p) => s + Math.ceil(fs.lstatSync(p).size / 4096) * 4096 - room(p), 0); assert.deepEqual([e?.files ?? 0, e?.saved ?? 0, e?.open], [n.length, won, undefined], when); return n.length; };
  let before = 0, cuts = 0;
  for (let k = 0; k < 6; k++) {
    const code = `import(${JSON.stringify(new URL('./squeeze.mjs', import.meta.url).href)}).then((Q) => { const at = Date.now(); return Q.squeeze(${JSON.stringify(env)}, [{ path: ${JSON.stringify(dir)}, kind: 'build', label: 'x' }], { running: [], jobs: 1, tell: (p) => { if (p.room > 0) process.send('on'); } }); })`;
    const c = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true }), gone = new Promise((ok) => c.once('exit', ok));
    await Promise.race([new Promise((ok) => c.once('message', ok)), gone]); c.kill('SIGKILL'); await gone; await new Promise((ok) => setTimeout(ok, 150));
    if (Q.squeezed(env)[0]?.open) cuts++;
    assert.ok(Q.squeezed(env).length === 1, 'it stands in the list although nobody could say good-bye');
    Q.settle(env); const n = same(`cut ${k}`); assert.ok(n >= before); before = n;
  }
  assert.ok(cuts >= 3, String(cuts));
  assert.equal((await go(env, dir)).stopped, false); assert.equal(same('finished'), N);
  for (let i = 0; i < N; i += 31) assert.equal(fs.readFileSync(l[i], 'utf8'), WORDS + i);
  // Taking it back, interrupted as well: what is still small stays in the list.
  let calls = 0; const part = await Q.loosen(env, null, { jobs: 1, stopped: () => ++calls > 4 });
  assert.ok(part.stopped); const rest = l.filter(isFlat).length; assert.ok(rest > 0 && rest < N); assert.ok(Math.abs(Q.squeezed(env)[0].files - rest) <= 1);
  await Q.loosen(env, null); assert.deepEqual([l.filter(isFlat).length, Q.squeezed(env)], [0, []]);
});

test('what swells up again is written down, and a folder where most of it did is not done again by itself', async (t) => {
  const env = box(t), dir = path.join(env.home, 'app', 'target'), l = [0, 1, 2, 3].map((i) => file(path.join(dir, `${i}.o`), WORDS.repeat(100) + i)), one = file(path.join(env.home, 'big.log'), WORDS.repeat(50));
  const r = await go(env, dir); await go(env, one); Q.recount(env);
  assert.deepEqual(Q.squeezed(env).map((e) => [e.saved > 0, e.back, Q.tired(e)]), [[true, undefined, false], [true, undefined, false]], 'it lasts');
  for (const p of l.slice(0, 3)) fs.appendFileSync(p, '!');
  Q.recount(env); const e = Q.squeezed(env).find((x) => x.path === dir);
  assert.ok(Math.abs(e.back - r.saved * 0.75) < r.saved * 0.05 && Math.abs(e.saved - r.saved / 4) < r.saved * 0.05 && e.files === 1, JSON.stringify(e));
  assert.deepEqual([Q.tired(e), Q.tired(e, Date.now() + 100 * J.DAY)], [true, false]);
  Q.recount(env); assert.equal(Q.squeezed(env).find((x) => x.path === dir).back, e.back, 'counted once');
  fs.rmSync(dir, { recursive: true }); Q.recount(env); assert.deepEqual(Q.squeezed(env).map((x) => x.path), [one]);
});

test('the stomach is squeezed too; what comes back out is what went in', async (t) => {
  const env = box(t), a = file(path.join(env.temp, 'old', 'a.log')), b = file(path.join(env.temp, 'old', 'b.log'));
  J.eat(env, [{ rule: 'feed', path: path.join(env.temp, 'old') }], 'feed');
  const r = await Q.belly(env), id = J.batches(env)[0].m.batch;
  assert.ok(r.saved > WORDS.length); assert.equal(Q.bellySaved(env), r.saved);
  assert.deepEqual(await Q.belly(env), { saved: 0, now: r.saved }, 'once is enough');
  J.restore(env, id); assert.deepEqual([a, b].map((p) => fs.readFileSync(p, 'utf8')), [WORDS, WORDS]);
  assert.deepEqual(await Q.belly(env), { saved: 0, now: 0 });
});

test('the look around says how much room there is to win, folder by folder', (t) => {
  const env = box(t), h = (...p) => path.join(env.home, ...p), TAG = 'Signature: 8a477f597d28d172789f06886806bc55';
  file(h('app', 'Cargo.toml')); file(h('app', 'target', 'CACHEDIR.TAG'), TAG);
  for (let i = 0; i < 6; i++) file(h('app', 'target', `${i}.rlib`), WORDS.repeat(5));
  file(h('app', 'target', 'today.rlib'), WORDS.repeat(5), null);
  file(path.join(env.claude, 'projects', 'p', 's.jsonl'), WORDS.repeat(8)); file(path.join(env.claude, 'memory', 'm.md'), WORDS.repeat(8));
  const prog = path.join(env.local, 'Programs', 'Editor'); file(path.join(prog, 'editor.exe'), WORDS.repeat(6)); file(path.join(prog, 'state.json'), WORDS.repeat(6)); file(path.join(prog, 'User Data', 'history'), WORDS.repeat(6));
  const cache = path.join(env.home, 'store'); file(path.join(cache, 'a.txt'), WORDS.repeat(3));
  const r = S.space(env, [env.home], { least: 0, vars: {}, win: 1000, caches: [{ name: 'cache', dir: cache }] });
  assert.deepEqual(r.flat.map((f) => [f.path, f.kind, f.files]), [[h('app', 'target'), 'build', 6], [path.join(env.claude, 'projects'), 'talks', 1], [prog, 'apps', 1], [cache, 'caches', 1]]);
  assert.ok(r.flat[0].saves > 6 * 5 * WORDS.length * 0.7 && r.flat[0].saved === 0);
});
