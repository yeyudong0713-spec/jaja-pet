// Moves caches that eat up the first drive to a bigger one, while the programs that use them keep working. And back again.
// Order of things: copy, compare every byte, set the old folder aside, lead the old place and the tool to the new one, compare again.
// The old copy stays until the user says that all is well. What is going on is written down first (moves.json), so a power cut can
// always be undone at the next start. Only folders this file knows by name are ever moved.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as J from './lib.mjs';
import { gone, sweep, idOf } from './gone.mjs';
import { tr, english } from './lang.mjs';

const MB = 1024 ** 2, GB = 1024 ** 3;
const ROOM = 5 * GB;   // stays free on the drive it goes to
// This file says: the folder is ours. It counts under either name, whatever language is spoken now.
const NOTES = ['JaJa 搬家说明.txt', 'JaJa - please read.txt'];

// ---------- what can be moved ----------
/**
 * dir: where it lies when nobody changed anything; name of the setting (a variable of the user) that leads the tool elsewhere, sub = the part
 * below the moved folder it names. link = the old place becomes a link to the new one. Inside AppData both are needed: programs started by an
 * app from the Store cannot create files through a link there, and older programs do not know the setting. Ollama refuses links.
 */
function catalog(env, vars) {
  const h = (...p) => path.join(env.home, ...p), l = (...p) => path.join(env.local, ...p), of = (name, or) => (vars.of(name) ? path.resolve(vars.of(name)) : or);
  const cargo = of('CARGO_HOME', h('.cargo')), rustup = of('RUSTUP_HOME', h('.rustup')), hf = of('HF_HOME', h('.cache', 'huggingface'));
  return [
    { id: 'npm', name: tr`npm 下载缓存和临时工具`, dir: npmrc(env) ?? l('npm-cache'), setting: 'npm_config_cache', link: true, busy: [/npm-cli\.js|npx-cli\.js/, /^np[mx]\.exe/] },
    { id: 'pip', name: tr`pip 下载缓存`, dir: l('pip'), setting: 'PIP_CACHE_DIR', sub: 'cache', link: true, busy: [/^pip[\d.]*\.exe| -m pip\b|\\pip[\d.]*(\.exe|-script\.py)/] },
    { id: 'uv', name: tr`uv 下载缓存`, dir: l('uv', 'cache'), setting: 'UV_CACHE_DIR', link: true, busy: [/^uvx?\.exe/] },
    { id: 'yarn', name: tr`Yarn 下载缓存`, dir: l('Yarn', 'Cache'), setting: 'YARN_CACHE_FOLDER', link: true, busy: [/\\yarn(\.js|\.cjs|\\)/] },
    { id: 'playwright', name: tr`Playwright 的浏览器`, dir: l('ms-playwright'), setting: 'PLAYWRIGHT_BROWSERS_PATH', link: true },
    { id: 'go-build', name: tr`Go 编译缓存`, dir: l('go-build'), setting: 'GOCACHE', link: true, busy: [/^go\.exe/] },
    { id: 'go-mod', name: tr`Go 下载的模块`, dir: h('go', 'pkg', 'mod'), setting: 'GOMODCACHE', link: true, busy: [/^(go|gopls)\.exe/] },
    { id: 'cargo', name: tr`Rust 下载缓存`, dir: path.join(cargo, 'registry'), link: true, busy: [/^(cargo|rustc|rust-analyzer)\.exe/] },
    { id: 'rustup', name: tr`Rust 工具链`, dir: path.join(rustup, 'toolchains'), link: true, busy: [/^(cargo|rustc|rustup|rust-analyzer)\.exe/] },
    { id: 'nuget', name: tr`.NET 的程序包`, dir: of('NUGET_PACKAGES', h('.nuget', 'packages')), link: true, busy: [/^(dotnet|msbuild|devenv)\.exe/] },
    { id: 'huggingface', name: tr`Hugging Face 的模型`, dir: of('HF_HUB_CACHE', path.join(hf, 'hub')), link: true },
    { id: 'torch', name: tr`PyTorch 下载的模型`, dir: of('TORCH_HOME', h('.cache', 'torch')), link: true },
    { id: 'puppeteer', name: tr`Puppeteer 的浏览器`, dir: of('PUPPETEER_CACHE_DIR', h('.cache', 'puppeteer')), link: true },
    { id: 'ollama', name: tr`Ollama 的模型`, dir: h('.ollama', 'models'), setting: 'OLLAMA_MODELS', link: false, busy: [/^ollama/], again: tr`搬完重新打开 Ollama 就会用新位置。` },
  ].map((p) => (p.setting && vars.of(p.setting) ? { ...p, dir: path.resolve(vars.of(p.setting)), sub: undefined } : p));
}
/** The one line of .npmrc that says where the cache is; nothing else of that file is looked at (it may hold keys). */
function npmrc(env) {
  try { return /^\s*cache\s*=\s*"?([a-z]:[\\/][^"\r\n]+?)"?\s*$/im.exec(fs.readFileSync(path.join(env.home, '.npmrc'), 'utf8'))?.[1].replaceAll('/', '\\') ?? null; } catch { return null; }
}

