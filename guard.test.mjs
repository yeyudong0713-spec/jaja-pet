// The holes found in the review of 2026-12-26, each as a test. Everything runs in a throw-away sandbox.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as J from './lib.mjs';

function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = J.sandboxEnv(root);
  for (const d of [env.temp, env.claude, env.codex]) fs.mkdirSync(d, { recursive: true });
  return env;
}
function file(p, age, text = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  const at = new Date(Date.now() - age * J.DAY);
  fs.utimesSync(p, at, at);
  return p;
}
const npx = (env, ...p) => path.join(env.local, 'npm-cache', '_npx', ...p);
const all = (env, running = []) => J.deepGroups(env, running).flatMap((g) => g.items.map((i) => ({ ...i, tier: g.rule.tier })));
const item = (env, p, running) => all(env, running).find((i) => J.norm(i.path) === J.norm(p));

test('copies of logins, settings and databases stay, under every rule and whatever is added to the name', (t) => {
  const env = sandbox(t), names = ['auth.json.bak.tmp', 'config.toml.bak.tmp', 'state_5.sqlite.bak.tmp'];
  for (const n of names) file(path.join(env.codex, n), 3);
  file(path.join(env.codex, 'left.json.bak.tmp'), 3);
  J.auto(env, []);
  assert.deepEqual(fs.readdirSync(env.codex).sort(), [...names].sort(), 'only the harmless one is taken');
  for (const n of ['auth.json.bak-20261206', 'auth.json (1)', 'settings.json.old2', 'x.sqlite.20261201', 'id_rsa', 'id_ed25519_work', 'data.mdb', 'work.accdb', 'pass.kdbx', 'home.ovpn', 'putty.ppk', '_netrc', 'mail.pst', 'my.key.bak']) {
    const d = path.join(env.temp, 'f-' + n);
    file(path.join(d, n), 9);
    assert.ok(item(env, d).held, n);
  }
  for (const n of ['id_rsa.pub', 'tokens.js', 'notes.txt', 'package.json.tmp']) assert.equal(J.privateName(n, false), null, n);
  file(path.join(env.temp, 'home-copy', '.ssh', 'known_hosts'), 9);
  assert.ok(item(env, path.join(env.temp, 'home-copy')).held);
});

test('session folders are reached by their own rules only, also for .tmp and .bak files in them', (t) => {
  const env = sandbox(t);
  const kept = [file(path.join(env.claude, 'projects', 'p', 'abc.jsonl.tmp'), 3), file(path.join(env.codex, 'sessions', '2026', 'notes.bak'), 3), file(path.join(env.codex, 'archived_sessions', 'a.tmp'), 90), file(path.join(env.claude, 'file-history', 'x.bak'), 3)];
  assert.deepEqual(all(env).filter((i) => i.tick), []);
  const r = J.eat(env, kept.map((p) => ({ rule: 'temp-files', path: p })), 'deep');
  assert.deepEqual([r.eaten.length, r.skipped.length], [0, 4], 'not even when asked for under another rule');
});

test('a link never leads the cleaner into the user\'s own folders', (t) => {
  const env = sandbox(t), mine = path.join(env.home, 'my-photos'), pic = file(path.join(mine, 'holiday.jpg'), 30);
  fs.symlinkSync(mine, path.join(env.claude, 'debug'), 'junction');
  fs.mkdirSync(path.join(env.local, 'npm-cache'), { recursive: true });
  fs.symlinkSync(mine, npx(env), 'junction');
  fs.symlinkSync(mine, path.join(env.codex, 'cache'), 'junction');
  assert.equal(J.auto(env, []).kind, 'nothing');
  assert.deepEqual(all(env).filter((i) => !i.held), []);
  assert.ok(fs.existsSync(pic));
  // Through a harmless looking link into a protected place.
  const memory = file(path.join(env.claude, 'memory', 'a.md'), 30), way = path.join(env.home, 'way');
  fs.symlinkSync(path.join(env.claude, 'memory'), way, 'junction');
  assert.ok(J.survey(env, path.join(way, 'a.md')).blocked);
  assert.equal(J.eat(env, [{ rule: 'feed', path: path.join(way, 'a.md') }], 'feed').eaten.length, 0);
  assert.ok(fs.existsSync(memory));
});

