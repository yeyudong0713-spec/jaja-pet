import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as J from './lib.mjs';
import * as S from './space.mjs';
import * as B from './pet/brain.mjs';
import { setLang } from './lang.mjs';

const GB = 1024 ** 3, TAG = 'Signature: 8a477f597d28d172789f06886806bc55\n# made by cargo';
function box(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = J.sandboxEnv(root);
  for (const d of [env.temp, env.claude, env.codex]) fs.mkdirSync(d, { recursive: true });
  return env;
}
const file = (p, size = 10) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof size === 'string' ? size : 'x'.repeat(size)); return p; };
/** A file that only claims to be big: no real space is used. */
const big = (p, mb) => { file(p, 1); fs.truncateSync(p, mb * 1024 ** 2); return p; };
const tree = (d) => fs.readdirSync(d, { recursive: true }).sort();

test('folders are recognised by what they say about themselves; the look changes nothing', (t) => {
  const env = box(t), h = (...p) => path.join(env.home, ...p);
  file(h('app', 'Cargo.toml')); file(h('app', 'target', 'CACHEDIR.TAG'), TAG); file(h('app', 'target', 'debug', 'a.exe'), 500);
  file(h('liar', 'photos', 'CACHEDIR.TAG'), 'my holiday'); file(h('liar', 'photos', 'a.jpg'), 9000);
  file(h('web', 'package.json')); file(h('web', 'node_modules', 'x', 'i.js'), 300);
  file(h('alone', 'node_modules', 'x', 'i.js'), 7000);
  file(h('py', 'pyproject.toml')); file(h('py', 'src', '__pycache__', 'a.pyc'), 40); file(h('py', 'src', 'b', '__pycache__', 'a.pyc'), 60); file(h('py', '.venv', 'pyvenv.cfg')); file(h('py', '.venv', 'Lib', 'a.py'), 40);
  for (const r of ['r1', 'r2']) { file(h('bots', 'workspaces', r, '.git', 'HEAD')); file(h('bots', 'workspaces', r, 'a.txt'), 100); }
  fs.symlinkSync(h('app', 'target'), h('py', 'link'), 'junction');
  file(path.join(env.codex, 'x.bin'), 70);
  const before = tree(env.home), r = S.space(env, [env.home], { least: 0, vars: {} }), kind = (id) => r.kinds.find((k) => k.id === id);
  assert.deepEqual(tree(env.home), before);
  assert.equal(r.done, true);
  assert.deepEqual(kind('build').items.map((i) => [i.path, i.label]), [[h('app', 'target'), 'app（Rust）']]);
  assert.deepEqual(kind('deps').items.map((i) => [i.path, i.bytes]), [[h('web', 'node_modules'), 300]]);
  assert.deepEqual(kind('python').items.map((i) => [i.path, i.bytes]), [[h('py'), 100], [h('py', '.venv'), 50]]);
  assert.deepEqual(kind('copies').items.map((i) => i.path), [h('bots', 'workspaces')]);
  assert.deepEqual(kind('tools').items.map((i) => i.path), [env.codex, env.claude]);
  assert.ok(!JSON.stringify(r).includes('photos') && !JSON.stringify(r).includes('alone'));
});

test('the same model in two places is pointed out; two names of one file are not', (t) => {
  const env = box(t), h = (...p) => path.join(env.home, ...p);
  big(h('one', 'models', 'llm', 'a.gguf'), 400); big(h('two', 'models', 'a.gguf'), 400); big(h('two', 'models', 'b.gguf'), 250);
  fs.mkdirSync(h('three', 'models'), { recursive: true }); fs.linkSync(h('two', 'models', 'b.gguf'), h('three', 'models', 'b.gguf'));
  big(h('Downloads', 'setup.iso'), 900); big(h('Downloads', 'small.zip'), 5);
  const r = S.space(env, [env.home], { vars: {} }), m = r.kinds.find((k) => k.id === 'models').items, of = (n) => m.find((i) => i.path === h(n, 'models'));
  assert.deepEqual([of('one').label, of('one').same], ['one 的模型', { path: h('two', 'models'), bytes: 400 * 1024 ** 2 }]);
  assert.deepEqual([of('two').same.bytes, of('three').same], [400 * 1024 ** 2, undefined]);
  assert.deepEqual(r.kinds.find((k) => k.id === 'packages').items.map((i) => i.label), ['setup.iso']);
});

