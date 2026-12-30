// Everything runs inside a temporary sandbox shaped like a real home folder. No real data is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as J from './lib.mjs';

function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return J.sandboxEnv(root);
}
function file(p, bytes, ageDays) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x'.repeat(bytes));
  const at = new Date(Date.now() - ageDays * J.DAY);
  fs.utimesSync(p, at, at);
}
const npx = (env, ...p) => path.join(env.local, 'npm-cache', '_npx', ...p);
const group = (groups, id) => groups.find((g) => g.rule.id === id);
const ate = (r) => {
  assert.equal(r.kind, 'ate');
  return r.report;
};

test('auto eats old npx and restore puts it back', (t) => {
  const env = sandbox(t);
  const old = npx(env, 'abc123');
  file(path.join(old, 'node_modules', 'tool', 'index.js'), 1000, 3);
  const report = ate(J.auto(env, []));
  assert.equal(report.eaten.length, 1);
  assert(!fs.existsSync(old) && fs.existsSync(report.eaten[0].stored));
  const { done, problems } = J.restore(env, J.batches(env)[0].m.batch);
  assert.deepEqual([done, problems], [[old], []]);
  assert(fs.existsSync(path.join(old, 'node_modules', 'tool', 'index.js')));
  assert.equal(J.usedBytes(env), 0);
});

test('dry run and scan move nothing', (t) => {
  const env = sandbox(t);
  file(npx(env, 'old', 'a.js'), 10, 3);
  assert.equal(J.auto(env, [], { dryRun: true }).kind, 'dry');
  J.deepGroups(env, []);
  assert(fs.existsSync(npx(env, 'old', 'a.js')) && !fs.existsSync(env.jaja));
});

test('recent and in-use items stay', (t) => {
  const env = sandbox(t);
  file(npx(env, 'fresh', 'a.js'), 10, 0);
  file(npx(env, 'running', 'a.js'), 10, 5);
  const g = group(J.scan(env, [`node.exe | | node ${J.norm(npx(env, 'running'))}\\node_modules\\x.js`], ['auto']), 'npx');
  assert.equal(J.edible(g).length, 0);
  assert(g.items.some((i) => i.held.includes('最近')) && g.items.some((i) => i.held.includes('正在用')));
});

test('the npm cache goes whole or not at all, and never while npm runs', (t) => {
  const env = sandbox(t);
  const cache = path.join(env.local, 'npm-cache', '_cacache');
  file(path.join(cache, 'content-v2', 'ab', 'x'), 100, 5);
  file(path.join(cache, 'index-v5', 'cd', 'y'), 10, 0);
  let g = group(J.scan(env, [], ['deep']), 'npm-cache');
  assert.deepEqual(g.items.map((i) => i.path), [cache]);
  assert(g.items[0].held.includes('最近'));
  file(path.join(cache, 'index-v5', 'cd', 'y'), 10, 5);
  g = group(J.scan(env, ['node.exe | | node c:\\x\\npm-cli.js install'], ['deep']), 'npm-cache');
  assert(g.items[0].held.includes('npm'));
  assert.equal(group(J.scan(env, [], ['deep']), 'npm-cache').items[0].held, null);
});

test("a running session's empty folder stays", (t) => {
  const env = sandbox(t);
  const id = 'a987bd49-6d26-4469-b379-101c7473fc06';
  const live = path.join(env.claude, 'session-env', id);
  const old = path.join(env.claude, 'session-env', '0ld0ld00-0000-0000-0000-000000000000');
  fs.mkdirSync(live, { recursive: true });
  fs.mkdirSync(old);
  const g = group(J.scan(env, [`claude.exe | x | claude --resume=${id}`], ['auto'], Date.now() + 3 * J.DAY), 'claude-scratch');
  assert(g.items.find((i) => i.path === live).held.includes('正在用'));
  assert.equal(g.items.find((i) => i.path === old).held, null);
  assert(group(J.scan(env, [], ['auto']), 'claude-scratch').items.every((i) => i.held.includes('最近')));
});