test('the tool homes may lie on another drive, as long as the folder there still says what it is', (t) => {
  const env = sandbox(t), far = path.join(path.dirname(env.home), 'far');
  for (const [name, taken] of [['codex-home', 1], ['stuff', 0]]) {
    fs.rmSync(env.codex, { recursive: true, force: true });
    file(path.join(far, name, 'log', 'old.log'), 20);
    fs.symlinkSync(path.join(far, name), env.codex, 'junction');
    assert.equal(all(env).filter((i) => i.rule === 'codex-logs' && i.tick).length, taken, name);
    fs.rmdirSync(env.codex);
  }
  const odd = { ...env, temp: path.join(env.home, 'Desktop') };
  file(path.join(odd.temp, 'old.log'), 40);
  assert.deepEqual(all(odd).filter((i) => i.rule === 'temp-old'), [], 'a "temp" setting that points at a normal folder is not believed');
});

test('what looks like the user\'s own work in Temp is shown apart and never ticked', (t) => {
  const env = sandbox(t), at = (...p) => path.join(env.temp, ...p);
  const doc = file(at('thesis.docx'), 8), deep = path.dirname(path.dirname(file(at('unzipped', 'a', 'report.PDF'), 8))), proj = path.dirname(file(at('proj', 'package.json'), 8)), junk = file(at('setup.log'), 8), photo = file(at('IMG_1.jpg'), 8, 'x'.repeat(60_000));
  file(at('icon.png'), 8); file(at('codex-clipboard-1.png'), 8, 'x'.repeat(60_000));
  file(at('proj', 'src', 'x.js'), 8);
  file(at('claude', 'work', 'slides.pptx'), 8);
  for (const p of [doc, photo, deep, proj, at('claude', 'work')]) assert.deepEqual([item(env, p).tier, item(env, p).tick, item(env, p).held], ['ask', false, null], p);
  assert.match(item(env, deep).note, /report\.PDF/);
  assert.deepEqual([item(env, junk).tier, item(env, junk).tick], ['deep', true]);
  const g = J.deepGroups(env, []);
  assert.deepEqual(J.defaultPicks(g).map((n) => g[n - 1].rule.id), ['temp-old']);
  assert.deepEqual(J.scan(env, [], ['deep']).flatMap((x) => x.items.map((i) => path.basename(i.path))), ['codex-clipboard-1.png', 'icon.png', 'setup.log']);
});

test('a folder unpacked a minute ago is new, however old the dates of its files', (t) => {
  const env = sandbox(t), d = path.dirname(file(path.join(env.temp, 'just-unpacked', 'a.txt'), 900));
  assert.equal(item(env, d).held, null, 'the sandbox normally looks at the written dates only');
  delete env.born;
  assert.match(item(env, d).held, /最近/);
});

test('names that look private do not hold a package back when they came with the install; what was written later does', (t) => {
  const env = sandbox(t), mod = (id, ...p) => npx(env, id, 'node_modules', ...p);
  const pkg = (id) => {
    for (const p of [['a', 'test', 'secret.txt'], ['b', 'passwordcheck.tar.gz'], ['c', '.claude', 'settings.local.json'], ['d', 'test', 'cert.pem']]) file(mod(id, ...p), 5);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    file(mod(id, '.package-lock.json'), 5);
  };
  pkg('clean'); pkg('login'); pkg('auth'); pkg('nolock');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2100);
  fs.writeFileSync(mod('login', 'a', 'token.txt'), 'x');
  file(mod('auth', 'a', 'auth.json'), 5);
  fs.rmSync(mod('nolock', '.package-lock.json'));
  file(npx(env, 'outside', 'secret.txt'), 5);
  assert.equal(item(env, npx(env, 'clean')).held, null);
  for (const id of ['login', 'auth', 'nolock', 'outside']) assert.match(item(env, npx(env, id)).held, /不能吃/, id);
});

