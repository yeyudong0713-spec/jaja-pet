// Who takes up the space? Only looks: nothing in here moves or deletes anything (drop.mjs does, when the user asks), and nothing leaves this computer.
// Folders are recognised by what they say about themselves (a marker file), never by age or size alone.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DAY, norm, isWithin, OWN_WORK, FETCHED } from './lib.mjs';
import { moved } from './move.mjs';
import { Pile, whyNot, able } from './squeeze.mjs';
import { tr, setLang, english } from './lang.mjs';

const MB = 1024 ** 2;
/** id: [name, what it takes to get it back]. In the order of how easily one can do without. */
export const KINDS = {
  build: ['编译产物和缓存', '重新编译或下载一次就有，会花些时间。确认项目没有在编译再动它。'],
  deps: ['项目依赖包 node_modules', '在项目里重新安装就有（要联网）。自己改过里面的文件就别删。'],
  python: ['Python 环境和缓存', '缓存会自动再生成；独立环境（venv）要按项目的清单重装。'],
  copies: ['AI 干活用的项目副本', '里面可能有还没合并的改动，先确认任务已经结束、成果已经拿走。'],
  packages: ['下载好的安装包、压缩包和虚拟磁盘', '确认用不到了再删。在 AppData 里的多半是软件自己下载的更新包。'],
  models: ['本机 AI 模型', '重新下载很慢。先看哪个工具在用它，最好在那个工具里删。'],
  tools: ['AI 工具自己的文件夹', '里面有会话、记忆和登录信息，不要整个删。要省地方就用工具自己的清理功能。'],
};

const SKIP = new Set(['$recycle.bin', 'system volume information', '.jaja-stomach', 'windows', 'program files', 'program files (x86)', 'programdata', '$windows.~bt', '$windows.~ws', 'recovery', '.git']);
const TAG = 'Signature: 8a477f597d28d172789f06886806bc55';
const MODEL = /\.(gguf|safetensors|ckpt|pth?|onnx)$/i, HEAVY = /\.(iso|vhdx?|vmdk|vdi|zip|7z|rar|tar|t?gz|zst|exe|msi)$/i;
const COPIES = /^(workspaces?|worktrees|clones|sandboxes)$/;

const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
/** The marker counts only with its proper first line; anybody can call a file CACHEDIR.TAG. */
function tagged(dir) {
  let f;
  try {
    f = fs.openSync(path.join(dir, 'CACHEDIR.TAG'), 'r');
    const b = Buffer.alloc(TAG.length);
    return fs.readSync(f, b, 0, b.length, 0) === b.length && b.toString('latin1') === TAG;
  } catch { return false; } finally { if (f !== undefined) fs.closeSync(f); }
}

/** Bytes below a folder, when anything in it was last written or made, and what in it may be the user's own. Links are not followed. */
function weighAll(dir, { note = null, late = () => false, born = true, pile = null } = {}) {
  const out = { bytes: 0, last: 0, files: 0, work: null, git: false, programs: [] }, open = [dir];
  while (open.length && !late()) {
    const d = open.pop();
    for (const e of list(d)) {
      const p = path.join(d, e.name), n = e.name.toLowerCase();
      if (n === '.git') out.git = true;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { open.push(p); continue; }
      try { const s = fs.lstatSync(p); out.bytes += s.size; out.files += 1; out.last = Math.max(out.last, s.mtimeMs, born ? s.birthtimeMs : 0); note?.(e.name, p, s); pile?.add(p, s); } catch { continue; }
      if (!out.work && OWN_WORK.test(n) && !FETCHED.test(p)) out.work = p;
      if (/\\(release|debug|bundle\\\w+)\\[^\\]+\.(exe|msi)$/i.test(p) && out.programs.length < 20) out.programs.push(e.name);
    }
  }
  return out;
}
const DROPS = new Set(['build', 'deps']);
const newestBeside = (dir) => { let t = 0; for (const e of list(dir)) if (e.isFile()) try { t = Math.max(t, fs.lstatSync(path.join(dir, e.name)).mtimeMs); } catch { /* gone */ } return t; };
const idleOf = (w, now) => (w.last ? Math.max(0, Math.floor((now - w.last) / DAY)) : null);
/** One of them once more, right before it goes: as in the map, or null when it is not such a folder any more. */
export function measure(kind, p, now = Date.now(), born = true) {
  try { if (!fs.lstatSync(p).isDirectory()) return null; } catch { return null; }
  if (kind === 'build' ? !tagged(p) : kind !== 'deps' || path.basename(p).toLowerCase() !== 'node_modules' || !fs.existsSync(path.join(path.dirname(p), 'package.json'))) return null;
  const w = weighAll(p, { born }), mark = markOf(w);
  if (kind === 'deps') w.last = Math.max(w.last, newestBeside(path.dirname(p)));
  return { path: p, bytes: w.bytes, idle: idleOf(w, now), work: w.work, git: w.git, programs: w.programs, mark };
}
const markOf = (w) => `${w.files} ${w.bytes} ${w.last}`;
/** Is it still exactly what was measured? */
export const unchanged = (p, mark, born = true) => markOf(weighAll(p, { born })) === mark;

