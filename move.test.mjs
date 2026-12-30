// Moving caches to a bigger drive, and removing big blocks for good. Everything here happens in a sandbox with a pretended second drive.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as J from './lib.mjs';
import * as S from './space.mjs';
import * as M from './move.mjs';
import * as D from './drop.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
function box(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-move-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const env = J.sandboxEnv(root);
  for (const d of [env.temp, env.claude, env.codex, path.join(root, 'big')]) fs.mkdirSync(d, { recursive: true });
  return { root: env.only, env };
}
const OLD = new Date(Date.now() - 20 * J.DAY);
const file = (p, text = 'x', at = OLD) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); fs.utimesSync(p, at, at); return p; };
/** An npm cache with everything that is awkward: empty folders, a write-protected file, an empty file, Chinese names, a deep path. */
function npm(env) {
  const d = path.join(env.local, 'npm-cache');
  file(path.join(d, '_cacache', 'content', 'aa', 'one'), Buffer.alloc(300_000, 7)); file(path.join(d, '_cacache', 'index', '中文 名字.txt'), '你好'); file(path.join(d, 'empty.txt'), '');
  file(path.join(d, '_npx', 'abcd', 'node_modules', 'x', ...Array(12).fill('a-rather-long-folder-name'), 'deep.js'), 'deep');
  fs.chmodSync(file(path.join(d, 'locked.txt'), 'locked'), 0o444); fs.mkdirSync(path.join(d, 'nothing', 'in', 'here'), { recursive: true });
  return d;
}
const ollama = (env) => { const d = path.join(env.home, '.ollama', 'models'); file(path.join(d, 'blobs', 'sha256-1'), Buffer.alloc(200_000, 3)); file(path.join(d, 'manifests', 'm'), 'm'); return d; };
/** All below a folder, with what is in it. */
const tree = (d) => fs.readdirSync(d, { recursive: true }).sort().map((r) => { const p = path.join(d, r), s = fs.lstatSync(p); return s.isDirectory() ? r : `${r} ${s.size} ${Math.trunc(s.mtimeMs)} ${fs.readFileSync(p).toString('base64').slice(0, 40)}`; });
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const vars = (env) => { try { return JSON.parse(fs.readFileSync(env.vars, 'utf8')).user; } catch { return {}; } };
const leftovers = (root) => fs.readdirSync(root, { recursive: true }).filter((n) => /\.jaja-/.test(n));
const one = async (env, id, o = {}) => (await M.overview(env, { running: [], least: 0, ...o })).items.find((i) => i.id === id);
const quiet = { running: [] };

test('a cache moves: every byte arrives, the old place leads to the new one, the tool is told, and the old copy stays until the user says so', async (t) => {
  const { root, env } = box(t), from = npm(env), before = tree(from), steps = [];
  assert.equal((await one(env, 'npm')).held, null);
  const r = await M.move(env, 'npm', 'Z:', { ...quiet, tell: (p) => steps.push(p.step) });
  const to = path.join(root, 'big', 'JaJa-home', 'npm', 'npm-cache');
  assert.equal(r.to, to);
  assert.deepEqual([tree(to), tree(from)], [before, before]);
  assert.ok(isLink(from) && fs.existsSync(from + '.jaja-old'));
  assert.deepEqual(vars(env), { npm_config_cache: to });
  assert.ok(steps.includes('copy') && steps.includes('compare'));
  const seen = await one(env, 'npm');
  assert.deepEqual([seen.state, seen.to, seen.oldBytes > 300_000], ['moved', to, true]);
  // What cleaned the cache before still finds it.
  const npx = J.scan(env, [], ['auto']).find((g) => g.rule.id === 'npx').items;
  assert.deepEqual([npx.length, npx[0].held], [1, null]);
  const done = await M.finish(env, 'npm', quiet);
  assert.ok(done.bytes > 300_000 && !fs.existsSync(from + '.jaja-old'));
  assert.deepEqual(tree(from), before);
  assert.deepEqual(leftovers(root), []);
  assert.equal((await one(env, 'npm')).oldBytes, 0);
  assert.deepEqual(J.readLog(env).map((l) => [l.action, l.result]), [['move', 'ok']]);
});