test('one item that is too big does not stop the small ones; it is reported and left to the user', (t) => {
  const env = sandbox(t);
  for (let i = 0; i <= J.AUTO_MAX_FILES; i++) file(npx(env, 'big', `d${i % 50}`, `${i}.js`), 5, '');
  file(npx(env, 'small', 'a.js'), 5);
  const r = J.auto(env, []);
  assert.deepEqual([r.kind, r.report.eaten.map((e) => path.basename(e.original)), r.big.map((i) => path.basename(i.path))], ['ate', ['small'], ['big']]);
  assert.equal(J.auto(env, []).kind, 'big');
});

test('the size of something that must stay is still told in full', (t) => {
  const env = sandbox(t), d = path.join(env.temp, 'w');
  file(path.join(d, 'a.txt'), 9, 'xx'); file(path.join(d, 'b.key'), 9, 'k'); file(path.join(d, 'z', 'z.bin'), 9, 'x'.repeat(5000));
  assert.deepEqual([item(env, d).bytes, item(env, d).files, !!item(env, d).held], [5003, 3, true]);
});

test('what the user put back is not taken again by itself; a cache that grows back is no longer ticked', (t) => {
  const env = sandbox(t), tool = path.dirname(file(npx(env, 'tool', 'a.js'), 5)), cache = path.join(env.local, 'npm-cache', '_cacache');
  assert.equal(J.auto(env, []).report.eaten.length, 1);
  J.restore(env, J.batches(env)[0].m.batch);
  assert.equal(J.auto(env, []).kind, 'nothing');
  assert.deepEqual([item(env, tool).held, item(env, tool).tick], [null, false]);
  file(path.join(cache, 'content-v2', 'x'), 5);
  assert.equal(item(env, cache).tick, true);
  assert.equal(J.auto(env, []).kind, 'nothing', 'the npm cache is never taken by itself');
  J.eat(env, [{ rule: 'npm-cache', path: cache }], 'deep');
  file(path.join(cache, 'content-v2', 'y'), 5);
  assert.deepEqual([item(env, cache).held, item(env, cache).tick], [null, false]);
  assert.match(item(env, cache).note, /长回来/);
});

test('something used again between the look and the move stays', (t) => {
  const env = sandbox(t), p = file(path.join(env.temp, 'a.log'), 9), items = J.deepGroups(env, []).flatMap(J.edible);
  fs.writeFileSync(p, 'used again');
  const r = J.eat(env, items, 'deep');
  assert.deepEqual([r.eaten.length, r.skipped.length, fs.existsSync(p)], [0, 1, true]);
});

test('records of things that never arrived in the stomach are dropped, the rest stays restorable', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9), b = file(path.join(env.temp, 'b.log'), 9);
  J.eat(env, [{ rule: 'temp-old', path: a }, { rule: 'temp-old', path: b }], 'deep');
  const { dir, m } = J.batches(env)[0], one = m.items.find((i) => i.original === a);
  fs.renameSync(one.stored, a);   // as if the power went before the move
  assert.equal(J.settle(env), 1);
  assert.deepEqual(J.batches(env)[0].m.items.map((i) => i.original), [b]);
  assert.equal(J.restore(env, m.batch).done.length, 1);
  J.eat(env, [{ rule: 'temp-old', path: a }], 'deep');
  const last = J.batches(env).at(-1);
  fs.renameSync(last.m.items[0].stored, a);
  J.settle(env);
  assert.ok(!fs.existsSync(last.dir) && fs.existsSync(dir));
  // The first batch was put back completely; once it is old its empty shell goes as well.
  const first = J.batches(env)[0];
  first.m.created = new Date(Date.now() - 8 * J.DAY).toISOString();
  fs.writeFileSync(path.join(first.dir, 'manifest.json'), JSON.stringify(first.m));
  J.settle(env);
  assert.ok(!fs.existsSync(dir));
});