const MODELS = new Set(['ollama', 'huggingface', 'torch']);
/** The AI tools' own homes, and where models are kept. [kind, name, folder] */
export function knownPlaces(env, vars = env.vars ? {} : process.env) {
  const h = (...p) => path.join(env.home, ...p), l = (...p) => path.join(env.local, ...p), out = [
    ['tools', 'Claude Code', env.claude], ['tools', 'Codex', env.codex], ['tools', tr`Codex 的运行环境`, l('OpenAI', 'Codex')], ['tools', 'Cursor', h('AppData', 'Roaming', 'Cursor')], ['tools', tr`Claude 桌面版`, h('AppData', 'Roaming', 'Claude')],
    ['tools', 'Gemini', h('.gemini')], ['models', 'Ollama', vars.OLLAMA_MODELS || h('.ollama', 'models')], ['models', 'Hugging Face', vars.HF_HOME || h('.cache', 'huggingface')], ['models', 'LM Studio', h('.lmstudio', 'models')], ['models', 'LM Studio', h('.cache', 'lm-studio', 'models')],
  ];
  for (const e of moved(env)) if (MODELS.has(e.id)) out.unshift(['models', e.name, e.to]);   // moved by us: where they are now
  for (const e of list(l('Packages'))) if (e.isDirectory() && /^(claude|openai|anthropic)/i.test(e.name)) out.push(['tools', tr`${e.name.split('_')[0]}（商店版）`, l('Packages', e.name)]);
  return out;
}

/** The computer's own drives, without USB sticks and network drives; the home folder comes first. */
export function roots(env) {
  if (env.only) return [env.home];   // a sandbox does not look at the real drives
  let drives = [path.parse(env.home).root];
  try {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const text = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3').DeviceID -join ' '"], { encoding: 'utf8', windowsHide: true, timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] });
    drives = [...new Set([...drives, ...(text.match(/[A-Z]:/g) ?? []).map((d) => d + '\\')])];
  } catch { /* the drive of the home folder is always looked at */ }
  return [...drives.reverse(), env.home];
}

