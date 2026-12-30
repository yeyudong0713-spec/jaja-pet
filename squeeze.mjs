// Makes files smaller where they lie, without taking anything away: with the compression Windows itself brings along and uses for its own files
// (compact.exe /exe). Every program opens such a file as before, name, size and dates stay the same, and whoever writes to one gets a normal file again.
// Only files nobody changed for a while, never databases, credentials, settings or Git data. Every file is read before and after and compared.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import * as J from './lib.mjs';
import { tr } from './lang.mjs';

const MB = 1024 ** 2, GB = 1024 ** 3, BLOCK = 4096;
export const COLD_DAYS = 7;
/** Smaller files cannot win a whole block of the disk. */
const LEAST = 2 * BLOCK;
const KEEP_FREE = 300 * MB, ROOM = 2 * GB;
/** Packed already (nothing to win), or written to in the middle all the time (disks of virtual machines, databases by other names). */
const NOT = /\.(zip|7z|rar|gz|tgz|bz2|xz|zst|lz4|br|cab|msi|msix|msixbundle|appx|appxbundle|whl|jar|nupkg|crate|apk|docx|xlsx|pptx|jpe?g|png|gif|webp|avif|heic|mp[34]|m4[av]|mov|mkv|webm|avi|wmv|ogg|opus|flac|aac|woff2?|gguf|safetensors|ckpt|pth?|onnx|wim|esd|vhdx?|vmdk|vdi|qcow2|ldb|sst|lmdb|mdb|realm)$/i;
/** Of installed programs only what a program is made of: what they write down about their user stays as it is. */
const ONLY = { apps: /\.(exe|dll|node|pyd|ocx|so|lib|pdb|pak|asar|wasm|js|mjs|cjs|map|css|html?|py|pyc|ts|icudtl|ttf|otf|ttc|qml|ts|h|hpp|bpl)$/i };
const CLOUD = /\\(onedrive|dropbox|google ?drive|icloud ?drive|nutstore|坚果云|百度网盘[^\\]*|baidusync[^\\]*)[^\\]*(\\|$)/i;

const taken = (s) => s.blocks * 512, full = (s) => Math.ceil(s.size / BLOCK) * BLOCK;
/** Takes less room on the disk than it is long, be it a single block: squeezed already, or a file with holes in it (a download that was never finished takes none at all). A normal file never does. */
const thin = (s) => s.size >= LEAST && taken(s) < s.size;
export const flat = (s) => thin(s) && s.blocks > 0;

/** What of a folder could be made smaller. Give it every file; `guess` reads a few samples and says how much room there would be. */
export class Pile {
  constructor({ days = COLD_DAYS, now = Date.now(), born = true, kind = null, skip = [] } = {}) { Object.assign(this, { days, now, born, only: ONLY[kind] ?? null, skip, list: [], twins: new Set(), bytes: 0, saved: 0, thin: 0 }); }
  /** s = its lstat. True when it may be squeezed now. */
  add(p, s) {
    if (s.size < LEAST) return false;
    if (s.nlink > 1) { const id = `${s.dev} ${s.ino}`; if (this.twins.has(id)) return false; this.twins.add(id); }   // one file, several names
    if (this.skip.length && this.skip.some((d) => J.isWithin(p, d))) return false;
    if (thin(s)) { if (s.blocks) { this.saved += full(s) - taken(s); this.thin += 1; } return false; }
    const name = path.basename(p);
    if ((this.only && !this.only.test(name)) || this.now - Math.max(s.mtimeMs, this.born ? s.birthtimeMs : 0) < this.days * J.DAY || NOT.test(name) || p.length > 255 || /\\\.git\\/i.test(p) || J.privateName(name, false)) return false;
    this.list.push([p, s.size]); this.bytes += s.size;
    return true;
  }
  /** { files, bytes, saves, saved, thin }: saves = the room it would probably make; saved = the room won before, in `thin` files. */
  guess(looks = 48) {
    const out = { files: this.list.length, bytes: this.bytes, saves: 0, saved: this.saved, thin: this.thin };
    if (!this.bytes) return out;
    let raw = 0, small = 0, i = 0, before = 0;
    const b = Buffer.alloc(4 * 16384);
    for (let k = 0; k < looks; k++) {
      const at = ((k + 0.5) / looks) * this.bytes;
      while (i < this.list.length - 1 && before + this.list[i][1] <= at) before += this.list[i++][1];
      const [p, size] = this.list[i];
      let f;
      try {
        f = fs.openSync(p, 'r');
        const n = fs.readSync(f, b, 0, b.length, Math.max(0, Math.min(Math.floor((at - before) / 16384) * 16384, size - 1)));
        // Windows packs pieces of 16 KB, too. Its way is a little weaker than this one.
        for (let o = 0; o < n; o += 16384) { const c = b.subarray(o, Math.min(n, o + 16384)); raw += c.length; small += Math.min(c.length, zlib.deflateRawSync(c, { level: 1 }).length * 1.08); }
      } catch { /* in use: another sample will do */ } finally { if (f !== undefined) fs.closeSync(f); }
    }
    const left = raw ? small / raw : 1;
    out.saves = left > 0.9 ? 0 : Math.round(this.bytes * (1 - left));
    return out;
  }
}