test('one item of a batch comes back alone, even when old lists on two drives use the same number', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9), b = file(path.join(env.temp, 'b.log'), 9);
  J.eat(env, [{ rule: 'temp-old', path: a }, { rule: 'temp-old', path: b }], 'deep');
  const { m } = J.batches(env)[0];
  assert.deepEqual(J.restore(env, m.batch, 1, b).done, [], 'the number and the place must both fit');
  assert.deepEqual(J.restore(env, m.batch, 1, a).done, [a]);
});

test('two cleaners never write at the same time; a lock left by a crash does not last', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9), lock = path.join(env.jaja, '.busy');
  fs.mkdirSync(env.jaja, { recursive: true });
  fs.writeFileSync(lock, String(process.ppid));
  assert.throws(() => J.eat(env, [{ rule: 'temp-old', path: a }], 'deep'), /等它做完/);
  assert.ok(fs.existsSync(a) && fs.existsSync(lock));
  fs.writeFileSync(lock, '999999999');
  assert.equal(J.eat(env, [{ rule: 'temp-old', path: a }], 'deep').eaten.length, 1);
  assert.ok(!fs.existsSync(lock));
});

// ---------- second review (2026-12-26, by ChatGPT, on the code above) ----------

test('deleting a batch deletes what is on its list, nothing else that lies in its folder', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9), b = file(path.join(env.temp, 'b.log'), 9);
  J.eat(env, [{ rule: 'temp-old', path: a }, { rule: 'temp-old', path: b }], 'deep');
  const { dir, m } = J.batches(env)[0], mine = file(path.join(dir, 'my-notes.txt'), 0);
  J.restore(env, m.batch, 1, a);
  assert.deepEqual(J.digest(env, { only: [m.batch] }), [{ batch: m.batch, bytes: 1 }]);
  assert.ok(fs.existsSync(mine) && fs.existsSync(a));
  assert.equal(J.usedBytes(env), 0);
  J.eat(env, [{ rule: 'temp-old', path: a }], 'deep');
  const last = J.batches(env).at(-1);
  J.digest(env, { only: [last.m.batch] });
  assert.ok(!fs.existsSync(last.dir), 'an ordinary batch leaves nothing behind');
});

test('putting back never replaces a file that appears at the last moment', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9, 'old');
  J.eat(env, [{ rule: 'temp-old', path: a }], 'deep');
  const { m } = J.batches(env)[0], look = fs.lstatSync;
  // Another program writes the file right after JaJa looked whether the name is free.
  t.mock.method(fs, 'lstatSync', (p, ...o) => { try { return look(p, ...o); } catch (e) { if (p === a) { t.mock.restoreAll(); fs.writeFileSync(a, 'new'); } throw e; } });
  const { done } = J.restore(env, m.batch);
  assert.equal(fs.readFileSync(a, 'utf8'), 'new');
  assert.equal(done.length, 1);
  assert.equal(fs.readFileSync(done[0], 'utf8'), 'old');
});

test('something swapped for another thing after it was checked is not moved', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9), b = file(path.join(env.temp, 'b.log'), 9), rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (x, y) => { if (String(y).endsWith('manifest.json') && fs.lstatSync(a).isFile()) { fs.rmSync(a, { force: true }); fs.mkdirSync(a, { recursive: true }); fs.writeFileSync(path.join(a, 'mine.docx'), 'x'); } return rename(x, y); });
  const r = J.eat(env, [{ rule: 'temp-old', path: a }, { rule: 'temp-old', path: b }], 'deep');
  t.mock.restoreAll();
  assert.deepEqual([r.eaten.map((i) => i.original), r.skipped.length, fs.existsSync(path.join(a, 'mine.docx'))], [[b], 1, true]);
});