test('back again: at once while nothing changed, with everything new when something did, and with the settings as they were', async (t) => {
  for (const [late, changed] of [[false, false], [false, true], [true, true]]) {
    const { root, env } = box(t), from = npm(env), before = tree(from);
    fs.writeFileSync(env.vars, JSON.stringify({ user: { npm_config_cache: from, OTHER: '1' }, machine: {} }));
    await M.move(env, 'npm', 'Z:', quiet);
    if (late) await M.finish(env, 'npm', quiet);
    if (changed) { file(path.join(from, 'new', 'thing.txt'), 'new'); fs.rmSync(path.join(from, 'empty.txt')); }
    const now = changed ? tree(from) : before;
    await M.back(env, 'npm', quiet);
    assert.deepEqual([isLink(from), tree(from)], [false, now]);
    assert.deepEqual(vars(env), { npm_config_cache: from, OTHER: '1' });
    assert.deepEqual([leftovers(root), fs.readdirSync(path.join(root, 'big')), M.moved(env)], [[], [], []]);
  }
});

test('Ollama is told by its setting only; while it still writes to the old place nothing old is deleted', async (t) => {
  const { env } = box(t), from = ollama(env), before = tree(from);
  const { to } = await M.move(env, 'ollama', 'Z:', quiet);
  assert.ok(!fs.existsSync(from) && !isLink(from));
  assert.deepEqual([vars(env), tree(to)], [{ OLLAMA_MODELS: to }, before]);
  file(path.join(from, 'blobs', 'sha256-2'), 'new model');
  await assert.rejects(M.finish(env, 'ollama', quiet), /原来的位置/);
  await assert.rejects(M.back(env, 'ollama', quiet), /原来的位置/);
  assert.deepEqual(tree(from + '.jaja-old'), before);
  fs.rmSync(from, { recursive: true });
  await M.back(env, 'ollama', quiet);
  assert.deepEqual([tree(from), vars(env)], [before, {}]);
});

test('it keeps its hands off: tool running, folder in use, links inside, no room, USB, moved already, unknown', async (t) => {
  const { root, env } = box(t), from = npm(env), before = tree(from), all = () => fs.readdirSync(root, { recursive: true }).filter((n) => !/^jaja(\\|$)/.test(n)).sort();
  const everything = all(), no = (o, why, id = 'npm', drive = 'Z:') => assert.rejects(M.move(env, id, drive, { ...quiet, ...o }), why);
  await no({ running: ['node.exe | c:\\node.exe | node c:\\x\\npm-cli.js install'] }, /npm.*正在运行/);
  await no({ running: [`node.exe | c:\\node.exe | node ${path.join(from, '_npx', 'abcd').toLowerCase()}\\a.js`] }, /正在用/);
  const drives = (over) => env.drives.map((d) => (d.letter === 'Z:' ? { ...d, ...over } : d));
  await no({ drives: drives({ free: 1024 ** 3 }) }, /放不下/);
  await no({ drives: drives({ inside: false, why: '外接硬盘拔掉就用不了' }) }, /外接/);
  await no({}, /没有这个硬盘/, 'npm', 'Q:'); await no({}, /同一个/, 'npm', 'C:'); await no({}, /没有/, 'toString'); await no({}, /没有/, 'uv');
  assert.deepEqual(all(), everything);
  // Somebody has a file in it open: Windows does not let the folder go, and everything is as before.
  const held = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${path.join(from, 'empty.txt')}','Open','Read','Read'); & '${process.execPath}' '${path.join(HERE, 'setup', 'die.mjs')}' '${root}' move npm none; $f.Close()`], { encoding: 'utf8' });
  assert.match(held.stdout, /正在被占用/);
  assert.deepEqual([tree(from), leftovers(root), vars(env), M.moved(env)], [before, [], {}, []]);
  fs.symlinkSync(env.temp, path.join(from, 'elsewhere'), 'junction');
  await no({}, /链接/); fs.unlinkSync(path.join(from, 'elsewhere'));
  await M.move(env, 'npm', 'Z:', quiet);
  await no({}, /已经/);
  const moved = path.join(root, 'big', 'mine'); fs.mkdirSync(path.join(env.home, '.cache'), { recursive: true }); file(path.join(moved, 'a')); fs.symlinkSync(moved, path.join(env.home, '.cache', 'torch'), 'junction');
  assert.match((await one(env, 'torch')).held, /已经在/);
});