/** Where the tools' download caches really lie right now, moved or not: [{ name, dir }]. */
export function stores(env) {
  let vars;
  try { vars = settings(env); } catch { return []; }
  const out = catalog(env, vars).filter((p) => p.id !== 'ollama').map((p) => ({ name: p.name, dir: J.real(p.dir) }));
  return out.filter((p, i) => fs.existsSync(p.dir) && out.findIndex((q) => J.norm(q.dir) === J.norm(p.dir)) === i);
}

// ---------- the user's settings (environment variables) ----------
const NAMES = ['npm_config_cache', 'PIP_CACHE_DIR', 'UV_CACHE_DIR', 'YARN_CACHE_FOLDER', 'PLAYWRIGHT_BROWSERS_PATH', 'GOCACHE', 'GOMODCACHE', 'CARGO_HOME', 'RUSTUP_HOME', 'NUGET_PACKAGES', 'HF_HOME', 'HF_HUB_CACHE', 'TORCH_HOME', 'PUPPETEER_CACHE_DIR', 'OLLAMA_MODELS'];
const powershell = (script, extra = {}) => execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', '$ErrorActionPreference = "Stop"; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ' + script],
  { encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...process.env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
/** Read from where Windows keeps them, not from this process: it may have been started before they changed. Written as they are, with %...%. */
export function settings(env) {
  let raw;
  if (env.vars) { try { raw = JSON.parse(fs.readFileSync(env.vars, 'utf8')); } catch { raw = { user: {}, machine: {} }; } }
  else {
    try {
      raw = JSON.parse(powershell(`$o = @{ user = @{}; machine = @{} }; $u = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment'); $m = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment');
        foreach ($n in '${NAMES.join("','")}') { foreach ($p in @(@('user', $u), @('machine', $m))) { if ($p[1]) { $v = $p[1].GetValue($n, $null, 'DoNotExpandEnvironmentNames'); if ($null -ne $v) { $o[$p[0]][$n] = [string]$v } } } }; $o | ConvertTo-Json -Compress`));
    } catch { throw new Error(tr`读不到环境变量，为了安全这次不搬。`); }
  }
  const find = (o, name) => Object.entries(o ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? null;
  const full = (v) => v?.replace(/%([^%]+)%/g, (all, n) => process.env[n] ?? all);
  return { user: (n) => find(raw.user, n), of: (n) => full(find(raw.user, n) ?? find(raw.machine, n)) || null };
}
/** null takes the variable away. Programs that are started from now on see it. */
export function setSetting(env, name, value) {
  if (env.vars) {
    let o = { user: {}, machine: {} };
    try { o = JSON.parse(fs.readFileSync(env.vars, 'utf8')); } catch { /* the first one */ }
    if (value === null) delete o.user[name]; else o.user[name] = value;
    fs.mkdirSync(path.dirname(env.vars), { recursive: true });
    return fs.writeFileSync(env.vars, JSON.stringify(o));
  }
  // The last line changes nothing; it is how Windows tells the running programs to look again.
  powershell(`$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true); if ($env:JAJA_KEEP) { $k.SetValue($env:JAJA_NAME, $env:JAJA_VALUE, $(if ($env:JAJA_VALUE.Contains('%')) { 'ExpandString' } else { 'String' })) } else { $k.DeleteValue($env:JAJA_NAME, $false) }; $k.Close()
    [Environment]::SetEnvironmentVariable('JAJA_TOLD', $null, 'User')`, { JAJA_NAME: name, JAJA_VALUE: value ?? '', JAJA_KEEP: value === null ? '' : '1' });
}

// ---------- drives ----------
const OUTSIDE = { USB: 1, 1394: 1, SD: 1, iSCSI: 1 };
/** The drives something may move to: inside the computer, always there, and able to hold what Windows needs for this. */
export function drives(env) {
  if (env.drives) return env.drives.map((d) => ({ ...d, ...(d.free === undefined ? room(d.root) : {}) }));
  let list;
  try {
    list = JSON.parse(powershell(`$bus = @{}; try { Get-Partition | Where-Object DriveLetter | ForEach-Object { $bus["$($_.DriveLetter):"] = [string](Get-Disk -Number $_.DiskNumber).BusType } } catch { }
      ConvertTo-Json -Compress @(Get-CimInstance Win32_LogicalDisk | ForEach-Object { @{ letter = $_.DeviceID; type = [int]$_.DriveType; fs = [string]$_.FileSystem; bus = [string]$bus[$_.DeviceID] } })`));
  } catch { throw new Error(tr`读不到硬盘的情况，为了安全这次不搬。`); }
  return list.filter((d) => d.type === 3 || d.type === 2 || d.type === 4).map((d) => {
    const root = d.letter + '\\', why = d.type === 4 ? tr`网络硬盘断开就用不了` : d.type === 2 || OUTSIDE[d.bus] ? tr`外接硬盘拔掉就用不了` : !/^(NTFS|ReFS)$/i.test(d.fs) ? tr`${d.fs || tr`这种`}格式的硬盘不行，要 NTFS` : !d.bus ? tr`看不出是不是电脑里面的硬盘` : null;
    return { letter: d.letter, root, inside: !why, why, ...room(root) };
  });
}
function room(root) { try { const d = fs.statfsSync(root); return { free: d.bavail * d.bsize, total: d.blocks * d.bsize }; } catch { return { free: 0, total: 0 }; } }
const driveOf = (all, p) => all.filter((d) => J.isWithin(p, d.root)).sort((a, b) => b.root.length - a.root.length)[0] ?? null;

// ---------- small helpers ----------
const stat = (p) => { try { return fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const linkTo = (p) => { try { return stat(p)?.isSymbolicLink() ? J.norm(fs.readlinkSync(p)) : null; } catch { return null; } };
const leadsTo = (p, to) => linkTo(p) === J.norm(to);
const freeName = (p) => { for (let i = 1; ; i++) { const q = i === 1 ? p : `${p}-${i}`; if (!stat(q)) return q; } };
const inUse = (e, what) => (['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? new Error(tr`${what}正在被占用，先关掉用它的程序再试。`) : e);

/** Everything below a folder, sorted: [{ rel, dir, size, time, twin }]. A link in it, or something that cannot be read, ends the whole thing. */
function listing(top) {
  const out = [], open = [''], dev = fs.lstatSync(top).dev;
  while (open.length) {
    const rel = open.pop();
    for (const n of fs.readdirSync(path.join(top, rel))) {
      const r = rel ? `${rel}\\${n}` : n, s = fs.lstatSync(path.join(top, r));
      if (s.isSymbolicLink() || s.dev !== dev || !(s.isDirectory() || s.isFile())) throw new Error(tr`里面有链接，搬过去会断，所以不搬：${path.join(top, r)}`);
      if (s.isDirectory()) { out.push({ rel: r, dir: true, size: 0, time: 0 }); open.push(r); } else out.push({ rel: r, dir: false, size: s.size, time: Math.trunc(s.mtimeMs), twin: s.nlink > 1 });
    }
  }
  return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x.rel === b[i].rel && x.dir === b[i].dir && x.size === b[i].size && x.time === b[i].time);
const total = (list) => list.reduce((n, f) => n + f.size, 0);

/** Do `one` for each, a few at a time; between two of them somebody may say stop. `o.touch` keeps our lock alive. */
async function each(list, one, step, o, of = total(list)) {
  let next = 0, done = 0, told = 0, count = 0;
  const note = (bytes) => { done += bytes; const t = Date.now(); if (t - told > 300) { told = t; o.touch(); o.tell({ step, done, of }); } if (o.stopped()) throw new Error(tr`停下来了，没有搬。原来的一点没动。`); };
  o.tell({ step, done: 0, of });
  const worker = async () => { while (next < list.length) { const f = list[next++]; await one(f, note); if (f.size <= BIG) note(f.size); if (++count === 2) o.at(`half ${step}`); } };
  const alive = setInterval(() => { o.touch(); o.tell({ step, done, of }); }, 5000);
  // All workers end before anybody cleans up behind them.
  const ends = await Promise.allSettled(Array.from({ length: 8 }, worker)), bad = ends.find((e) => e.status === 'rejected');
  clearInterval(alive);
  if (bad) throw bad.reason;
}
const BIG = 64 * MB, CHUNK = 8 * MB;
async function copyAll(from, to, list, o) {
  fs.mkdirSync(to, { recursive: true });
  for (const d of list) if (d.dir) fs.mkdirSync(path.join(to, d.rel), { recursive: true });
  // Windows' own copying: it takes everything a file has with it, also what cannot be seen (streams, times, write protection).
  await each(list.filter((f) => !f.dir), async (f, note) => { await fs.promises.copyFile(path.join(from, f.rel), path.join(to, f.rel), fs.constants.COPYFILE_EXCL); if (f.size > BIG) note(f.size); }, 'copy', o);
}
/** Out of Windows' memory and onto the disk: done before the only other copy is deleted. */
async function flushAll(dir, list, o) {
  await each(list.filter((f) => !f.dir), async (f, note) => {
    const p = path.join(dir, f.rel), sync = async () => { const h = await fs.promises.open(p, 'r+'); try { await h.sync(); } finally { await h.close(); } };
    try { await sync(); } catch (e) {
      if (e.code !== 'EPERM' || fs.statSync(p).mode & 0o200) throw inUse(e, tr`里面的文件`);
      fs.chmodSync(p, 0o666); try { await sync(); } finally { fs.chmodSync(p, 0o444); }
    }
    if (f.size > BIG) note(f.size);
  }, 'flush', o);
}
const DIFFERENT = '复制出来的和原来的不一样，所以没有搬。原来的一点没动。';
async function compareAll(a, b, list, o, why = DIFFERENT) {
  await each(list.filter((f) => !f.dir), async (f, note) => {
    const x = await fs.promises.open(path.join(a, f.rel), 'r');
    try {
      const y = await fs.promises.open(path.join(b, f.rel), 'r');
      try {
        const size = Math.max(1, Math.min(CHUNK, f.size)), p = Buffer.allocUnsafe(size), q = Buffer.allocUnsafe(size);
        for (let at = 0; ;) {
          const [n, m] = [(await x.read(p, 0, size, at)).bytesRead, (await y.read(q, 0, size, at)).bytesRead];
          if (n !== m || p.compare(q, 0, m, 0, n)) throw new Error(tr(why));
          if (!n) break;
          at += n;
          if (f.size > BIG) note(n);
        }
      } finally { await y.close(); }
    } finally { await x.close(); }
  }, 'compare', o);
}

// ---------- what is written down ----------
const book = (env) => path.join(env.jaja, 'moves.json');
/** No journal = nothing was moved. One that cannot be read is something else: then nothing may be written over it. */
function entries(env) {
  let text;
  try { text = fs.readFileSync(book(env), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(BROKEN(env)); }
  try {
    const l = JSON.parse(text);
    if (l.every((e) => ['id', 'from', 'to', 'state'].every((k) => typeof e[k] === 'string') && Array.isArray(e.vars))) return l;
  } catch { /* below */ }
  throw new Error(BROKEN(env));
}
const BROKEN = (env) => tr`搬家记录读不出来，所以什么都没有动：${book(env)}`;
function write(env, e, keep = true) {
  const list = entries(env).filter((x) => x.id !== e.id);
  if (keep) list.push(e);
  fs.mkdirSync(env.jaja, { recursive: true });
  const f = fs.openSync(book(env) + '.new', 'w');
  try { fs.writeSync(f, JSON.stringify(list, null, 2)); fs.fsyncSync(f); } finally { fs.closeSync(f); }
  fs.renameSync(book(env) + '.new', book(env));
}
export const moved = (env) => { try { return entries(env).filter((e) => e.state === 'moved'); } catch { return []; } };

// ---------- the folder on the other drive ----------
const topOf = (env, drive) => path.join(drive.root, `JaJa-${path.basename(env.home)}`);
/** Only the user may write there. Folders at the top of a second drive are normally open to every user of the computer, and programs are run out of these caches. */
function shelter(top) {
  if (stat(top)) { if (!NOTES.some((n) => stat(path.join(top, n)))) throw new Error(tr`那边已经有一个同名文件夹「${top}」，不是我建的，所以没有动。`); return; }
  fs.mkdirSync(top);
  try {
    const sid = /S-1-[\d-]+/.exec(execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true }))[0];
    execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe'), [top, '/inheritance:r', '/grant:r', ...[sid, 'S-1-5-18', 'S-1-5-32-544'].map((s) => `*${s}:(OI)(CI)F`)], { windowsHide: true, stdio: 'ignore' });
    fs.writeFileSync(path.join(top, NOTES[english() ? 1 : 0]), tr`\uFEFF这个文件夹是 JaJa 小垃圾桶从别的硬盘搬过来的缓存，你的工具正在用。\r\n请不要直接删除或改名。想搬回原来的位置：右键小宠物 →「腾地方」，在「搬到大盘」里点「搬回来」。\r\n`);
  } catch (e) { fs.rmSync(top, { recursive: true, force: true }); throw e; }
}
/** Take the empty shell away when nothing is left in it. */
function tidyShelter(to) {
  try {
    const mid = path.dirname(to), top = path.dirname(mid);
    if (stat(mid)) fs.rmdirSync(mid);
    if (fs.readdirSync(top).every((n) => NOTES.includes(n))) { for (const n of NOTES) fs.rmSync(path.join(top, n), { force: true }); fs.rmdirSync(top); }
  } catch { /* something else is in there */ }
}

// ---------- may it move? ----------
const busyWith = (p, running, ...dirs) => {
  if (p?.busy?.some((r) => running.some((l) => r.test(l)))) return tr`${p.name.split(' ')[0]} 正在运行，先等它结束或关掉它`;
  return dirs.filter(Boolean).some((d) => running.some((l) => l.includes(J.norm(d)))) ? tr`有程序正在用，先关掉它` : null;
};
/** Where it lies when that is no longer the home drive, or null. */
function elsewhere(env, all, p) {
  for (const d of [p.dir, p.sub && path.join(p.dir, p.sub)]) if (d && linkTo(d)) return fs.readlinkSync(d);
  const at = J.real(p.dir);
  return J.norm(at) !== J.norm(path.join(J.real(path.dirname(p.dir)), path.basename(p.dir))) || driveOf(all, at)?.letter !== driveOf(all, env.home)?.letter ? at : null;
}
function whyNot(env, all, p, running) {
  const away = elsewhere(env, all, p);
  if (away) return tr`已经在别处了：${away}`;
  if (J.guarded(env, p.dir) || J.isWithin(env.home, p.dir)) return tr`受保护的位置`;
  if (stat(p.dir + '.jaja-old')) return tr`上次搬家留下的旧文件还在，先处理那一份`;
  return busyWith(p, running, p.dir);
}
const how = (p) => [p.setting && tr`用户环境变量 ${p.setting} 改成新位置`, p.link && tr`原来的位置留一个指向新位置的链接`, p.again].filter(Boolean);

/** What lies on the home drive and could go, what was moved, and the drives. best = where there is most room, null when there is no second drive. */
export async function overview(env, { running = J.runningNow(), least = 50 * MB, drives: all = drives(env) } = {}) {
  const vars = settings(env), book = moved(env), here = driveOf(all, env.home), items = [], known = catalog(env, vars), of = (id) => known.find((p) => p.id === id);
  for (const e of book) {
    const lost = !stat(e.to), old = e.old && stat(e.old) ? e.old : null;
    items.push({ id: e.id, name: of(e.id)?.name ?? e.name, state: 'moved', path: e.from, to: e.to, at: e.at, lost, bytes: e.bytes, oldBytes: old ? e.bytes : 0, held: lost ? null : busyWith(of(e.id), running, e.to) });
  }
  for (const p of known) {
    if (book.some((e) => e.id === p.id) || !stat(p.dir)) continue;
    const away = elsewhere(env, all, p) !== null;
    let held = whyNot(env, all, p, running), bytes = 0, files = 0, twins = 0;
    if (!away) try { const l = listing(p.dir); bytes = total(l); files = l.filter((f) => !f.dir).length; twins = total(l.filter((f) => f.twin)); } catch (e) { held ??= e.message; }
    if (bytes < least && !held) continue;
    items.push({ id: p.id, name: p.name, state: 'here', path: p.dir, away, bytes, files, twins, held, how: how(p) });
  }
  const best = all.filter((d) => d.inside && d.letter !== here?.letter).sort((a, b) => b.free - a.free)[0]?.letter ?? null;
  return { here: here?.letter ?? null, best, drives: all, items: items.sort((a, b) => b.bytes - a.bytes) };
}

// ---------- the move itself ----------
const defaults = (o, touch) => ({ tell: () => {}, stopped: () => false, at: () => {}, ...o, touch });
async function alone(env, o, work) {
  const lock = J.hold(env);
  try { J.notAstray(env); return await work(defaults(o, lock.touch)); } finally { lock.release(); }
}

export const move = (env, id, letter, o = {}) => alone(env, o, async (o) => {
  const vars = settings(env), p = catalog(env, vars).find((x) => x.id === id), all = o.drives ?? drives(env), running = o.running ?? J.runningNow();
  if (entries(env).some((e) => e.id === id)) throw new Error(tr`已经搬过了。`);
  if (!p || !stat(p.dir)) throw new Error(tr`没有找到要搬的东西。`);
  const drive = all.find((d) => d.letter === letter);
  if (!drive) throw new Error(tr`没有这个硬盘。`);
  if (drive.letter === driveOf(all, env.home)?.letter) throw new Error(tr`这是同一个硬盘，搬过去没有用。`);
  if (!drive.inside) throw new Error(tr`不能搬到 ${drive.letter[0]} 盘：${drive.why}。`);
  const why = whyNot(env, all, p, running);
  if (why) throw new Error(why);
  o.tell({ step: 'look' });
  const list = listing(p.dir), bytes = total(list);
  if (drive.free < bytes + ROOM) throw new Error(tr`${drive.letter[0]} 盘放不下：要 ${J.human(bytes)}，还要给它留 5 GB 空地。`);
  const top = topOf(env, drive), to = path.join(top, id, path.basename(p.dir));
  if (stat(to) || stat(to + '.jaja-part')) throw new Error(tr`那边已经有「${to}」，所以没有动。`);
  const e = { id, name: p.name, from: p.dir, to, part: to + '.jaja-part', old: p.dir + '.jaja-old', link: p.link, state: 'copying', bytes, at: Date.now(),
    vars: p.setting ? [{ name: p.setting, value: p.sub ? path.join(to, p.sub) : to, before: vars.user(p.setting) }] : [] };
  shelter(top);
  write(env, e);
  try {
    await copyAll(e.from, e.part, list, o);
    o.at('copied');
    if (!sameList(listing(e.part), list)) throw new Error(tr(DIFFERENT));
    await compareAll(e.from, e.part, list, o);
    fs.renameSync(e.part, to);
    e.state = 'switching'; write(env, e); o.at('placed');
    try { fs.renameSync(e.from, e.old); } catch (x) { throw inUse(x, tr`这个文件夹`); }
    o.at('aside');
    if (!sameList(listing(e.old), list)) throw new Error(tr`搬的时候又有新东西写进来，所以没有搬。等用它的程序停下来再试。`);
    e.open = true; write(env, e);   // from now on programs may write to the new place
    if (e.link) fs.symlinkSync(to, e.from, 'junction');
    o.at('linked');
    for (const v of e.vars) setSetting(env, v.name, v.value);
    o.at('told');
    if (!sameList(listing(e.link ? e.from : to), list)) throw new Error(tr(DIFFERENT));
    e.state = 'moved'; e.at = Date.now(); write(env, e);
  } catch (x) {
    const say = await undo(env, e);
    throw say ? new Error(`${x.message}\n${say}`) : x;
  }
  J.note(env, 'move', 'move', id, e.from, bytes, 'ok');
  return { id, to, bytes, again: p.again ?? null };
});

/** As if nothing had been moved. Every step may already have been done, or not begun. The copy goes only when the old folder stands in its place again. */
async function undo(env, e) {
  restoreVars(env, e);
  if (leadsTo(e.from, e.to)) fs.unlinkSync(e.from);
  const say = [], was = e.open ? listing(stat(e.old) ? e.old : e.from) : null;
  if (stat(e.old)) {
    if (stat(e.from)) { const aside = freeName(e.from + '.jaja-new'); fs.renameSync(e.from, aside); say.push(tr`「${e.from}」搬到一半时又出现了一个新的，放在旁边了：${aside}`); }
    fs.renameSync(e.old, e.from);
  }
  if (!stat(e.from) || linkTo(e.from)) throw new Error(tr`找不到原来的「${e.from}」，那边的一份留着没动：${e.to}`);
  if (stat(e.part)) await gone(env, e.part);
  if (stat(e.to)) {
    try { await gone(env, e.to, { check: was && ((p) => sameList(listing(p), was)) }); } catch (x) {
      if (x.code !== 'CHANGED') throw x;
      const kept = freeName(e.to + '.jaja-new'); fs.renameSync(e.to, kept);
      say.push(tr`搬的时候有新东西写到了新位置，那一份留着没删，你看看还要不要：${kept}`);
    }
  }
  tidyShelter(e.to);
  write(env, e, false);
  return say.join('\n') || null;
}
const restoreVars = (env, e) => { for (const v of e.vars) if (settings(env).user(v.name) === v.value) setSetting(env, v.name, v.before); };

/** The user says all is well: compare once more what is in both, then the old copy goes for good. */
export const finish = (env, id, o = {}) => alone(env, o, async (o) => {
  const e = moved(env).find((x) => x.id === id);
  if (!e || !e.old || !stat(e.old)) throw new Error(tr`没有旧的那一份了。`);
  still(env, e);
  const there = new Map(listing(e.to).map((f) => [f.rel, f])), old = listing(e.old), both = old.filter((f) => { const x = there.get(f.rel); return x && !f.dir && x.size === f.size && x.time === f.time; });
  if (old.some((f) => !f.dir) && !both.length) throw new Error(tr`新位置里找不到原来的东西，所以旧的没有删：${e.to}`);
  await compareAll(e.old, e.to, both, o, tr`新位置里有文件坏了，所以旧的没有删。建议搬回来。`);
  if (Date.now() - e.at < 15 * 60_000) await flushAll(e.to, both, o);   // later than that Windows has long written it
  await gone(env, e.old, o);
  e.old = ''; write(env, e);
  return { id, bytes: e.bytes };
});
/** The new place is there, and the old one still leads to it. */
function still(env, e) {
  if (!stat(e.to)) throw new Error(tr`找不到新位置「${e.to}」，那个硬盘还在吗？`);
  if (e.link ? !leadsTo(e.from, e.to) : stat(e.from)) throw new Error(tr`原来的位置「${e.from}」又有了新东西，说明还有程序在用它。重启那个程序或电脑，再来看一次。`);
  const vars = settings(env);
  if (!e.link && e.vars.some((v) => vars.user(v.name) !== v.value)) throw new Error(tr`环境变量 ${e.vars[0].name} 被改过了，先看看是谁改的。`);
}

/** Back to where it was, with everything that was added meanwhile. */
export const back = (env, id, o = {}) => alone(env, o, async (o) => {
  const e = moved(env).find((x) => x.id === id), vars = settings(env), all = o.drives ?? drives(env);
  if (!e) throw new Error(tr`这个没有搬过。`);
  if (!stat(e.to) && o.lost) return forget(env, e, o);
  still(env, e);
  const why = busyWith(catalog(env, vars).find((p) => p.id === id), o.running ?? J.runningNow(), e.to, e.from);
  if (why) throw new Error(why);
  o.tell({ step: 'look' });
  const list = listing(e.to), bytes = total(list), whole = e.old && stat(e.old) && sameList(listing(e.old), list), home = driveOf(all, e.from);
  if (!whole && home.free < bytes + 2 * GB) throw new Error(tr`${home.letter[0]} 盘放不下：要 ${J.human(bytes)}。`);
  Object.assign(e, { state: 'back', source: whole ? e.old : e.from + '.jaja-part', frozen: freeName(e.to + '.jaja-gone') });
  if (stat(e.from + '.jaja-part')) throw new Error(tr`已经有「${e.from}.jaja-part」，所以没有动。`);
  write(env, e);
  try {
    if (!whole) await copyAll(e.to, e.source, list, o);
    o.at('copied');
    if (!whole) { if (!sameList(listing(e.source), list)) throw new Error(tr(DIFFERENT)); await flushAll(e.source, list, o); }
    await compareAll(e.to, e.source, list, o);
    // Under another name nobody can write to it any more: now it is certain that nothing was added.
    try { fs.renameSync(e.to, e.frozen); } catch (x) { throw inUse(x, tr`这个文件夹`); }
    o.at('frozen');
    if (!sameList(listing(e.frozen), list)) throw new Error(tr`搬的时候又有新东西写进来，所以没有搬回来。等用它的程序停下来再试。`);
    e.state = 'returning'; e.bytes = bytes; e.mark = idOf(e.source); write(env, e); o.at('checked');
  } catch (x) {
    const say = await stay(env, e);
    throw say ? new Error(`${x.message}\n${say}`) : x;
  }
  const say = await comeHome(env, e, o);
  J.note(env, 'back', 'move', id, e.from, bytes, 'ok');
  return { id, from: e.from, bytes, say };
});
/** The other drive is gone, and the user knows it: the old copy takes its place again, or else the tool starts afresh. */
async function forget(env, e, o) {
  if (e.old && stat(e.old)) {
    Object.assign(e, { state: 'returning', source: e.old, mark: idOf(e.old), frozen: '' }); write(env, e);
    return { id: e.id, from: e.from, bytes: e.bytes, say: await comeHome(env, e, o) };
  }
  if (leadsTo(e.from, e.to)) fs.unlinkSync(e.from);
  if (!stat(e.from)) fs.mkdirSync(e.from, { recursive: true });
  restoreVars(env, e);
  write(env, e, false);
  return { id: e.id, from: e.from, bytes: 0, say: null };
}
/** Coming back was not finished: it stays where it was moved to. */
async function stay(env, e) {
  let say = null;
  if (stat(e.frozen)) {
    if (stat(e.to)) { const aside = freeName(e.to + '.jaja-new'); fs.renameSync(e.to, aside); say = tr`「${e.to}」又出现了一个新的，放在旁边了：${aside}`; }
    fs.renameSync(e.frozen, e.to);
  }
  if (e.source !== e.old && stat(e.source)) await gone(env, e.source);
  const { source, frozen, ...rest } = e;
  write(env, { ...rest, state: 'moved' });
  return say;
}
/** Everything was compared; from here on it only goes forward. The copy over there goes only when the very folder that was compared stands in its place. */
async function comeHome(env, e, o = { at() {}, touch() {} }) {
  let say = null;
  if (leadsTo(e.from, e.to)) fs.unlinkSync(e.from);
  o.at('unlinked');
  if (stat(e.source)) {
    if (stat(e.from)) { const aside = freeName(e.from + '.jaja-new'); fs.renameSync(e.from, aside); say = tr`「${e.from}」又出现了一个新的，放在旁边了：${aside}`; }
    fs.renameSync(e.source, e.from);
  }
  restoreVars(env, e);
  o.at('returned');
  if (idOf(e.from) !== e.mark) {
    if (e.frozen && stat(e.frozen) && !stat(e.to)) fs.renameSync(e.frozen, e.to);
    write(env, e, false);
    return tr`「${e.from}」要搬回来的那份不见了。那边的一份留着没删：${e.to}`;
  }
  for (const p of [e.frozen, e.old]) if (p && stat(p)) await gone(env, p, o);
  tidyShelter(e.to);
  write(env, e, false);
  return say;
}

/** At the start: whatever was interrupted is undone or finished. Returns what the user should know. */
export async function recover(env) {
  const say = [], open = () => entries(env).filter((e) => e.state !== 'moved');
  try { if (!open().length && !fs.existsSync(path.join(env.jaja, 'gone.json'))) return say; } catch (x) { return [x.message]; }
  const lock = J.hold(env);
  try {
    // Read again: somebody else may have put it right while we waited for the lock.
    for (const e of open()) {
      try { say.push(await (['copying', 'switching'].includes(e.state) ? undo(env, e) : e.state === 'back' ? stay(env, e) : comeHome(env, e))); } catch (x) { say.push(x.message); }
    }
    await sweep(env);
  } finally { lock.release(); }
  return say.filter(Boolean);
}