test('no automatic rule takes a document, and a project is seen at any depth', (t) => {
  const env = sandbox(t);
  file(path.join(env.claude, 'debug', 'report.pdf'), 9); file(npx(env, 'tool', 'report.docx'), 9); file(npx(env, 'tool', 'package.json'), 9); file(npx(env, 'plain', 'package.json'), 9);
  assert.deepEqual(J.auto(env, []).report.eaten.map((e) => path.basename(e.original)), ['plain']);
  assert.match(item(env, npx(env, 'tool')).note, /report\.docx/);
  file(path.join(env.temp, 'backup', 'work', 'game', 'package.json'), 9);
  assert.equal(item(env, path.join(env.temp, 'backup')).tier, 'ask');
  file(path.join(env.temp, 'lib', 'node_modules', 'x', 'package.json'), 9);
  assert.equal(item(env, path.join(env.temp, 'lib')).tick, true);
});

test('a .git pointer inside a package folder always holds it back', (t) => {
  const env = sandbox(t);
  file(npx(env, 'wt', 'node_modules', 'x', '.git'), 9, 'gitdir: C:/work');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  file(npx(env, 'wt', 'node_modules', '.package-lock.json'), 9);
  assert.match(item(env, npx(env, 'wt')).held, /Git/);
});

test('a lock is given up only by its owner, or when nobody has touched it for long', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9), lock = path.join(env.jaja, '.busy'), rename = fs.renameSync;
  // While this one works, its lock is taken over (as after a very long sleep of the computer): it must not remove the other's.
  t.mock.method(fs, 'renameSync', (x, y) => { fs.writeFileSync(lock, 'somebody else'); return rename(x, y); });
  J.eat(env, [{ rule: 'temp-old', path: a }], 'deep');
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(lock, 'utf8'), 'somebody else');
  // Work that goes on keeps its lock fresh.
  fs.rmSync(lock);
  let seen = 0;
  const b = file(path.join(env.temp, 'b.log'), 9), c = file(path.join(env.temp, 'c.log'), 9), old = new Date(Date.now() - 20 * 60_000), look = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (p, ...o) => { if (p === b) fs.utimesSync(lock, old, old); if (p === c) seen = Math.max(seen, look(lock).mtimeMs); return look(p, ...o); });
  J.eat(env, [{ rule: 'temp-old', path: b }, { rule: 'temp-old', path: c }], 'deep');
  t.mock.restoreAll();
  assert.ok(Date.now() - seen < 60_000);
});

// ---------- third review ----------

test('where a drive knows no second names, putting back still never replaces anything', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9, 'old');
  J.eat(env, [{ rule: 'temp-old', path: a }], 'deep');
  let first = true;
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('no links here'), { code: 'EPERM' }); });
  const copy = fs.copyFileSync, rename = fs.renameSync, late = () => { if (first) { first = false; fs.writeFileSync(a, 'new'); } };
  t.mock.method(fs, 'copyFileSync', (...x) => { late(); return copy(...x); });
  t.mock.method(fs, 'renameSync', (x, y) => { if (y === a) late(); return rename(x, y); });
  const { done } = J.restore(env, J.batches(env)[0].m.batch);
  t.mock.restoreAll();
  assert.deepEqual([fs.readFileSync(a, 'utf8'), fs.readFileSync(done[0], 'utf8')], ['new', 'old']);
});

test('of two that find the same dead lock only one takes it over', (t) => {
  const env = sandbox(t), a = file(path.join(env.temp, 'a.log'), 9), lock = path.join(env.jaja, '.busy'), look = fs.statSync;
  fs.mkdirSync(env.jaja, { recursive: true });
  fs.writeFileSync(lock, '999999999');
  // The other one is quicker: right after we saw the dead lock, its own stands there.
  let once = true;
  const kill = process.kill;
  t.mock.method(process, 'kill', (pid, sig) => { if (once && pid === 999999999) { once = false; try { return kill(pid, sig); } finally { fs.writeFileSync(lock, String(process.ppid)); } } return kill(pid, sig); });
  assert.throws(() => J.eat(env, [{ rule: 'temp-old', path: a }], 'deep'), /等它做完/);
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(lock, 'utf8'), String(process.ppid));
  assert.ok(fs.existsSync(a) && look(lock).isFile());
});