test('something is written while it copies, or the copy is not the same: nothing is switched', async (t) => {
  const { root, env } = box(t), from = npm(env), before = tree(from);
  await assert.rejects(M.move(env, 'npm', 'Z:', { ...quiet, at: (s) => { if (s === 'copied') { const f = path.join(root, 'big', 'JaJa-home', 'npm', 'npm-cache.jaja-part', '_cacache', 'content', 'aa', 'one'), b = fs.readFileSync(f), m = fs.statSync(f).mtime; b[200_000] ^= 1; fs.writeFileSync(f, b); fs.utimesSync(f, m, m); } } }), /不一样/);
  assert.deepEqual([tree(from), leftovers(root), vars(env), isLink(from)], [before, [], {}, false]);
  await assert.rejects(M.move(env, 'npm', 'Z:', { ...quiet, at: (s) => { if (s === 'placed') file(path.join(from, 'late.txt'), 'late'); } }), /又有新东西/);
  assert.deepEqual([tree(from).length, leftovers(root), vars(env), isLink(from)], [before.length + 1, [], {}, false]);
  await assert.rejects(M.move(env, 'npm', 'Z:', { ...quiet, stopped: () => true }), /停/);
  assert.deepEqual([leftovers(root), M.moved(env), fs.readdirSync(path.join(root, 'big'))], [[], [], []]);
});

test('the power goes at any moment: at the next start everything is whole, either as before or finished', async (t) => {
  const child = (root, ...a) => spawnSync(process.execPath, [path.join(HERE, 'setup', 'die.mjs'), root, ...a], { encoding: 'utf8' });
  for (const step of ['half copy', 'copied', 'half compare', 'placed', 'aside', 'linked', 'told']) {
    const { root, env } = box(t), from = npm(env), before = tree(from), r = child(root, 'move', 'npm', step);
    assert.equal(r.status, 9, `${step} ${r.stderr}`);
    const problems = await M.recover(env);
    assert.deepEqual([tree(from), problems, leftovers(root)], [before, [], []], step);
    assert.deepEqual([isLink(from), vars(env), M.moved(env), fs.readdirSync(path.join(root, 'big'))], [false, {}, [], []], step);
    await M.move(env, 'npm', 'Z:', quiet);   // and it can be tried again
    assert.ok(isLink(from));
  }
  for (const [step, changed] of [['half copy', true], ['copied', true], ['half compare', true], ['frozen', true], ['frozen', false], ['checked', true], ['checked', false], ['unlinked', false], ['returned', true]]) {
    const { root, env } = box(t), from = npm(env);
    await M.move(env, 'npm', 'Z:', quiet);
    if (changed) file(path.join(from, 'new.txt'), 'new');
    const now = tree(from), r = child(root, 'back', 'npm', step);
    assert.equal(r.status, 9, `back ${step} ${r.stderr}`);
    const problems = await M.recover(env);
    assert.deepEqual([tree(from), problems], [now, []], `back ${step} ${changed}`);
    if (M.moved(env).length) { assert.ok(isLink(from)); await M.back(env, 'npm', quiet); }
    assert.deepEqual([isLink(from), tree(from), vars(env), leftovers(root), fs.readdirSync(path.join(root, 'big'))], [false, now, {}, [], []], `back ${step} ${changed}`);
  }
  const { root, env } = box(t), from = npm(env), before = tree(from);
  await M.move(env, 'npm', 'Z:', quiet);
  assert.equal(child(root, 'finish', 'npm', 'going').status, 9);
  await M.recover(env);
  assert.deepEqual([tree(from), leftovers(root), (await one(env, 'npm')).oldBytes], [before, [], 0]);
});