/** Every file below a folder (or the one file itself), links not followed: calls each(path, lstat). */
function below(dir, each) {
  const top = fs.lstatSync(dir), dev = top.dev, open = [dir];
  if (top.isFile()) return each(dir, top);
  while (open.length) {
    const d = open.pop();
    let l = [];
    try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of l) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink() || (e.isDirectory() && e.name.toLowerCase() === '.git')) continue;
      if (e.isDirectory()) { open.push(p); continue; }
      try { const s = fs.lstatSync(p); if (s.isFile() && s.dev === dev) each(p, s); } catch { /* gone, or not ours to read */ }
    }
  }
}
export function weigh(dir, options) { const pile = new Pile(options); below(dir, (p, s) => pile.add(p, s)); return pile; }

/** Which tools write into which kind of folder. */
const USES = { build: ['cargo'], copies: ['cargo', 'npm'], deps: ['npm'], python: ['pip'], caches: ['npm', 'pip', 'cargo'] };
let ntfs;
/** The drives inside this computer that can do it ("C", "D" ...), or null when that cannot be found out: then trying shows it. known = found out already, by another thread. */
export function able(known) {
  if (known !== undefined) ntfs = known;
  if (ntfs !== undefined) return ntfs;
  try {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const text = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_LogicalDisk -Filter \"FileSystem='NTFS'\" | Where-Object DriveType -ne 4).DeviceID -join ' '"], { encoding: 'utf8', windowsHide: true, timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] });
    ntfs = new Set(text.match(/[A-Z](?=:)/g) ?? []);
  } catch { ntfs = null; }
  return ntfs;
}

/** Why a folder (or a single file) may not be squeezed, or null. Being used is no reason: reading goes on all the time, and what was written lately is left alone. */
export function whyNot(env, dir, { kind = null, running = null } = {}) {
  let real;
  try { const s = fs.lstatSync(dir); if (!s.isDirectory() && !s.isFile()) return tr`已经不在了，或者不是原来的样子了`; real = J.real(dir); } catch { return tr`已经不在了`; }
  for (const p of new Set([dir, real])) {
    if (J.guarded(env, p) || J.isWithin(env.home, p) || J.isWithin(env.jaja, p)) return tr`受保护的位置`;
    if (CLOUD.test(p) || [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].some((o) => o && J.isWithin(p, o))) return tr`网盘的文件夹不动`;
  }
  const drives = able();
  if (drives && !drives.has(path.parse(real).root[0]?.toUpperCase())) return tr`这个硬盘的格式不支持，要 NTFS`;
  if (running) {
    // A tool that is just building or installing opens many files for writing; it must not find one of them shut for an instant.
    const busy = J.toolsBusy(running), who = (USES[kind] ?? []).find((t) => busy[t]);
    if (who) return tr`${who === 'cargo' ? 'Rust' : who} 正在运行`;
  }
  return null;
}