const blank = () => ({ found: [], flat: [], files: new Map(), caches: new Map(), models: new Map(), packages: new Map(), folders: 0, done: true });
const grow = (map, k, bytes, last) => { const o = map.get(k) ?? { bytes: 0, last: 0 }; o.bytes += bytes; o.last = Math.max(o.last, last); map.set(k, o); };
/** Big files by name and size: the same one in two places is one too many. Two names of one file on the disk (hard links) are not. */
const twin = (files, k, a) => { const l = files.get(k) ?? []; if (!l.some((x) => x.id === a.id)) l.push(a); files.set(k, l); };
function merge(to, r) {
  to.found.push(...r.found); to.flat.push(...r.flat); to.folders += r.folders; to.done &&= r.done;
  for (const m of ['caches', 'models', 'packages']) for (const [k, o] of r[m]) grow(to[m], k, o.bytes, o.last);
  for (const [k, l] of r.files) for (const x of l) twin(to.files, k, x);
}
/** What is not gone into: the places that are weighed for themselves (keys = norm), and what the cleaning list covers already. */
function apart(env, vars) {
  const known = new Set(), places = [];
  for (const [kind, label, dir] of knownPlaces(env, vars)) {
    const n = norm(dir);
    if (!fs.existsSync(dir) || [...known].some((k) => isWithin(n, k))) continue;
    known.add(n); places.push([kind, label, dir]);
  }
  for (const d of [env.temp, env.oldTemp, path.join(env.local, 'npm-cache')].filter(Boolean)) { known.add(norm(d)); try { known.add(norm(fs.realpathSync.native(d))); } catch { /* not there */ } }
  for (const e of moved(env)) known.add(norm(e.to));
  return { known, places };
}
/** Does the looking for one part. What it finds is in `raw`. shut = the starting points (norm): each is gone into once, from its own start. */
function looker(env, { known, shut, until, now, win }) {
  const raw = blank(), born = env.born !== false, late = () => { if (Date.now() < until) return false; raw.done = false; return true; };
  const weigh = (dir, note = null) => weighAll(dir, { note, late, born });
  /** Weighed once, for both questions: how much is it, and how much of it could be squeezed. skip = parts of it that are in the list already. */
  const press = (kind, label, dir, skip = []) => {
    const pile = whyNot(env, dir) ? null : new Pile({ now, born, kind, skip }), w = weighAll(dir, { late, born, pile }), g = pile?.guess();
    if (g && (g.saves >= win || g.saved >= win)) raw.flat.push({ path: dir, kind, label, ...g });
    return w;
  };
  const add = (kind, label, p, w) => { raw.found.push({ kind, path: p, label, bytes: w.bytes, idle: idleOf(w, now), ...(DROPS.has(kind) ? { work: w.work, git: w.git, programs: w.programs } : {}) }); };
  const same = (name, place, s) => twin(raw.files, `${name.toLowerCase()} ${s.size}`, { place, bytes: s.size, id: `${s.dev} ${s.ino}` });
  const tops = new Map(), top = (dir) => { let d = tops.get(dir); if (!d) tops.set(dir, d = project(dir)); return d; };
  return { raw, press,
    place: (kind, label, dir) => add(kind, label, dir, weigh(dir, kind === 'models' ? (name, p, s) => { if (s.size >= 200 * MB) same(name, dir, s); } : null)),
    /** Go through the folders in `open` and everything below, for `ms` at most. What is left in `open` then was not looked at yet. */
    walk: (open, ms = Infinity) => {
      const stop = Date.now() + ms;
      while (open.length && !late() && Date.now() < stop) {
        const dir = open.pop();
        raw.folders += 1;
        const entries = list(dir), names = new Set(entries.map((e) => e.name.toLowerCase()));
        for (const e of entries) {
          const p = path.join(dir, e.name), n = e.name.toLowerCase();
          if (e.isSymbolicLink()) continue;
          if (!e.isDirectory()) {
            const model = MODEL.test(n) || /^sha256-[0-9a-f]{64}$/.test(n);
            if (!model && !HEAVY.test(n)) continue;
            let s;
            try { s = fs.lstatSync(p); } catch { continue; }
            if (s.size < (model ? 200 : 300) * MB) continue;
            const at = model ? modelHome(dir) : p;
            grow(model ? raw.models : raw.packages, at, s.size, Math.max(s.mtimeMs, s.birthtimeMs)); same(e.name, at, s);
            continue;
          }
          const key = norm(p);
          if (SKIP.has(n) || known.has(key) || shut.has(key) || /\.jaja-(old|part|gone|new)(-\d+)?$/.test(n)) continue;
          if (n === 'node_modules' && names.has('package.json')) { const w = press('deps', path.basename(dir), p); add('deps', path.basename(dir), p, { ...w, last: Math.max(w.last, newestBeside(dir)) }); continue; }
          if (n === '__pycache__') { const w = weigh(p); grow(raw.caches, top(dir), w.bytes, w.last); continue; }
          const inside = list(p);
          if (inside.some((x) => x.name.toLowerCase() === 'pyvenv.cfg')) { const label = tr`${path.basename(dir)} 的独立环境`; add('python', label, p, press('python', label, p)); continue; }
          if (inside.some((x) => x.name === 'CACHEDIR.TAG') && tagged(p)) { const label = names.has('cargo.toml') || inside.some((x) => x.name === '.rustc_info.json') ? tr`${n === 'target' ? path.basename(dir) : e.name}（Rust）` : tr`${path.basename(dir)} 的缓存`; add('build', label, p, press('build', label, p)); continue; }
          if (COPIES.test(n) && inside.filter((x) => x.isDirectory() && fs.existsSync(path.join(p, x.name, '.git'))).length >= 2) { add('copies', path.basename(dir), p, press('copies', path.basename(dir), p)); continue; }
          open.push(p);
        }
      }
      return open;
    } };
}
/** Where to start, each place once. */
const starts = (roots, known) => { const by = new Map(); for (const r of roots) if (fs.existsSync(r) && !known.has(norm(r))) by.set(norm(r), r); return by; };
/** What is looked at for squeezing only, after everything else: the tools' sessions, their download caches, installed programs. */
const talks = (env) => [['talks', tr`Claude 的会话记录`, path.join(env.claude, 'projects')], ['talks', tr`Codex 的会话记录`, path.join(env.codex, 'sessions')]].filter(([, , d]) => fs.existsSync(d));
const inFlat = (flat, dir) => flat.some((f) => isWithin(dir, f.path)), parts = (flat, dir) => flat.map((f) => f.path).filter((p) => isWithin(p, dir));