test('the new folder belongs to the user alone, and says what it is', async (t) => {
  const { root, env } = box(t); npm(env);
  await M.move(env, 'npm', 'Z:', quiet);
  const top = path.join(root, 'big', 'JaJa-home'), rights = execFileSync('icacls', [top, '/save', path.join(root, 'acl.txt')], { encoding: 'utf8' }) && fs.readFileSync(path.join(root, 'acl.txt'), 'utf16le');
  assert.match(rights, /D:P/, 'nothing is inherited from the drive'); assert.doesNotMatch(rights, /;;;(AU|BU|WD)\)/, 'neither other users nor everybody');
  assert.match(fs.readFileSync(path.join(top, fs.readdirSync(top).find((n) => n.endsWith('.txt'))), 'utf8'), /搬回来/);
  // A folder of that name made by somebody else is not used.
  const b = box(t); npm(b.env); fs.mkdirSync(path.join(b.root, 'big', 'JaJa-home'));
  await assert.rejects(M.move(b.env, 'npm', 'Z:', quiet), /同名/);
});

test('with one drive only there is nothing to offer; the new drive missing is said', async (t) => {
  const { root, env } = box(t); npm(env);
  const alone = await M.overview(env, { running: [], least: 0, drives: env.drives.filter((d) => d.letter === 'C:') });
  assert.deepEqual([alone.best, alone.items.length], [null, 1]);
  await M.move(env, 'npm', 'Z:', quiet);
  fs.renameSync(path.join(root, 'big'), path.join(root, 'unplugged'));
  assert.equal((await one(env, 'npm')).lost, true);
  await assert.rejects(M.finish(env, 'npm', quiet), /找不到/);
  await assert.rejects(M.back(env, 'npm', quiet), /找不到/, 'not without being told that it is lost');
  const from = path.join(env.local, 'npm-cache'), old = tree(from + '.jaja-old');
  await M.back(env, 'npm', { ...quiet, lost: true });
  assert.deepEqual([isLink(from), tree(from), vars(env), M.moved(env)], [false, old, {}, []]);
  // And when the old copy is gone too, the tool can at least start afresh.
  const b = box(t), dir = npm(b.env);
  await M.move(b.env, 'npm', 'Z:', quiet); await M.finish(b.env, 'npm', quiet); fs.renameSync(path.join(b.root, 'big'), path.join(b.root, 'unplugged'));
  await M.back(b.env, 'npm', { ...quiet, lost: true });
  assert.deepEqual([isLink(dir), tree(dir), vars(b.env), M.moved(b.env)], [false, [], {}, []]);
});

// ---------- found by a second pair of eyes ----------
const crash = (root, ...a) => assert.equal(spawnSync(process.execPath, [path.join(HERE, 'setup', 'die.mjs'), root, ...a], { encoding: 'utf8' }).status, 9);
const kept = (say) => /：([A-Z]:\\.+)$/m.exec(say)[1];

test('what a program wrote to the new place is never deleted when the move is undone', async (t) => {
  const a = box(t), from = npm(a.env), before = tree(from);
  const e = await M.move(a.env, 'npm', 'Z:', { ...quiet, at: (s) => { if (s === 'told') file(path.join(from, 'written.txt'), 'through the link'); } }).then(() => assert.fail('should not work'), (x) => x);
  assert.deepEqual([tree(from), isLink(from), vars(a.env)], [before, false, {}]);
  assert.equal(fs.readFileSync(path.join(kept(e.message), 'written.txt'), 'utf8'), 'through the link');
  const b = box(t), dir = npm(b.env), was = tree(dir);
  crash(b.root, 'move', 'npm', 'told'); file(path.join(dir, 'written.txt'), 'after the crash');
  const say = await M.recover(b.env);
  assert.deepEqual([tree(dir), say.length, fs.readFileSync(path.join(kept(say[0]), 'written.txt'), 'utf8')], [was, 1, 'after the crash']);
  assert.deepEqual(await M.recover(b.env), [], 'said once');
});

