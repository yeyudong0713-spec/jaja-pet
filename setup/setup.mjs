// The installer. Runs from the unpacked package with the Node that lies next to it, so nothing has to be installed before.
//   node setup.mjs install   copy the program, make the Start menu entry, start the pet
//   node setup.mjs left      what is still in the stomach, and what is squeezed (asked by setup.ps1 before it removes the program)
// JAJA_SETUP_TEST=<folder>: everything lands in that folder and nothing of the user is touched.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let L, J, Q;
try { L = await import('./jaja-node/lang.mjs'); J = await import('./jaja-node/lib.mjs'); Q = await import('./jaja-node/squeeze.mjs'); } catch {
  console.log('\n  安装包不完整。请重新解压整个压缩包，再试一次。\n  The package is incomplete. Please unpack the whole zip again and retry.\n');
  process.exit(1);
}
const { tr } = L, env = process.env.JAJA_SANDBOX ? J.sandboxEnv(process.env.JAJA_SANDBOX) : J.systemEnv(), lang = J.chooseLang(env);
L.setLang(lang); process.env.JAJA_LANG = lang;   // setup.ps1 is told as well

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEST = process.env.JAJA_SETUP_TEST, LOCAL = process.env.LOCALAPPDATA;
const HOME = TEST ? path.join(TEST, 'JaJa 小宠物') : path.join(LOCAL ?? '', 'Programs', 'JaJa');
const NEW = HOME + '.new';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => console.log('  ' + s);
class Told extends Error {}
const stop = (s) => { throw new Told(s); };

const readList = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'files.json'), 'utf8')); } catch { return null; } };
const older = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };

/** Remove a program folder of ours: only the files on its own list, then the folders that are empty. True when nothing is left. */
function clear(dir) {
  const list = readList(dir); if (!list) return !fs.existsSync(dir);
  for (const f of [...list.files.map((f) => f.p), 'files.json']) {
    const p = path.resolve(dir, f);
    if (p.startsWith(dir + path.sep)) fs.rmSync(p, { force: true });
  }
  const sweep = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) sweep(path.join(d, e.name)); if (!fs.readdirSync(d).length) fs.rmdirSync(d); };
  sweep(dir);
  return !fs.existsSync(dir);
}
/** Windows needs a moment to let go of a program that has just ended. */
async function move(from, to) {
  for (let i = 0; ; i++) try { return fs.renameSync(from, to); } catch (e) { if (i >= 60 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; await sleep(250); }
}
function script(dir, what) {
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'RemoteSigned', '-File', path.join(dir, 'setup.ps1'), what], { windowsHide: true, encoding: 'utf8', timeout: 90_000 });
  return { code: r.status ?? -1, text: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ?? ''}`.trim() };
}

async function install() {
  const list = readList(HERE);
  if (!list) stop(tr`安装包不完整。请重新解压整个压缩包，再试一次。`);
  say(tr`正在安装 JaJa 小宠物 ${list.version} …`);
  if (!TEST && !LOCAL) stop(tr`找不到你的用户文件夹，没有安装。`);
  const now = readList(HOME);
  if (!now && fs.existsSync(HOME) && fs.readdirSync(HOME).length) stop(tr`这个文件夹里已经有别的东西，没有动它：${HOME}`);
  if (now && older(list.version, now.version)) stop(tr`已经装着更新的版本 ${now.version}，没有改动。真想换回旧版，请先卸载。`);
  fs.mkdirSync(path.dirname(HOME), { recursive: true });
  const disk = fs.statfsSync(path.dirname(HOME)), need = list.files.reduce((n, f) => n + f.size, 0) + 50 * 1024 ** 2;
  if (disk.bavail * disk.bsize < need) stop(tr`磁盘空间不够，需要大约 ${Math.ceil(need / 1024 ** 2)} MB。`);

  // Written next to the old version first: until everything is there and right, nothing changes for the user.
  fs.rmSync(NEW, { recursive: true, force: true });
  try {
    fs.mkdirSync(NEW);
    if (!TEST && J.inPrivateCopy({ local: LOCAL }, NEW)) stop(tr`现在是在别的应用里面运行的，会装错地方，所以没有安装。请自己在文件夹里双击「安装小宠物 Install JaJa.cmd」。`);
    for (const f of list.files) {
      const to = path.resolve(NEW, f.p);
      if (!to.startsWith(NEW + path.sep)) stop(tr`安装包有问题，没有安装。`);
      let data; try { data = fs.readFileSync(path.join(HERE, f.p)); } catch { stop(tr`安装包里少了 ${f.p}。请重新解压整个压缩包，再试一次。`); }
      if (data.length !== f.size || crypto.createHash('sha256').update(data).digest('hex') !== f.sha) stop(tr`安装包里的 ${f.p} 坏了。请重新下载，再试一次。`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, data);   // written, not copied: a copy would keep the "from the internet" mark on every single file
    }
    fs.copyFileSync(path.join(HERE, 'files.json'), path.join(NEW, 'files.json'));
    const r = script(NEW, 'ready');
    if (r.code === 3) stop(tr`小宠物正开着，关不掉它。请先右键它 → 退出，再装一次。`);
    if (r.code !== 0) stop(tr`这台电脑不让小宠物运行，所以没有安装。原因：\n\n${r.text}`);

    let old = null;
    if (fs.existsSync(HOME)) { old = `${HOME}.old`; if (!clear(old)) old = `${HOME}.old-${Date.now()}`; await move(HOME, old); }
    try {
      await move(NEW, HOME);
      const a = script(HOME, 'add'); if (a.code !== 0) stop(tr`没有装成。原因：\n\n${a.text}`);
    } catch (e) {
      if (fs.existsSync(HOME)) await move(HOME, NEW);
      if (old) { await move(old, HOME); script(HOME, 'add'); }
      throw e;
    }
    if (old) try { if (!clear(old)) say(tr`旧版文件夹里有不是我放的东西，留着没动：${old}`); } catch { /* cleared by the next update */ }
  } finally { fs.rmSync(NEW, { recursive: true, force: true }); }

  say(tr`装好了。小宠物马上就会出现在屏幕上。\n`);
  say(tr`以后找它：打开「开始」菜单，搜 JaJa。`);
  say(tr`只想腾地方、不养宠物：同一个地方的「JaJa 腾地方」，用完关掉页面就结束。`);
  say(tr`不想要了：设置 → 应用 → 已安装的应用 → JaJa 小宠物 → 卸载。`);
}

const what = process.argv[2];
if (what === 'left') {
  const all = J.batches(env);
  const items = all.flatMap((b) => b.m.items.filter((i) => !i.restored)).length;
  const flat = Q.squeezed(env).filter((e) => e.saved > 0);
  console.log(JSON.stringify({ flat: flat.length, saved: J.human(flat.reduce((n, e) => n + e.saved, 0)), items, size: J.human(J.usedBytes(env)), data: env.jaja, lang }).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
} else if (what === 'install') {
  console.log();
  try { await install(); if (!TEST) await sleep(6000); }
  catch (e) { say(e instanceof Told ? e.message : tr`没有装成：${e.message}`); console.log(); process.exitCode = 1; }
}