test('forbidden content keeps the whole folder', (t) => {
  const env = sandbox(t);
  for (const bad of ['.git', 'auth.json', 'state.sqlite', '.env.local', 'server.pem', 'my-token.txt', 'settings.local.json']) {
    file(npx(env, `with-${bad}`, 'deep', bad), 10, 5);
    file(npx(env, `with-${bad}`, 'a.js'), 10, 5);
  }
  file(npx(env, 'fine', 'tokens.js'), 10, 5);
  const report = ate(J.auto(env, []));
  assert.deepEqual(report.eaten.map((s) => s.original), [npx(env, 'fine')]);
  assert.equal(fs.readdirSync(npx(env)).length, 7);
});

test('links and junctions are never followed or eaten', (t) => {
  const env = sandbox(t);
  const outside = path.join(env.home, 'Documents');
  file(path.join(outside, 'thesis.docx'), 10, 5);
  file(npx(env, 'linked', 'a.js'), 10, 5);
  fs.symlinkSync(outside, npx(env, 'linked', 'docs'), 'junction');
  fs.symlinkSync(outside, npx(env, 'direct'), 'junction');
  assert.equal(J.auto(env, []).kind, 'nothing');
  assert(fs.existsSync(path.join(outside, 'thesis.docx')));
});

test('memory, plugins and running sessions are never eaten', (t) => {
  const env = sandbox(t);
  const session = path.join(env.claude, 'projects', 'p', 's1.jsonl');
  const kept = [
    path.join(env.claude, 'projects', 'p', 'memory', 'old.md'),
    path.join(env.codex, 'plugins', 'x', 'download.tmp'),
    path.join(env.claude, 'skills', 's', 'x.bak'),
    path.join(env.claude, 'sessions', '1.tmp'),
  ];
  for (const p of [session, ...kept]) file(p, 10, 90);
  const ok = J.deepGroups(env, []).flatMap(J.edible).map((i) => i.path);
  assert.deepEqual(ok, [session]);
});

test('backups of credentials, config and databases are never eaten as temp files', (t) => {
  const env = sandbox(t);
  for (const n of ['auth.json.bak', 'config.toml.bak', 'settings.json.tmp', 'state.sqlite.bak.tmp~']) file(path.join(env.codex, 'x', n), 10, 90);
  file(path.join(env.codex, 'x', 'page.html.tmp'), 10, 90);
  assert.deepEqual(J.edible(group(J.deepGroups(env, []), 'temp-files')).map((i) => path.basename(i.path)), ['page.html.tmp']);
});

test('session history is never automatic and unticked in the thorough list', (t) => {
  const env = sandbox(t);
  const old = path.join(env.codex, 'sessions', '2026', 'old.jsonl');
  file(old, 10, 90);
  file(path.join(env.codex, 'cache', 'c.bin'), 10, 5);
  assert.equal(J.auto(env, []).kind, 'nothing');
  const groups = J.deepGroups(env, []);
  const picks = J.defaultPicks(groups);
  assert.deepEqual(picks.map((n) => groups[n - 1].rule.id), ['codex-cache']);
  assert.equal(J.eat(env, picks.flatMap((n) => J.edible(groups[n - 1])), 'deep').eaten.length, 1);
  assert(fs.existsSync(old));
});

test('big automatic batches wait for confirmation', (t) => {
  const env = sandbox(t);
  for (let i = 0; i <= J.AUTO_MAX_FILES; i++) file(npx(env, 'many', `${i}.js`), 1, 3);
  assert.equal(J.auto(env, []).kind, 'big');
  assert(fs.existsSync(npx(env, 'many')));
  ate(J.auto(env, [], { bigOk: true }));
  assert(!fs.existsSync(npx(env, 'many')));
});

test('something forbidden that appears after the scan stops the move', (t) => {
  const env = sandbox(t);
  file(npx(env, 'tool', 'a.js'), 10, 3);
  const items = J.scan(env, [], ['auto']).flatMap(J.edible);
  file(npx(env, 'tool', 'auth.json'), 10, 0);
  const report = J.eat(env, items, 'auto');
  assert.deepEqual([report.eaten.length, report.skipped.length], [0, 1]);
  assert(fs.existsSync(npx(env, 'tool', 'auth.json')));
});

test('an item that cannot be moved stays, with no trace in the stomach', (t) => {
  const env = sandbox(t);
  file(npx(env, 'gone', 'a.js'), 10, 3);
  const items = J.scan(env, [], ['auto']).flatMap(J.edible);
  fs.rmSync(npx(env, 'gone'), { recursive: true });
  const report = J.eat(env, items, 'auto');
  assert.deepEqual([report.eaten.length, report.skipped.length, J.batches(env).length], [0, 1, 0]);
});