// ---------- what was squeezed ----------
const book = (env) => path.join(env.jaja, 'squeezed.json');
/**
 * [{ path, kind, label, at, files, saved, other, back, backAt, open }], and what lies in the stomach apart from that. saved = the room it wins now;
 * other = what somebody else had squeezed there before; back = what had swollen again by itself (written anew) since; open = being worked on right now.
 * An entry is there before the first file is touched, so nothing can be squeezed without standing in the list.
 */
export function squeezed(env) { try { const l = JSON.parse(fs.readFileSync(book(env), 'utf8')); return Array.isArray(l) ? l.filter((e) => typeof e?.path === 'string' && Number.isFinite(e.saved)) : []; } catch { return []; } }
/** sure = it has to be on the disk itself before anything goes on. */
function write(env, list, sure = false) {
  fs.mkdirSync(env.jaja, { recursive: true });
  const f = fs.openSync(book(env) + '.new', 'w');
  try { fs.writeSync(f, JSON.stringify(list, null, 2)); if (sure) fs.fsyncSync(f); } finally { fs.closeSync(f); }
  fs.renameSync(book(env) + '.new', book(env));
}
const entry = (env, dir) => squeezed(env).find((e) => J.norm(e.path) === J.norm(dir));
/** Put one entry in the place of the old one; null takes it out. */
function put(env, dir, e, sure) { write(env, [...squeezed(env).filter((x) => J.norm(x.path) !== J.norm(dir)), ...(e ? [e] : [])], sure); }
/** What is really squeezed below a folder at this moment: { thin, saved }. */
const really = (dir) => { const { thin: n, saved } = weigh(dir, { days: Infinity }); return { thin: n, saved }; };

/** Something was cut short (a power cut, a closed window): the list is made to say what is really so on the disk. Returns those entries. */
export function settle(env) {
  if (!squeezed(env).some((e) => e.open)) return [];
  const lock = J.hold(env);
  try { return settleAll(env, lock.touch); } finally { lock.release(); }
}
function settleAll(env, touch = () => {}) {
  const out = [];
  for (const { open, ...e } of squeezed(env)) {
    if (!open || !fs.existsSync(path.parse(e.path).root)) continue;   // a drive that is away just now: another time
    touch();
    const n = fs.existsSync(e.path) ? really(e.path) : { thin: 0, saved: 0 }, files = Math.max(0, n.thin - (open.otherFiles ?? 0)), saved = Math.max(0, n.saved - (e.other ?? 0));
    const next = files || e.back ? { ...e, files, saved } : null;
    put(env, e.path, next, true); if (next) out.push(next);
  }
  return out;
}

/** How long it is remembered that squeezing a folder did not last. */
const TIRED = 90 * J.DAY;
/** Most of what was won there is gone again, because the files were written anew: not worth doing by itself. */
export const tired = (e, now = Date.now()) => (e?.back ?? 0) >= 20 * MB && e.back >= e.saved && now - e.backAt < TIRED;
/** Did it last? Looks at every folder of the list once more and writes down what has swollen again. Only sizes are read. */
export function recount(env, now = Date.now()) {
  const lock = J.hold(env);
  try {
    settleAll(env, lock.touch);
    const before = squeezed(env), after = before.flatMap((e) => {
      if (!fs.existsSync(path.parse(e.path).root)) return [e];
      if (!fs.existsSync(e.path) || (!e.saved && now - (e.backAt ?? 0) >= TIRED)) return [];
      lock.touch();
      const n = really(e.path), saved = Math.max(0, n.saved - (e.other ?? 0)), lost = e.saved - saved;
      return lost <= Math.max(MB, e.saved * 0.02) ? [e] : [{ ...e, saved, files: Math.min(e.files, n.thin), back: (e.back ?? 0) + lost, backAt: now }];
    });
    if (JSON.stringify(after) !== JSON.stringify(before)) write(env, after);
  } finally { lock.release(); }
}