test('coming back: when the copy that was checked is no longer there, the other one stays', async (t) => {
  const { root, env } = box(t), from = npm(env);
  await M.move(env, 'npm', 'Z:', quiet); file(path.join(from, 'new.txt'), 'new');
  const now = tree(from);
  crash(root, 'back', 'npm', 'unlinked');
  fs.rmSync(from + '.jaja-part', { recursive: true, force: true }); file(path.join(from, 'fresh.txt'), 'made by the tool');
  const say = await M.recover(env);
  assert.deepEqual([tree(kept(say[0])), fs.readFileSync(path.join(from, 'fresh.txt'), 'utf8'), vars(env)], [now, 'made by the tool', {}]);
});

test('a folder that only has the name of one that was to be deleted stays', async (t) => {
  const { root, env } = box(t), from = npm(env);
  await M.move(env, 'npm', 'Z:', quiet); crash(root, 'finish', 'npm', 'going');
  const [name] = JSON.parse(fs.readFileSync(path.join(env.jaja, 'gone.json'), 'utf8')).map((e) => e.path);
  fs.rmSync(name, { recursive: true, force: true }); file(path.join(name, 'other.txt'), 'somebody else');
  await M.recover(env);
  assert.ok(fs.existsSync(path.join(name, 'other.txt')) && !fs.existsSync(path.join(env.jaja, 'gone.json')) && isLink(from));
});

test('a large file keeps what cannot be seen; an old copy in use is not forgotten', async (t) => {
  const { root, env } = box(t), from = path.join(env.home, '.cache', 'torch'), big = file(path.join(from, 'hub', 'm.bin'));
  fs.truncateSync(big, 70 * 1024 ** 2); fs.writeFileSync(big + ':note', 'hidden stream'); fs.utimesSync(big, OLD, OLD);
  await M.move(env, 'torch', 'Z:', quiet);
  const held = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${path.join(from + '.jaja-old', 'hub', 'm.bin')}','Open','Read','Read'); & '${process.execPath}' '${path.join(HERE, 'setup', 'die.mjs')}' '${root}' finish torch none; $f.Close()`], { encoding: 'utf8' });
  assert.match(held.stdout, /正在被占用/);
  assert.ok((await one(env, 'torch')).oldBytes > 0);
  await M.finish(env, 'torch', quiet);
  assert.equal(fs.readFileSync(big + ':note', 'utf8'), 'hidden stream');
  await M.back(env, 'torch', quiet);
  assert.deepEqual([isLink(from), fs.readFileSync(big + ':note', 'utf8'), leftovers(root)], [false, 'hidden stream', []]);
});

test('a journal that cannot be read is never written over', async (t) => {
  const { env } = box(t); npm(env); ollama(env);
  await M.move(env, 'npm', 'Z:', quiet);
  const at = path.join(env.jaja, 'moves.json'), cut = fs.readFileSync(at, 'utf8').slice(0, -20);
  fs.writeFileSync(at, cut);
  await assert.rejects(M.move(env, 'ollama', 'Z:', quiet), /搬家记录/);
  assert.equal(fs.readFileSync(at, 'utf8'), cut);
});

test('Ollama after its drive is lost: the setting goes back too, also when it has begun afresh', async (t) => {
  const { root, env } = box(t), from = ollama(env);
  await M.move(env, 'ollama', 'Z:', quiet); await M.finish(env, 'ollama', quiet);
  fs.renameSync(path.join(root, 'big'), path.join(root, 'unplugged')); file(path.join(from, 'blobs', 'new'), 'new');
  await M.back(env, 'ollama', { ...quiet, lost: true });
  assert.deepEqual([vars(env), M.moved(env), fs.existsSync(path.join(from, 'blobs', 'new'))], [{}, [], true]);
});