test('restore never overwrites something new', (t) => {
  const env = sandbox(t);
  file(npx(env, 'tool', 'a.js'), 10, 3);
  ate(J.auto(env, []));
  file(npx(env, 'tool', 'new.js'), 10, 0);
  const { done } = J.restore(env, J.batches(env)[0].m.batch);
  assert.equal(path.basename(done[0]), 'tool (JaJa 恢复 1)');
  assert(fs.existsSync(npx(env, 'tool', 'new.js')));
});

test('cleaning never deletes; digest takes only batches older than seven days', (t) => {
  const env = sandbox(t);
  file(npx(env, 'one', 'a.js'), 10, 3);
  ate(J.auto(env, []));
  const { dir, m } = J.batches(env)[0];
  m.created = new Date(Date.now() - 8 * J.DAY).toISOString();
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  file(npx(env, 'two', 'a.js'), 10, 3);
  ate(J.auto(env, []));
  assert.equal(J.batches(env).length, 2, 'an old batch survives a new cleanup');
  assert.deepEqual(J.digest(env).map((d) => d.batch), [m.batch]);
  assert.equal(J.batches(env).length, 1);
});

test('files the user fed: digest leaves them unless asked for them', (t) => {
  const env = sandbox(t);
  const doc = path.join(env.home, 'Desktop', 'Lab.pdf');
  file(doc, 10, 0);
  J.eat(env, [{ rule: 'feed', path: doc, bytes: 10, files: 1 }], 'feed');
  const now = Date.now() + 8 * J.DAY;
  assert.deepEqual(J.digest(env, { now }), []);
  assert.equal(J.batches(env).length, 1);
  assert.equal(J.digest(env, { now, fed: true }).length, 1);
});

test('protected places are never candidates', (t) => {
  const env = sandbox(t);
  for (const p of [env.claude, env.home, path.join(env.jaja, 'stomach'), 'C:\\', 'C:\\Windows\\Temp', 'K:\\.jaja-stomach\\x']) {
    assert(J.survey(env, p).blocked, p);
  }
});

test('the running-program list can be read on this PC', { skip: process.platform !== 'win32' }, () => {
  const lines = J.runningNow();
  assert(lines.some((l) => l.startsWith('node.exe | ') && l.includes('test.mjs')), 'finds this very test');
});

test('a sandbox does not care what runs outside of it', () => {
  const ask = (box) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', "import('./lib.mjs').then((J) => console.log(JSON.stringify(J.runningNow())))"], { cwd: import.meta.dirname, env: { ...process.env, ...(box ? { JAJA_SANDBOX: box } : {}) }, encoding: 'utf8', windowsHide: true }).stdout);
  assert.ok(ask(null).length > 10); assert.deepEqual(ask('Q:\\no\\such\\box'), []);
});

test('the npx that started us does not count as a running npm, any other one does', () => {
  const p = (Id, Parent, At, CommandLine) => ({ Id, Parent, At, CommandLine }), of = (l, pid) => [...J.waitingForUs(l, pid)];
  const npx = p(10, 1, 100, '"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\nodejs\\\\node_modules\\npm\\bin\\npx-cli.js" https://x/jaja.tgz page'), cmd = p(11, 10, 101, 'C:\\Windows\\system32\\cmd.exe /d /s /c jaja page');
  const us = p(12, 11, 102, 'node C:\\c\\_npx\\ab\\node_modules\\jaja-pet\\jaja.mjs page'), helper = p(13, 12, 103, 'node C:\\c\\_npx\\ab\\node_modules\\jaja-pet\\pet\\chore.mjs chore');
  const other = p(20, 1, 90, 'node C:\\npm\\bin\\npx-cli.js cowsay'), install = p(21, 1, 90, 'node C:\\npm\\bin\\npm-cli.js install');
  assert.deepEqual(of([npx, cmd, us, helper, other, install], 12), [10]); assert.deepEqual(of([npx, cmd, us, helper, other, install], 13), [10], 'also for what we start ourselves');
  assert.deepEqual(of([{ ...npx, CommandLine: 'node C:/npm/bin/npm-cli.js exec --yes jaja' }, cmd, us], 12), [10]);
  assert.deepEqual(of([{ ...npx, CommandLine: 'node C:/npm/bin/npm-cli.js install' }, cmd, us], 12), [], 'an installation that calls us is still at work');
  assert.deepEqual(of([{ ...npx, At: 500 }, cmd, us], 12), [], 'a number that was given away again'); assert.deepEqual(of([us], 12), []); assert.deepEqual(of([], 12), []); assert.deepEqual(of([p(5, 5, 1, 'npx-cli.js')], 5), []);
});