// ---------- doing it ----------
const EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'compact.exe');
const compact = (how, files) => new Promise((ok) => {
  const c = spawn(EXE, [...how, ...files], { windowsHide: true, stdio: 'ignore' });
  c.on('error', () => ok(false)); c.on('exit', () => ok(true));   // what became of each file is looked at afterwards, not what the program says
});
const PRESS = ['/c', '/i', '/q', '/exe:xpress16k'], LOOSEN = ['/u', '/i', '/q', '/exe'];
async function print(p) {
  const h = crypto.createHash('sha1'), f = await fs.promises.open(p, 'r');
  try { const b = Buffer.allocUnsafe(4 * MB); for (;;) { const { bytesRead } = await f.read(b, 0, b.length); if (!bytesRead) break; h.update(b.subarray(0, bytesRead)); } } finally { await f.close(); }
  return h.digest('hex');
}
export const freeOn = (p) => { try { const d = fs.statfsSync(path.parse(p).root); return d.bavail * d.bsize; } catch { return Infinity; } };

/** Groups of files for one call each: not too many, and the names have to fit on a command line. */
function calls(list) {
  const out = [];
  let now = [], chars = 0, bytes = 0;
  for (const f of list) {
    if (now.length && (now.length >= 60 || chars + f[0].length > 20_000 || bytes + f[1] > 48 * MB)) { out.push(now); now = []; chars = bytes = 0; }
    now.push(f); chars += f[0].length + 3; bytes += f[1];
  }
  if (now.length) out.push(now);
  return out;
}

/** Several calls at a time (four are as good as eight). Compares every file with itself before; one that somebody wrote to meanwhile is simply left as it is. */
async function work(list, how, o) {
  const all = calls(list), of = list.reduce((n, f) => n + f[1], 0), got = { files: 0, room: 0, small: 0 };
  let next = 0, done = 0, told = 0, noted = Date.now(), bad = null, going = 0;
  // Looking at the folders let no message in: somebody may have said stop meanwhile.
  await new Promise((ok) => setTimeout(ok, 20));
  const tell = () => { const t = Date.now(); if (t - told > 300) { told = t; o.touch(); o.tell({ step: how === PRESS ? 'press' : 'loosen', done: o.base + done, of: o.of ?? of, room: o.room + got.room }); } if (t - noted > 2000) { noted = t; o.note?.(got); } };
  await Promise.all(Array.from({ length: o.jobs }, async () => {
    while (next < all.length && !bad && !o.stopped()) {
      const group = all[next++], size = group.reduce((n, f) => n + f[1], 0), was = [];
      // Both versions of a file exist for a moment. On a drive that is nearly full the small ones go first and make room for the others.
      if (freeOn(group[0][0]) < going + size + KEEP_FREE) { got.small += group.length; done += size; continue; }
      going += size;
      for (const [p] of group) try { const s = fs.lstatSync(p); if (how === PRESS && thin(s)) continue; was.push([p, s, await print(p)]); } catch { /* gone or shut: not this time */ }
      if (was.length) await compact(how, was.map((w) => w[0]));
      for (const [p, s, mark] of was) {
        try {
          const n = fs.lstatSync(p);
          if (n.mtimeMs !== s.mtimeMs || n.size !== s.size || n.ino !== s.ino) continue;
          if (await print(p) !== mark && fs.lstatSync(p).mtimeMs === s.mtimeMs) { bad ??= p; continue; }
          if (n.blocks !== s.blocks) { got.files += 1; got.room += taken(s) - taken(n); }
        } catch { /* somebody took it away meanwhile */ }
      }
      going -= size; done += size; tell();
    }
  }));
  if (bad) throw new Error(tr`「${bad}」压完和原来不一样，已经停下。`);
  return got;
}
const fix = (o) => ({ tell: () => {}, stopped: () => false, base: 0, room: 0, jobs: 4, ...o });