test('several threads find exactly what one finds, in every language, and only on the drive that was asked for', async (t) => {
  const env = box(t), h = (...p) => path.join(env.home, ...p), l = (...p) => path.join(env.local, ...p), old = new Date(Date.now() - 20 * J.DAY), text = 'again and again '.repeat(4000);
  const cold = (p) => { file(p, text); fs.utimesSync(p, old, old); };
  for (let a = 0; a < 12; a++) { file(h('code', `web${a}`, 'package.json')); for (let i = 0; i < 25; i++) cold(h('code', `web${a}`, 'node_modules', `p${i % 5}`, `${i}.js`)); for (let d = 0; d < 20; d++) file(h('code', `web${a}`, 'src', String(d), 'deep', 'x.txt')); }
  file(h('app', 'Cargo.toml')); file(h('app', 'target', 'CACHEDIR.TAG'), TAG); for (let i = 0; i < 20; i++) cold(h('app', 'target', 'debug', `${i}.rlib`));
  file(h('py', 'pyproject.toml')); for (let i = 0; i < 30; i++) file(h('py', 'src', String(i), '__pycache__', 'a.pyc'), 40);
  big(h('one', 'models', 'a.gguf'), 400); big(h('two', 'models', 'a.gguf'), 400); big(h('Downloads', 'setup.iso'), 900);
  // One inside the other: a tool's environment lies in an installed program, a cache lies in another cache.
  file(l('Prog', 'env', 'pyvenv.cfg')); for (let i = 0; i < 20; i++) { cold(l('Prog', 'env', `${i}.py`)); cold(l('Prog', `${i}.dll`)); cold(l('pip', 'a', `${i}.txt`)); cold(l('pip', 'b', `${i}.txt`)); }
  const caches = [{ name: 'in', dir: l('pip', 'a') }, { name: 'out', dir: l('pip') }], o = { least: 0, vars: {}, win: 1000, caches, now: Date.now() };
  const even = (r) => ({ ...r, kinds: r.kinds.map((k) => ({ ...k, items: [...k.items].sort((a, b) => (a.path < b.path ? -1 : 1)) })), flat: [...r.flat].sort((a, b) => (a.path < b.path ? -1 : 1)) });
  for (const lang of ['zh', 'en']) { setLang(lang); const one = even(S.space(env, [env.home], o)); for (const threads of [1, 5]) assert.deepEqual(even(await S.look(env, [env.home], { ...o, threads })), one, `${lang} ${threads}`); }
  setLang('zh');
  const r = await S.look(env, [env.home], o), paths = r.flat.map((f) => f.path); assert.equal(paths.filter((p) => p.includes('node_modules')).length, 12); for (const p of [l('Prog'), l('Prog', 'env'), l('pip', 'a')]) assert.ok(paths.includes(p), p);
  // Where to start may lie inside of another start: counted once.
  assert.deepEqual(even(await S.look(env, [env.home, h('code')], o)).kinds, even(r).kinds);
  assert.deepEqual((await S.look(env, [env.home], { ...o, near: () => false })).kinds.flatMap((k) => k.items), []);
  assert.equal((await S.look(env, [env.home], { ...o, until: Date.now() - 1 })).done, false);
});

test('out of time means unfinished, and only finished looks are compared', (t) => {
  const env = box(t);
  file(path.join(env.home, 'a', 'package.json'));
  const cut = S.space(env, [env.home], { until: Date.now() - 1, vars: {} });
  assert.equal(cut.done, false);
  const a = { done: true, kinds: [{ id: 'build', bytes: 5 }] }, b = { done: true, kinds: [{ id: 'build', bytes: 9 }, { id: 'deps', bytes: 2 }] };
  assert.deepEqual(S.growth(a, b), { build: 4, deps: 2 });
  assert.deepEqual(S.growth(b, a), { build: -4, deps: -2 }, 'what is gone completely counts too');
  assert.deepEqual([S.growth(cut, b), S.growth(null, b)], [{}, {}]);
});

test('it speaks up only when there is something worth saying', () => {
  const disk = (free) => ({ drive: 'C:', free: free * GB, total: 200 * GB }), item = (p, b) => ({ path: p, bytes: b * GB });
  const map = { kinds: [{ id: 'build', name: '编译产物和缓存', bytes: 16 * GB, items: [item('K:\\a', 15), item('C:\\b', 1)] }, { id: 'packages', name: '安装包', bytes: 4 * GB, items: [item('C:\\c', 4)] }, { id: 'tools', name: '工具', bytes: 9 * GB, items: [] }] };
  assert.equal(B.advice({ disk: disk(100), map, ticked: 0.5 * GB }), null);
  assert.equal(B.advice({ disk: disk(100), map, ticked: 0.5 * GB, grew: { tools: 9 * GB, build: 1 * GB } }), null);
  assert.match(B.advice({ disk: disk(100), map, ticked: 2 * GB }), /2\.0 GB 旧垃圾/);
  assert.match(B.advice({ disk: disk(100), map, ticked: 2 * GB, grew: { build: 6 * GB } }), /编译产物和缓存.*多了 6\.0 GB.*16\.0 GB/);
  const low = B.advice({ disk: disk(12), map, ticked: 0.5 * GB });
  assert.match(low, /C 盘只剩 12\.0 GB/); assert.match(low, /安装包.*4\.0 GB/, 'only what lies on the full drive helps it');
  assert.match(B.advice({ disk: disk(12), map: null, ticked: 0 }), /只剩/);
  assert.match(B.advice({ disk: disk(12), map: null, ticked: 0, move: { bytes: 3 * GB, to: 'D:' } }), /3\.0 GB 缓存能搬到 D 盘/);
  assert.doesNotMatch(B.advice({ disk: disk(12), map: null, ticked: 0, move: { bytes: 3 * GB, to: null } }), /搬/);
});