test('inside a packaged app, whose AppData is a private copy, nothing is moved at all', (t) => {
  const env = sandbox(t);
  env.jaja = path.join(env.local, 'JaJa'); env.stomach = null;
  const p = path.join(env.home, 'Desktop', 'a.txt');
  file(p, 5, 0);
  // Windows would answer for the copy: stand in for it with a folder that has it all.
  const real = fs.mkdirSync;
  t.mock.method(fs, 'mkdirSync', (dir, o) => { if (String(dir).includes('.probe-')) real(path.join(env.local, 'Packages', 'App_x', 'LocalCache', 'Local', path.relative(env.local, String(dir))), { recursive: true }); return real(dir, o); });
  assert.throws(() => J.eat(env, [{ path: p, rule: 'feed' }], 'feed'), /没有动/);
  assert.ok(fs.existsSync(p));
  t.mock.restoreAll();
  fs.rmSync(path.join(env.local, 'Packages'), { recursive: true });
  assert.equal(J.eat(env, [{ path: p, rule: 'feed' }], 'feed').eaten.length, 1);
});

test('old leftovers of any program: found when old enough, the AI folders and secrets inside stay with their own rules', (t) => {
  const env = sandbox(t), tmp = (...p) => path.join(env.temp, ...p);
  file(tmp('odis_download_dest', 'big.bin'), 500, 30);
  file(tmp('fresh-installer', 'a.bin'), 10, 1);
  file(tmp('app', 'token-store.json'), 10, 30);
  file(tmp('claude', 'x', 'a.txt'), 10, 30);
  file(tmp('jaja-test', 'a.txt'), 10, 30);
  file(path.join(env.local, 'CrashDumps', 'a.exe.1.dmp'), 10, 5);
  file(path.join(env.local, 'pip', 'cache', 'http-v2', 'x'), 10, 5);
  file(path.join(env.home, '.cargo', 'registry', 'cache', 'x.crate'), 10, 5);
  file(path.join(env.home, '.cargo', 'credentials.toml'), 10, 50);
  file(path.join(env.home, 'Downloads', 'setup.exe'), 10, 50);
  file(path.join(env.home, 'Downloads', 'photo.jpg'), 10, 50);
  const names = (groups, id) => J.edible(group(groups, id)).map((i) => path.basename(i.path));
  let g = J.deepGroups(env, []);
  assert.deepEqual(names(g, 'temp-old'), ['odis_download_dest']);
  assert.ok(group(g, 'temp-old').items.find((i) => i.path.endsWith('app')).held.includes('凭据'));
  assert.deepEqual([names(g, 'crash-dumps'), names(g, 'pip-cache'), names(g, 'cargo-cache'), names(g, 'old-installers')], [['a.exe.1.dmp'], ['cache'], ['cache'], ['setup.exe']]);
  const picked = J.defaultPicks(g).map((n) => g[n - 1].rule.id);
  assert.ok(picked.includes('temp-old') && !picked.includes('old-installers') && !picked.includes('claude-sessions'));
  g = J.deepGroups(env, ['cargo.exe | c:\\cargo.exe | cargo build', 'python.exe | | python -m pip install x', `a.exe | ${J.norm(tmp('odis_download_dest'))}\\a.exe | `]);
  assert.deepEqual([names(g, 'temp-old'), names(g, 'pip-cache'), names(g, 'cargo-cache')], [[], [], []]);
  assert.equal(J.auto(env, [], { dryRun: true }).kind, 'nothing', 'none of these is ever taken without asking');
});