function assemble({ found, flat, files, caches, models, packages, folders, done }, now, least) {
  const add = (kind, label, p, w) => found.push({ kind, path: p, label, bytes: w.bytes, idle: idleOf(w, now) });
  for (const [d, o] of caches) add('python', tr`${path.basename(d)} 的运行缓存`, d, o);
  for (const [d, o] of models) add('models', /^models$/i.test(path.basename(d)) ? tr`${path.basename(path.dirname(d))} 的模型` : path.basename(d), d, o);
  for (const [p, o] of packages) add('packages', path.basename(p), p, o);
  for (const l of files.values()) for (const a of l) {
    const b = l.find((x) => x.place !== a.place), f = b && found.find((x) => x.path === a.place);
    if (!f) continue;
    f.same ??= { path: b.place, bytes: 0 };
    if (f.same.path === b.place) f.same.bytes += a.bytes;
  }
  const kinds = Object.entries(KINDS).map(([id, [name, back]]) => {
    const all = found.filter((f) => f.kind === id).sort((a, b) => b.bytes - a.bytes), items = all.filter((f) => f.bytes >= least).slice(0, 60);
    return { id, name: tr(name), back: tr(back), bytes: all.reduce((s, f) => s + f.bytes, 0), more: all.length - items.length, items: items.map(({ kind, ...f }) => f) };
  }).filter((k) => k.bytes >= least).sort((a, b) => b.bytes - a.bytes);
  return { at: now, done, folders, kinds, flat: flat.sort((a, b) => b.saves - a.saves) };
}

/**
 * Look through the given folders. Returns { at, done, folders, kinds: [{ id, name, back, bytes, more, items: [{ path, label, bytes, idle, same }] }] }.
 * idle = days since anything in it was written; same = { path, bytes }: files of the same name and size lie there too.
 * flat = [{ path, kind, label, files, bytes, saves, saved }]: what could be squeezed where it lies, and about how much room that would make
 * (at least `win`). caches = [{ name, dir }]: the download caches of the tools, which are looked at for that only.
 * until = when to stop, finished or not (done = false then).
 */
export function space(env, roots, { until = Date.now() + 5 * 60_000, least = 50 * MB, now = Date.now(), vars, win = 20 * MB, caches: stores = [] } = {}) {
  const { known, places } = apart(env, vars), from = starts(roots, known), l = looker(env, { known, shut: new Set(from.keys()), until, now, win }), { raw } = l;
  for (const p of places) l.place(...p);
  l.walk([...from.values()]);
  for (const [kind, label, dir] of talks(env)) l.press(kind, label, dir, parts(raw.flat, dir));
  for (const [kind, label, dir] of [...stores.map((c) => ['caches', c.name, c.dir]), ...apps(env).map((x) => ['apps', ...x])]) if (Date.now() < until && !inFlat(raw.flat, dir)) l.press(kind, label, dir, parts(raw.flat, dir));
  return assemble(raw, now, least);
}

/**
 * The same as space(), with the same result, by several threads at once: a disk answers many questions at a time, and the first look at a full drive
 * is what somebody has to wait for. near(path): look only at that part (one drive), for a plan that is about nothing else.
 */
