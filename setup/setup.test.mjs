// The whole life of an installed copy, in a throw-away folder: JAJA_SETUP_TEST keeps every step away from the user's own menu, list of apps and pet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as B from './build.mjs';
import { unpng } from '../pet/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE), SYS = path.join(process.env.SystemRoot, 'System32');
const PS = path.join(SYS, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, f, ms = 40_000) { for (const end = Date.now() + ms; Date.now() < end; await wait(150)) { const r = f(); if (r) return r; } assert.fail('waited too long: ' + what); }
const ps = (cmd, env) => spawnSync(PS, ['-NoProfile', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${cmd}`], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } }).stdout.trim();
const tmp = (t) => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-setup-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 })); return d; };

test('the package holds every file the program asks for, and no tests or tools', () => {
  const files = new Map(B.program().map(([from, to]) => [to, from])), names = [...files.keys()];
  assert.ok(!names.some((n) => /test\.mjs|look\.mjs|\.md$|setup|\/\.git/.test(n)), names.join(' '));
  assert.ok(files.has('jaja-node/LICENSE'));
  for (const [to, from] of files) {
    if (!to.endsWith('.mjs') || to.includes('/model/')) continue;
    const text = fs.readFileSync(from, 'utf8');
    for (const m of text.matchAll(/(?:from |import\(|fetch\()'(\.[^']+)'/g)) assert.ok(files.has(path.posix.join(path.posix.dirname(to), m[1])), `${to} needs ${m[1]}`);
    if (to.includes('/pet/')) for (const m of text.matchAll(/(?:HERE, |\[)'([\w-]+\.(?:mjs|cs|html|css|js|png))'/g)) assert.ok(names.some((n) => n.endsWith('/' + m[1])), `${to} names ${m[1]}`);
  }
  for (const n of ['host.cs', 'link.cs', 'icon.png', 'model/u2netp.onnx', 'model/ort-wasm-simd-threaded.wasm', 'model/LICENSES.txt']) assert.ok(files.has('jaja-node/pet/' + n), n);
});

test('the start file is plain ASCII, setup.ps1 has its BOM, and the icon opens', () => {
  for (const s of [B.START, B.ONCE_START]) assert.match(s, /^[\r\n\x20-\x7e]+$/);
  assert.deepEqual([...fs.readFileSync(path.join(HERE, 'setup.ps1')).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const i = B.ico(fs.readFileSync(path.join(ROOT, 'pet', 'icon.png'))), n = i.readUInt16LE(4);
  assert.equal(n, 5);
  for (let k = 0; k < n; k++) { const o = 6 + 16 * k, p = unpng(i.subarray(i.readUInt32LE(o + 12), i.readUInt32LE(o + 12) + i.readUInt32LE(o + 8))); assert.equal(p.w & 255, i[o]); assert.ok(p.px.some((v) => v), 'not empty'); }
});

test('Windows itself unpacks the zip, Chinese names included', (t) => {
  const d = tmp(t), big = Buffer.from('小宠物 '.repeat(20_000));
  fs.writeFileSync(path.join(d, 'a.zip'), B.zip([['安装小宠物.cmd', Buffer.from('hi')], ['files/深/b.txt', big], ['empty', Buffer.alloc(0)]]));
  ps(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${d}\\a.zip', '${d}\\out')`);
  assert.equal(fs.readFileSync(path.join(d, 'out', '安装小宠物.cmd'), 'utf8'), 'hi');
  assert.ok(fs.readFileSync(path.join(d, 'out', 'files', '深', 'b.txt')).equals(big));
  assert.equal(fs.statSync(path.join(d, 'out', 'empty')).size, 0);
});