/**
 * picks = [{ path, kind, label }]. Returns { done: [{ path, files, saved }], skipped: [[path, why]], files, saved, stopped, small }; small = files
 * left out because the drive is too full for them just now. Stopping keeps what is done; there is no half done.
 */
export async function squeeze(env, picks, { days = COLD_DAYS, now = Date.now(), running = J.runningNow(), ...rest } = {}) {
  const out = { done: [], skipped: [], files: 0, saved: 0, small: 0, stopped: false }, lock = J.hold(env), o = fix({ ...rest, touch: lock.touch });
  try {
    settleAll(env, lock.touch);
    const piles = [];
    for (const p of picks) {
      const no = whyNot(env, p.path, { kind: p.kind, running });
      if (no) { out.skipped.push([p.path, no]); continue; }
      o.tell({ step: 'look', done: 0, of: 0 }); lock.touch();
      const pile = weigh(p.path, { days, now, born: env.born !== false, kind: p.kind });
      piles.push([p, pile.list.sort((a, b) => a[1] - b[1]), pile]);
    }
    o.of = piles.reduce((n, [, l]) => n + l.reduce((m, f) => m + f[1], 0), 0);
    for (const [p, list, pile] of piles) {
      if (o.stopped()) break;
      if (!list.length) { out.skipped.push([p.path, tr`没有能再压小的了`]); continue; }
      // Written down first, then done: whatever happens in between, the list knows of this folder.
      const old = entry(env, p.path), was = { files: old?.files ?? 0, saved: old?.saved ?? 0 }, e = { ...old, path: p.path, kind: p.kind ?? null, label: p.label ?? path.basename(p.path), at: Date.now(), ...was, other: Math.max(0, pile.saved - was.saved) };
      const open = { how: 'press', otherFiles: Math.max(0, pile.thin - was.files) }, sofar = (g) => ({ ...e, files: was.files + g.files, saved: was.saved + g.room });
      put(env, p.path, { ...e, open }, true);
      let r;
      try { r = await work(list, PRESS, { ...o, note: (g) => put(env, p.path, { ...sofar(g), open }) }); } catch (x) { settleAll(env, lock.touch); throw x; }
      put(env, p.path, r.files || old ? { ...sofar(r), at: Date.now() } : null, true);
      o.base += list.reduce((n, f) => n + f[1], 0); o.room += r.room;
      out.small += r.small;
      if (!r.files) { if (!r.small) out.skipped.push([p.path, tr`没有能再压小的了`]); continue; }
      out.done.push({ path: p.path, files: r.files, saved: r.room }); out.files += r.files; out.saved += r.room;
      J.note(env, 'squeeze', 'squeeze', p.kind ?? '-', p.path, r.room, 'ok');
    }
    out.stopped = o.stopped();
  } finally { lock.release(); }
  return out;
}

/** Moved to another drive or taken away: the files there are new ones, of normal size. */
export function forget(env, dir) { const l = squeezed(env), rest = l.filter((e) => !J.isWithin(e.path, dir)); if (rest.length < l.length) write(env, rest); }

/**
 * Make them normal files again: one folder, or everything in the list (dir = null). Needs the room they take then, and leaves some; when there is not
 * enough of it, nothing is begun. small = files left out because the drive got too full for them.
 */