export async function look(env, roots, { until = Date.now() + 5 * 60_000, least = 50 * MB, now = Date.now(), vars, win = 20 * MB, caches: stores = [], near = () => true, threads = Math.max(2, Math.min(8, os.availableParallelism() >> 1)) } = {}) {
  const { known, places } = apart(env, vars), from = starts(roots.filter(near), known), total = blank();
  const workerData = { jaja: 'look', env, known, shut: new Set(from.keys()), until, now, win, lang: english() ? 'en' : 'zh', able: able() };
  const pool = Array.from({ length: threads }, () => new Worker(new URL(import.meta.url), { workerData, execArgv: [] })), idle = [...pool];
  let fail; const broken = new Promise((_, no) => { fail = no; }); broken.catch(() => {});
  for (const w of pool) { w.on('error', fail); w.on('exit', (code) => { if (code) fail(new Error(`look: ${code}`)); }); }
  const all = (jobs) => new Promise((ok) => {
    const queue = [...jobs]; let out = 0;
    const next = () => {
      while (idle.length && queue.length) {
        const w = idle.pop(); out += 1;
        w.once('message', ({ raw, rest }) => {
          idle.push(w); out -= 1; merge(total, raw);
          // Not done with its part when its time was up: shared among everybody who has nothing to do.
          if (rest.length && Date.now() < until) { const n = Math.min(rest.length, idle.length + 1); for (let i = 0; i < n; i++) queue.push({ walk: rest.filter((_, k) => k % n === i) }); } else if (rest.length) total.done = false;
          next();
        });
        w.postMessage(queue.shift());
      }
      if (!out && !queue.length) ok();
    };
    next();
  });
  /** One lying inside the other: not at the same time, or its files would count twice. */
  const press = async (l) => {
    while (l.length) {
      const wave = [], later = [];
      for (const x of l) (wave.some((y) => isWithin(x[2], y[2]) || isWithin(y[2], x[2])) ? later : wave).push(x);
      await all(wave.filter(([, , d]) => !inFlat(total.flat, d)).map((x) => ({ press: [...x, parts(total.flat, x[2])] }))); l = later;
    }
  };
  try {
    await Promise.race([broken, (async () => {
      await all([...[...from.values()].reverse().map((r) => ({ walk: [r] })), ...places.filter(([, , d]) => near(d)).map((place) => ({ place }))]);
      await press([...talks(env), ...stores.map((c) => ['caches', c.name, c.dir])].filter(([, , d]) => near(d)));
      await press(apps(env).map((x) => ['apps', ...x]).filter(([, , d]) => near(d)));
    })()]);
  } finally { for (const w of pool) { w.removeAllListeners('exit'); w.terminate(); } }
  return assemble(total, now, least);
}
const SLICE = 300;
if (!isMainThread && workerData?.jaja === 'look') {
  setLang(workerData.lang); able(workerData.able);
  parentPort.on('message', (job) => {
    const l = looker(workerData.env, workerData); let rest = [];
    if (job.walk) rest = l.walk(job.walk, SLICE); else if (job.place) l.place(...job.place); else l.press(...job.press);
    parentPort.postMessage({ raw: l.raw, rest });
  });
}

/** Programs that were installed for this user only: [name, folder]. What is in "Program Files" belongs to the administrator and stays alone. */
function apps(env) {
  const kids = (d) => list(d).filter((e) => e.isDirectory()).map((e) => [e.name, path.join(d, e.name)]), not = /^(temp|packages|programs|microsoft|jaja|history|temporary internet files|application data)$/i;
  return [...kids(env.local).filter(([n]) => !not.test(n)), ...kids(path.join(env.local, 'Programs')), ...kids(path.join(env.home, 'AppData', 'Roaming')).filter(([n]) => !not.test(n))].filter(([, d]) => ![env.claude, env.codex].some((x) => isWithin(x, d)));
}

/** Models usually lie in subfolders of one "models" folder: the outermost one is shown. */
function modelHome(dir) {
  let d = dir, home = dir;
  for (let i = 0; i < 5 && d !== path.dirname(d); i++, d = path.dirname(d)) if (/^models$/i.test(path.basename(d))) home = d;
  return home;
}

/** The folder a file belongs to: the nearest one upwards that looks like a project, else the one it lies in. */
function project(dir) {
  let d = dir;
  for (let i = 0; i < 12 && d !== path.dirname(d); i++, d = path.dirname(d)) if (['.git', 'pyproject.toml', 'requirements.txt', 'setup.py', 'package.json'].some((n) => fs.existsSync(path.join(d, n))) || /^(site-packages|lib)$/i.test(path.basename(d))) return d;
  return dir;
}

/** What changed since the look before: { kind id: bytes more (or less) }. Only looks that were finished are compared. */
export function growth(before, now) {
  if (!before?.done || !now?.done) return {};
  const of = (look, id) => look.kinds.find((k) => k.id === id)?.bytes ?? 0;
  return Object.fromEntries([...new Set([...now.kinds, ...before.kinds].map((k) => k.id))].map((id) => [id, of(now, id) - of(before, id)]));
}