test('a big batch: every item is written down, what is locked or gone is reported, single items come back', (t) => {
  const env = sandbox(t), items = [];
  for (let i = 0; i < 130; i++) { const p = path.join(env.temp, `f${i}.tmp.js`); file(p, 3, 9); items.push({ rule: 'temp-old', path: p }); }
  items.splice(70, 0, { rule: 'temp-old', path: path.join(env.temp, 'gone.js') });
  const r = J.eat(env, items, 'deep');
  assert.equal(r.eaten.length, 130);
  assert.deepEqual(r.skipped.map(([p]) => path.basename(p)), ['gone.js']);
  const { m } = J.batches(env)[0];
  assert.equal(m.items.length, 130);
  assert.equal(new Set(m.items.map((i) => i.n)).size, 130);
  assert.ok(m.items.every((i) => fs.existsSync(i.stored) && !fs.existsSync(i.original)));
  assert.equal(J.restore(env, m.batch, m.items[5].n).done.length, 1);
  assert.equal(J.usedBytes(env), 129 * 3);
  assert.equal(J.restore(env, m.batch).done.length, 129);
  assert.equal(J.usedBytes(env), 0);
});

test('only the batches the user picked are deleted, however young; the others stay', (t) => {
  const env = sandbox(t), one = path.join(env.temp, 'a.txt'), two = path.join(env.temp, 'b.txt');
  file(one, 5, 1); file(two, 7, 1);
  J.eat(env, [{ rule: 'feed', path: one }], 'feed');
  const first = J.batches(env)[0].m.batch;
  J.eat(env, [{ rule: 'temp-old', path: two }], 'deep');
  assert.deepEqual(J.digest(env), [], 'nothing is old enough by itself');
  assert.deepEqual(J.digest(env, { only: [first] }), [{ batch: first, bytes: 5 }]);
  assert.deepEqual(J.batches(env).map((b) => b.m.source), ['deep']);
});

test('a picture with "secret" in its name is no secret; a data file is', () => {
  assert.equal(J.forbiddenName('end-real-secret-santa.png', false), null);
  assert.equal(J.forbiddenName('Password-Song.mp3', false), null);
  for (const n of ['client_secret.json', 'tokens.txt', 'password', 'my-password.docx', 'secret.png.key']) assert.ok(J.forbiddenName(n, false), n);
});

test('the log and the stomach are read again as soon as anything changed, also by another program', (t) => {
  const env = sandbox(t), a = path.join(env.temp, 'a.txt');
  file(a, 5, 9);
  assert.deepEqual([J.readLog(env).length, J.batches(env).length], [0, 0]);
  J.eat(env, [{ rule: 'temp-old', path: a }], 'deep');
  assert.deepEqual([J.readLog(env).length, J.batches(env).length, J.usedBytes(env)], [1, 1, 5]);
  const { dir, m } = J.batches(env)[0], other = structuredClone(m);
  other.items[0].bytes = 4321;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(other));
  assert.equal(J.usedBytes(env), 4321);
  J.restore(env, m.batch);
  assert.deepEqual([J.readLog(env).length, J.usedBytes(env)], [2, 0]);
});

test('short names of folders (C:\\PROGRA~1) are spelled out, links are not followed, and a program is found under either name', (t) => {
  assert.deepEqual([J.long('K:\\a b\\c'), J.long(null), J.long(undefined), J.long('C:\\nope~1\\x')], ['K:\\a b\\c', null, undefined, 'C:\\nope~1\\x']);
  assert.equal(J.spelled('node.exe | nothing ~1 here'), 'node.exe | nothing ~1 here');
  const root = path.dirname(sandbox(t).home), link = path.join(root, 'link~1'); fs.mkdirSync(path.join(root, 'real one', 'x'), { recursive: true }); fs.symlinkSync(path.join(root, 'real one'), link, 'junction');
  assert.equal(J.long(path.join(link, 'x')), path.join(link, 'x'), 'a link stays the link it is');
  if (J.real('C:\\PROGRA~1') === 'C:\\PROGRA~1') return t.diagnostic('this Windows gives no short names');
  assert.equal(J.long('C:\\PROGRA~1\\Common Files\\nope'), 'C:\\Program Files\\Common Files\\nope');
  assert.equal(J.spelled('x.exe | "C:\\PROGRA~1\\a.exe" C:\\PROGRA~1\\b c'), 'x.exe | "C:\\PROGRA~1\\a.exe" C:\\PROGRA~1\\b c | x.exe | "C:\\Program Files\\a.exe" C:\\Program Files\\b c');
});