export async function loosen(env, dir, { ...rest } = {}) {
  const lock = J.hold(env), o = fix({ ...rest, touch: lock.touch });
  try {
    settleAll(env, lock.touch);
    const dirs = dir ? [dir] : squeezed(env).filter((e) => e.saved > 0 && fs.existsSync(e.path)).map((e) => e.path), piles = [], need = new Map(), out = { path: dir, files: 0, bytes: 0, small: 0, stopped: false };
    for (const d of dirs) {
      const no = whyNot(env, d);
      if (no) throw new Error(no);
      const list = [], seen = new Set(), root = path.parse(d).root.toUpperCase();
      below(d, (p, s) => { if (!flat(s) || seen.has(s.ino)) return; if (s.nlink > 1) seen.add(s.ino); list.push([p, s.size]); need.set(root, (need.get(root) ?? 0) + full(s) - taken(s)); });
      piles.push([d, list]);
    }
    for (const [root, n] of need) if (freeOn(root) - n < ROOM) throw new Error(tr`放不下：变回原来的大小要多占 ${J.human(n)}，硬盘上还剩 ${J.human(freeOn(root))}。`);
    o.of = piles.reduce((n, [, l]) => n + l.reduce((m, f) => m + f[1], 0), 0);
    for (const [d, list] of piles) {
      if (o.stopped()) break;
      // Folders of the list that lie in it, or around it, get smaller or bigger with it.
      const near = (x) => J.isWithin(x.path, d) || J.isWithin(d, x.path);
      write(env, squeezed(env).map((x) => (near(x) ? { ...x, ...(J.isWithin(x.path, d) ? { other: 0 } : {}), open: { how: 'loosen' } } : x)), true);
      let r;
      try { r = await work(list, LOOSEN, o); } catch (x) { settleAll(env, lock.touch); throw x; }
      // Only what is all back leaves the list.
      if (!o.stopped() && !r.small && r.files >= list.length) put(env, d, null, true);
      settleAll(env, lock.touch);
      o.base += list.reduce((n, f) => n + f[1], 0); out.files += r.files; out.bytes -= r.room; out.small += r.small;
      J.note(env, 'loosen', 'squeeze', '-', d, -r.room, 'ok');
    }
    out.stopped = o.stopped();
    return out;
  } finally { lock.release(); }
}

/**
 * What waits in the stomach is squeezed as well: it frees room at once, not only after the seven days. Nothing in there is asked about, it is
 * all garbage or something the user gave away, and it comes back out as it went in. Returns the bytes won, { saved, now }: now = less than full
 * size in all, with what was squeezed before it was eaten.
 */
export async function belly(env, rest = {}) {
  const lock = J.hold(env), o = fix({ ...rest, touch: lock.touch }), file = path.join(env.jaja, 'belly.json');
  try {
    let known = {}; try { known = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* the first time */ }
    const next = {}, drives = able();
    let saved = 0;
    for (const { dir, m } of J.batches(env)) {
      if (!m.items.some((i) => !i.restored)) continue;
      if (known[m.batch] !== undefined) { next[m.batch] = known[m.batch]; continue; }
      if (o.stopped() || (drives && !drives.has(path.parse(dir).root[0]?.toUpperCase()))) continue;
      const list = []; below(path.join(dir, 'items'), (p, s) => { if (s.size >= LEAST && !thin(s) && !NOT.test(p) && p.length < 256 && s.nlink === 1) list.push([p, s.size]); });
      const r = await work(list, PRESS, o); let less = 0;
      below(path.join(dir, 'items'), (p, s) => { if (flat(s)) less += full(s) - taken(s); });
      next[m.batch] = less; saved += r.room;
    }
    fs.writeFileSync(file, JSON.stringify(next));
    return { saved, now: Object.values(next).reduce((n, v) => n + v, 0) };
  } finally { lock.release(); }
}
/** What squeezing won in the stomach: { batch: bytes }. */
export function bellyLess(env) { try { return JSON.parse(fs.readFileSync(path.join(env.jaja, 'belly.json'), 'utf8')) ?? {}; } catch { return {}; } }
/** The same in all, for the batches that are still there. */
export function bellySaved(env) {
  const l = bellyLess(env);
  return J.batches(env).filter((b) => b.m.items.some((i) => !i.restored)).reduce((n, b) => n + (l[b.m.batch] ?? 0), 0);
}