test('install, run, update while it runs, refuse a broken package, uninstall', { timeout: 170_000 }, async (t) => {
  const d = tmp(t), pack = path.join(d, '下载 & 解压'), me = path.join(d, '我'), box = path.join(d, 'box'), home = path.join(me, 'JaJa 小宠物'), node = path.join(home, 'node', 'node.exe');
  fs.mkdirSync(me); fs.mkdirSync(box);
  // No Node on this "computer": only Windows' own folders are on the PATH.
  const env = { ...process.env, JAJA_SETUP_TEST: me, JAJA_SANDBOX: box, JAJA_LANG: 'en', NODE_OPTIONS: '', Path: `${SYS};${path.dirname(SYS)};${path.dirname(PS)}` };
  for (const k of Object.keys(env)) if (k !== 'Path' && k.toLowerCase() === 'path') delete env[k];
  const key = 'HKCU:\\Software\\JaJaSetupTest';
  t.after(() => ps(`if (Test-Path ${key}) { Remove-Item ${key} -Recurse }`));
  B.build(pack, { zipped: false });
  // As if it came from the internet.
  for (const f of [B.INSTALL, 'files/setup.mjs', 'files/setup.ps1', 'files/files.json', 'files/node/node.exe', 'files/jaja-node/pet/host.ps1']) fs.writeFileSync(path.join(pack, f) + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n');
  const install = (what = B.INSTALL, seen = () => {}) => new Promise((done) => { const c = spawn(path.join(SYS, 'cmd.exe'), ['/d', '/s', '/c', `""${path.join(pack, what)}" < nul"`], { env, windowsHide: true, windowsVerbatimArguments: true }); let out = ''; c.stdout.on('data', (b) => { out += b; seen(out); }); c.stderr.on('data', (b) => { out += b; }); c.on('close', (code) => done({ code, out })); });

  // Without installing: the page opens, and when it is closed everything is over and nothing was installed.
  let shut = null;
  const once = await install(B.ONCE, (out) => { const m = /"url":"(http:[^#]+)#k=(\w+)/.exec(out); if (m) shut ??= (async () => { const ask = (n) => fetch(m[1] + 'api/' + n, { method: 'POST', headers: { 'x-jaja': m[2] }, body: '{}' }); const s = (await (await ask('state')).json()).ok; await ask('bye'); return s.page; })(); });
  assert.equal(once.code, 0, once.out); assert.equal(await shut, true); assert.deepEqual(fs.readdirSync(me), []);

  // The first time in English ...
  const first = await install();
  assert.equal(first.code, 0, first.out); assert.match(first.out, /Installed\. The pet will be on your screen/); assert.doesNotMatch(first.out, /[\u3400-\u9fff]/);
  const list = JSON.parse(fs.readFileSync(path.join(home, 'files.json'), 'utf8'));
  for (const f of list.files) assert.equal(fs.statSync(path.join(home, f.p)).size, f.size, f.p);
  assert.throws(() => fs.readFileSync(path.join(home, 'jaja-node/pet/host.ps1:Zone.Identifier')), 'no "from the internet" mark on the installed files');
  assert.deepEqual(fs.readdirSync(me).sort(), ['JaJa 小宠物', 'menu'], 'no half-done folders');
  const menu = path.join(me, 'menu'), english = path.join(menu, 'JaJa.lnk'), link = path.join(menu, 'JaJa 小宠物.lnk'), named = () => ps(`(Get-ItemProperty ${key}\\JaJa).DisplayName`);
  assert.deepEqual(fs.readdirSync(menu).sort(), ['JaJa Make room.lnk', 'JaJa.lnk']);
  { const b = fs.readFileSync(path.join(menu, 'JaJa Make room.lnk')); for (const s of [node, path.join(home, 'jaja-node', 'jaja.mjs') + '" page']) assert.ok(b.includes(Buffer.from(s, 'utf16le')), s); }
  assert.ok(fs.readFileSync(english).includes(Buffer.from(path.join(home, 'jaja-node', 'pet', 'host.ps1'), 'utf16le')), 'the shortcut keeps Chinese folder names');
  const app = JSON.parse(ps(`Get-ItemProperty ${key}\\JaJa | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString,EstimatedSize | ConvertTo-Json`));
  assert.equal(app.DisplayName, 'JaJa'); assert.equal(app.DisplayVersion, B.VERSION); assert.equal(app.InstallLocation, home); assert.ok(app.EstimatedSize > 50_000);

  const pets = [];
  const run = async () => {
    const p = spawn(PS, ['-NoProfile', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-WindowStyle', 'Hidden', '-File', path.join(home, 'jaja-node', 'pet', 'host.ps1')], { env, cwd: d, stdio: 'ignore' });
    p.on('exit', () => { p.gone = true; }); pets.push(p);
    const pic = path.join(box, `shot${pets.length}.png`);
    await wait(1500); fs.writeFileSync(path.join(box, 'do.txt'), `shot ${pic}\n`);
    await until('a picture of the pet', () => { if (fs.existsSync(path.join(box, 'errors.txt'))) assert.fail(fs.readFileSync(path.join(box, 'errors.txt'), 'utf8')); return fs.existsSync(pic) && fs.statSync(pic).size > 0; });
    return p;
  };
  t.after(() => { for (const p of pets) if (!p.gone) p.kill(); });
  const one = await run();
  assert.ok(ps(`(Get-CimInstance Win32_Process -Filter "ParentProcessId=${one.pid}").ExecutablePath`).includes(node), 'the pet runs on the Node it brought along');

  // ... and from here on in Chinese. A second installation closes the running pet by itself and leaves nothing of the old one behind.
  env.JAJA_LANG = 'zh';
  const again = await install();
  assert.equal(again.code, 0, again.out); assert.match(again.out, /装好了/);
  assert.deepEqual(fs.readdirSync(menu).sort(), ['JaJa 小宠物.lnk', 'JaJa 腾地方.lnk'], 'one entry, not one for each language'); assert.equal(named(), 'JaJa 小宠物');
  await until('the old pet to be gone', () => one.gone, 5000);
  assert.deepEqual(fs.readdirSync(me).sort(), ['JaJa 小宠物', 'menu']);

  // A damaged package changes nothing.
  const lib = path.join(pack, 'files', 'jaja-node', 'lib.mjs'), good = fs.readFileSync(lib);
  fs.appendFileSync(lib, '\n// x');
  const bad = await install();
  assert.equal(bad.code, 1); assert.match(bad.out, /坏了/);
  assert.ok(fs.readFileSync(path.join(home, 'jaja-node', 'lib.mjs')).equals(good));
  assert.deepEqual(fs.readdirSync(me).sort(), ['JaJa 小宠物', 'menu']);

  // A new version that fails only after it has been put in place: the old one comes back.
  fs.writeFileSync(lib, good);
  const at = path.join(pack, 'files', 'setup.ps1'), fine = fs.readFileSync(at), broken = Buffer.from(fine.toString().replace("if ($Do -eq 'add') {", "if ($Do -eq 'add') { throw 'planned failure'"));
  const listAt = path.join(pack, 'files', 'files.json'), news = JSON.parse(fs.readFileSync(listAt, 'utf8')), row = news.files.find((f) => f.p === 'setup.ps1');
  row.size = broken.length; row.sha = crypto.createHash('sha256').update(broken).digest('hex'); news.version = '9.0.0';
  fs.writeFileSync(at, broken); fs.writeFileSync(listAt, JSON.stringify(news));
  const late = await install();
  assert.equal(late.code, 1); assert.match(late.out, /planned failure/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'files.json'), 'utf8')).version, B.VERSION);
  assert.ok(fs.readFileSync(path.join(home, 'setup.ps1')).equals(fine));
  assert.deepEqual(fs.readdirSync(me).sort(), ['JaJa 小宠物', 'menu']);
  // An older version is not put over a newer one.
  news.version = '0.0.1'; fs.writeFileSync(listAt, JSON.stringify(news));
  const back = await install();
  assert.equal(back.code, 1); assert.match(back.out, /更新的版本/);

  // Uninstalling: the program goes, also while the pet is running; what others put there and the pet's own data stay.
  const two = await run();
  const data = path.join(box, 'jaja', 'pet', 'pet.json'); assert.ok(fs.existsSync(data));
  fs.mkdirSync(path.join(me, 'startup')); fs.copyFileSync(link, path.join(me, 'startup', 'JaJa Pet.lnk'));
  fs.writeFileSync(path.join(home, '我的笔记.txt'), 'mine'); fs.writeFileSync(english, 'the entry of another program');
  fs.writeFileSync(path.join(box, 'jaja', 'squeezed.json'), JSON.stringify([{ path: path.join(box, 'x'), saved: 3 * 1024 ** 3, files: 2 }, { path: path.join(box, 'y'), saved: 0, files: 0 }]));
  const left = JSON.parse(spawnSync(node, [path.join(home, 'setup.mjs'), 'left'], { env, encoding: 'utf8', windowsHide: true }).stdout);
  assert.deepEqual([left.flat, left.saved, left.items], [1, '3.0 GB', 0]);
  const off = spawnSync(PS, ['-NoProfile', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-File', path.join(home, 'setup.ps1'), 'remove', '-Quiet'], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(off.status, 0, off.stdout + off.stderr);
  await until('the pet to be gone', () => two.gone, 5000);
  assert.deepEqual(fs.readdirSync(home), ['我的笔记.txt']);
  assert.deepEqual(fs.readdirSync(menu), ['JaJa.lnk'], 'what is not ours stays'); assert.deepEqual(fs.readdirSync(path.join(me, 'startup')), []);
  assert.equal(ps(`Test-Path ${key}\\JaJa`), 'False');
  assert.ok(fs.existsSync(data), 'its memory stays');

  // The folder is no longer ours alone: a new installation must not take it over.
  env.JAJA_LANG = 'en';
  const full = await install();
  assert.equal(full.code, 1); assert.match(full.out, /already something else in this folder/); assert.equal(fs.readFileSync(path.join(home, '我的笔记.txt'), 'utf8'), 'mine');

  // The other way in, for whoever has Node: "jaja install" from the source or from npx. The same installer, and nothing left behind in Temp.
  const me2 = path.join(d, 'two'), temp = path.join(d, 'temp'); fs.mkdirSync(me2); fs.mkdirSync(temp);
  const cli = (file, ...a) => spawnSync(process.execPath, [file, ...a], { env: { ...env, JAJA_SETUP_TEST: me2, TEMP: temp, TMP: temp }, encoding: 'utf8', windowsHide: true, timeout: 90_000 }), typed = cli(path.join(ROOT, 'jaja.mjs'), 'install');
  assert.equal(typed.status, 0, typed.stdout + typed.stderr); assert.match(typed.stdout, /Installed\./);
  const put = path.join(me2, 'JaJa 小宠物'); for (const f of JSON.parse(fs.readFileSync(path.join(put, 'files.json'), 'utf8')).files) assert.equal(fs.statSync(path.join(put, f.p)).size, f.size, f.p);
  assert.deepEqual([fs.readdirSync(temp), fs.readdirSync(path.join(me2, 'menu')).sort()], [[], ['JaJa Make room.lnk', 'JaJa.lnk']]);
  assert.match(cli(path.join(put, 'jaja-node', 'jaja.mjs'), 'install').stdout, /This copy is the installed one/);
});