test('something is put into a big block right after it was measured: it stays; so it does when the power goes before the last look', async (t) => {
  const { root, env } = box(t), { h, rust } = projects(env), one = rust('one'), two = rust('two'), r = map(env), pick = (p) => [{ path: p, kind: 'build' }];
  const a = await D.drop(env, pick(one), r, { ...quiet, at: (s) => { if (s === 'measured') file(h('one', 'target', 'thesis.docx'), 'mine'); } });
  assert.deepEqual([a.done, /变化/.test(a.skipped[0][1]), fs.readFileSync(h('one', 'target', 'thesis.docx'), 'utf8'), leftovers(root)], [[], true, 'mine', []]);
  crash(root, 'drop', two, 'hidden');
  assert.ok(!fs.existsSync(two));
  await M.recover(env);
  assert.deepEqual([fs.existsSync(path.join(two, 'CACHEDIR.TAG')), leftovers(root)], [true, []]);
});

// ---------- big blocks ----------
const TAG = 'Signature: 8a477f597d28d172789f06886806bc55\n';
function projects(env) {
  const h = (...p) => path.join(env.home, ...p);
  const rust = (n, at = OLD) => { file(h(n, 'Cargo.toml')); file(h(n, 'target', 'CACHEDIR.TAG'), TAG, at); file(h(n, 'target', 'release', `${n}.exe`), Buffer.alloc(5000), at); return h(n, 'target'); };
  const web = (n, lock = true, at = OLD) => { file(h(n, 'package.json'), '{}', at); if (lock) file(h(n, 'package-lock.json'), '{}', at); file(h(n, 'node_modules', 'x', 'i.js'), Buffer.alloc(3000), at); file(h(n, 'node_modules', 'x', 'manual.pdf'), 'pdf', at); return h(n, 'node_modules'); };
  return { h, rust, web };
}
const map = (env) => S.space(env, [env.home], { least: 0, vars: {} });

test('build output and packages: only what can be made again, is old, and is not in use may be picked; nothing is picked beforehand', (t) => {
  const { env } = box(t), { h, rust, web } = projects(env);
  const good = rust('good'), fresh = rust('fresh', new Date()), own = rust('own'), site = web('site'), loose = web('loose', false), used = web('used'), git = web('git');
  file(h('own', 'target', 'thesis.docx')); file(h('git', 'node_modules', 'y', '.git', 'HEAD'));
  file(path.join(env.local, 'App', 'package.json')); file(path.join(env.local, 'App', 'package-lock.json')); const app = path.dirname(path.dirname(file(path.join(env.local, 'App', 'node_modules', 'z', 'i.js'))));
  const r = map(env), all = D.judge(env, r, [`node.exe | c:\\node.exe | node ${h('used').toLowerCase()}\\server.js`]).kinds.flatMap((k) => k.items.map((i) => ({ kind: k.id, ...i }))), of = (p) => all.find((i) => i.path === p);
  assert.deepEqual([of(good).keep, of(site).keep], [null, null]);
  assert.deepEqual(of(good).programs, ['good.exe']);
  for (const [p, why] of [[fresh, /7 天内/], [own, /thesis\.docx/], [loose, /lock/], [used, /正在用/], [git, /Git/], [app, /软件/]]) assert.match(of(p).keep, why, p);
  assert.match(D.judge(env, r, ['cargo.exe | c:\\cargo.exe | cargo build']).kinds.find((k) => k.id === 'build').items.find((i) => i.path === good).keep, /正在运行/);
  assert.ok(all.filter((i) => !['build', 'deps'].includes(i.kind)).every((i) => i.keep));
  assert.ok(!JSON.stringify(all).includes('"tick"'));
});