test('what waited long for its turn is looked at again, all the way down', (t) => {
  const env = sandbox(t), a = path.join(env.temp, 'a'), b = file(path.join(env.temp, 'b.log'), 9), look = fs.lstatSync;
  file(path.join(a, 'sub', 'x.log'), 9);
  let once = true;
  t.mock.method(fs, 'lstatSync', (p, ...o) => { if (p === b && once) { once = false; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 350); file(path.join(a, 'sub', 'letter.docx'), 9); } return look(p, ...o); });
  const r = J.eat(env, [{ rule: 'temp-old', path: a }, { rule: 'temp-old', path: b }], 'deep');
  t.mock.restoreAll();
  assert.deepEqual([r.eaten.map((i) => i.original), fs.existsSync(path.join(a, 'sub', 'letter.docx'))], [[b], true]);
});

test('each package folder is judged by its own install', (t) => {
  const env = sandbox(t), pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
  file(npx(env, 'b-old', 'node_modules', '.package-lock.json'), 5);
  pause(); pause();
  file(npx(env, 'b-old', 'node_modules', 'x', 'my-token.txt'), 5);
  file(npx(env, 'a-new', 'node_modules', 'x', 'secret.txt'), 5);
  file(npx(env, 'a-new', 'node_modules', '.package-lock.json'), 5);
  assert.match(J.survey(env, npx(env)).blocked[0], /my-token/);
});

// ---------- caches and Temp moved to a bigger drive ----------

test('a cache moved to a bigger drive is still looked after, under its own name only', (t) => {
  const env = sandbox(t), far = path.join(path.dirname(env.home), 'far');
  for (const [name, seen] of [['npm-cache', true], ['stuff', false]]) {
    file(path.join(far, name, '_npx', 'abc', 'x.js'), 20);
    fs.symlinkSync(path.join(far, name), path.join(env.local, 'npm-cache'), 'junction');
    const found = all(env).filter((i) => i.rule === 'npx');
    assert.equal(found.length, seen ? 1 : 0, name);
    if (seen) {
      const r = J.eat(env, found, 'auto');
      assert.equal(r.eaten.length, 1);
      assert.ok(!fs.existsSync(path.join(far, name, '_npx', 'abc')));
      J.restore(env, J.batches(env)[0].m.batch);
      assert.ok(fs.existsSync(path.join(far, name, '_npx', 'abc', 'x.js')));
    }
    fs.rmdirSync(path.join(env.local, 'npm-cache'));
  }
  // Only for caches: a tool's own folder that leads elsewhere is still somebody else's.
  file(path.join(far, 'debug', 'x.log'), 20);
  fs.symlinkSync(path.join(far, 'debug'), path.join(env.claude, 'debug'), 'junction');
  assert.equal(all(env).filter((i) => i.rule === 'claude-scratch').length, 0);
});

test('when Temp was moved, what is left in the old one is found as well', (t) => {
  const env = sandbox(t), old = env.temp;
  env.temp = path.join(path.dirname(env.home), 'big', 'Temp');
  env.oldTemp = old;
  const a = file(path.join(env.temp, 'a.log'), 9), b = file(path.join(old, 'b.log'), 9), c = file(path.join(old, 'claude', 's', 'c.log'), 9);
  const got = all(env).filter((i) => i.tick).map((i) => i.path);
  assert.ok(got.includes(a) && got.includes(b) && got.some((p) => c.startsWith(p)), got.join());
  assert.ok(J.survey(env, old).blocked && J.survey(env, env.temp).blocked, 'the Temp folders themselves never go');
});