test('what was moved is still looked at where it is now, and what lies in it is no project', async (t) => {
  const { env, root } = box(t), big = (p) => { file(p); fs.truncateSync(p, 60 * 1024 ** 2); fs.utimesSync(p, OLD, OLD); };
  big(path.join(env.home, '.cache', 'huggingface', 'hub', 'models--a', 'blobs', 'b1')); big(path.join(env.home, '.ollama', 'models', 'blobs', 'sha256-1'));
  const tool = path.join(env.local, 'npm-cache', '_npx', 'abc');
  file(path.join(tool, 'package.json'), '{}'); file(path.join(tool, 'package-lock.json'), '{}'); big(path.join(tool, 'node_modules', 'x', 'i.js'));
  for (const id of ['huggingface', 'ollama', 'npm']) await M.move(env, id, 'Z:', quiet);
  for (const id of ['huggingface', 'ollama', 'npm']) await M.finish(env, id, quiet);
  const r = S.space(env, [root], { least: 1 }), top = path.join(root, 'big', 'JaJa-home'), of = (id) => r.kinds.find((k) => k.id === id)?.items ?? [];
  assert.deepEqual(of('models').map((i) => [i.path, i.bytes]).sort(), [[path.join(top, 'huggingface', 'hub'), 60 * 1024 ** 2], [path.join(top, 'ollama', 'models'), 60 * 1024 ** 2]]);
  assert.deepEqual(of('deps'), []);
  const inside = path.join(top, 'npm', 'npm-cache', '_npx', 'abc', 'node_modules'), talked = { kinds: [{ id: 'deps', items: [{ path: inside }] }] };
  assert.match((await D.drop(env, [{ kind: 'deps', path: inside }], talked, { running: [] })).skipped[0][1], /软件/);
});

test('they go for good, exactly those picked; a folder in use stays whole; links are cut, not followed', async (t) => {
  const { root, env } = box(t), { h, rust, web } = projects(env);
  const good = rust('good'), other = rust('other'), site = web('site'), shared = file(h('shared', 'keep.txt'), 'keep');
  fs.symlinkSync(h('shared'), path.join(site, 'linked'), 'junction');
  const r = map(env), pick = (...l) => l.map((p) => ({ path: p, kind: p.endsWith('target') ? 'build' : 'deps' }));
  await assert.rejects(D.drop(env, pick(h('shared')), r, quiet), /过期/);
  const one = await D.drop(env, pick(good, site), r, quiet);
  assert.deepEqual(one.done.map((d) => d.path), [good, site]);
  assert.deepEqual([fs.existsSync(good), fs.existsSync(site), fs.existsSync(other), fs.readFileSync(shared, 'utf8'), leftovers(root)], [false, false, true, 'keep', []]);
  assert.deepEqual(J.readLog(env).map((l) => [l.action, l.path]), [['drop', good], ['drop', site]]);
  assert.equal(J.batches(env).length, 0, 'not in the stomach');
  // Changed since the look: it stays.
  file(path.join(other, 'debug', 'new.o'), 'new', new Date());
  assert.match((await D.drop(env, pick(other), r, quiet)).skipped[0][1], /7 天内/);
  const third = rust('third'), again = map(env);
  const held = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${path.join(third, 'release', 'third.exe')}','Open','Read','Read'); & '${process.execPath}' '${path.join(HERE, 'setup', 'die.mjs')}' '${root}' drop '${third}' none; $f.Close()`], { encoding: 'utf8' });
  assert.match(held.stdout, /正在被占用/, held.stderr);
  assert.ok(fs.existsSync(path.join(third, 'CACHEDIR.TAG')));
  // The power goes in the middle: the rest goes at the next start.
  assert.equal(spawnSync(process.execPath, [path.join(HERE, 'setup', 'die.mjs'), root, 'drop', third, 'going']).status, 9);
  assert.ok(!fs.existsSync(third) && leftovers(root).length > 0 && again.done);
  await M.recover(env);
  assert.deepEqual(leftovers(root), []);
});

test('the list of what is still to be deleted cannot be talked into anything else', async (t) => {
  const { env } = box(t), mine = file(path.join(env.home, 'Documents', 'a.txt'));
  fs.mkdirSync(env.jaja, { recursive: true }); fs.writeFileSync(path.join(env.jaja, 'gone.json'), JSON.stringify([path.dirname(mine), env.home, 5, null]));
  await M.recover(env);
  assert.ok(fs.existsSync(mine));
  fs.writeFileSync(path.join(env.jaja, 'moves.json'), '{broken');
  assert.deepEqual(M.moved(env), []);
  assert.match((await M.recover(env))[0], /搬家记录/);
});
