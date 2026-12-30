// JaJa cleaning core, Node version. No dependencies. Port of ../jaja/src (rules, guard, stomach, log, procs).
// Reads and writes the same stomach, manifest and log formats as the Rust version.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tr } from './lang.mjs';

// Started from PowerShell 7, we get its list of modules handed down, and Windows PowerShell then looks for its own commands in there and fails. Without the list it takes the right ones.
delete process.env.PSModulePath;

export const DAY = 86_400_000;
export const KEEP_DAYS = 7;
export const CAP_BYTES = 5 * 1024 ** 3;
export const AUTO_MAX_BYTES = 2 * 1024 ** 3;
export const AUTO_MAX_FILES = 5000;
/** How long JaJa remembers that the user put something back, or that a cache came back by itself. */
export const LEARN_DAYS = 30;

// ---------- where things live ----------

export function systemEnv() {
  const v = process.env;
  const home = long(v.USERPROFILE || os.homedir());
  const local = long(v.LOCALAPPDATA) || path.join(home, 'AppData', 'Local');
  const temp = long(os.tmpdir()), first = path.join(local, 'Temp');
  return {
    home,
    local,
    temp,
    oldTemp: norm(real(temp)) !== norm(real(first)) && fs.existsSync(first) ? first : null,   // Temp was moved to a bigger drive: the first one still holds things
    claude: long(v.CLAUDE_CONFIG_DIR) || path.join(home, '.claude'),
    codex: long(v.CODEX_HOME) || path.join(home, '.codex'),
    jaja: long(v.JAJA_HOME) || path.join(local, 'JaJa'),
    stomach: long(v.JAJA_STOMACH) || null,
  };
}

export function sandboxEnv(root) {
  root = long(root);
  const home = path.join(root, 'home');
  const local = path.join(home, 'AppData', 'Local');
  return {
    home,
    local,
    temp: path.join(local, 'Temp'),
    claude: path.join(home, '.claude'),
    codex: path.join(home, '.codex'),
    jaja: path.join(root, 'jaja'),
    stomach: path.join(root, 'jaja', 'stomach'),
    vars: path.join(root, 'vars.json'),   // stands for the user's environment variables
    drives: [{ letter: 'C:', root: home, inside: true, why: null }, { letter: 'Z:', root: path.join(root, 'big'), inside: true, why: null }],
    only: root,    // nothing outside of it may be touched, whoever asks
    born: false,   // everything in a sandbox was made just now: only the written dates count there
  };
}

const driveOf = (p) => /^(?:\\\\\?\\)?([a-z]):/i.exec(p)?.[1].toUpperCase() ?? null;

function stomachFor(env, p) {
  if (env.stomach) return env.stomach;
  const drive = driveOf(p);
  return !drive || drive === driveOf(env.jaja) ? path.join(env.jaja, 'stomach') : `${drive}:\\.jaja-stomach`;
}

function stomachs(env) {
  if (env.stomach) return [env.stomach];
  const out = [path.join(env.jaja, 'stomach')];
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (letter !== driveOf(env.jaja) && fs.existsSync(`${letter}:\\.jaja-stomach`)) out.push(`${letter}:\\.jaja-stomach`);
  }
  return out;
}

// ---------- which language ----------
/** What Windows itself speaks to the user, and whether another sign disagrees: { lang, sure }. PowerShell must not be asked, it answers English on a Chinese Windows. */
export function systemLang() {
  const read = (key, name) => { try { return /REG_(?:MULTI_)?SZ\s+(.*)/.exec(execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe'), ['query', key, '/v', name], { encoding: 'latin1', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }))?.[1].trim().split('\\0') ?? []; } catch { return []; } };
  // In a sandbox another Windows can be played: "<shown>;<languages the user reads, with commas>".
  const play = process.env.JAJA_SANDBOX && process.env.JAJA_WINDOWS?.split(';').map((l) => l.split(','));
  const desk = 'HKCU\\Control Panel\\Desktop', shown = play ? play[0] : [...read(desk, 'PreferredUILanguages'), ...read(`${desk}\\MuiCached`, 'MachinePreferredUILanguages')], reads = play ? play[1] : read('HKCU\\Control Panel\\International\\User Profile', 'Languages');
  const zh = (l) => /^zh\b/i.test(l), first = shown[0] ?? reads[0] ?? Intl.DateTimeFormat().resolvedOptions().locale;
  return { lang: zh(first) ? 'zh' : 'en', sure: zh(first) || !reads.some(zh) };
}
/** What the user chose in the pet's menu, else what Windows speaks. Whoever had the pet before there was a choice reads Chinese. */
export function chooseLang(env) {
  let saved = 'auto';
  try { saved = JSON.parse(fs.readFileSync(path.join(env.jaja, 'pet', 'pet.json'), 'utf8')).lang ?? 'zh'; } catch { /* not started yet */ }
  const forced = process.env.JAJA_LANG;
  return ['zh', 'en'].includes(forced) ? forced : ['zh', 'en'].includes(saved) ? saved : systemLang().lang;
}

// ---------- never-eat rules: nothing can override these ----------

export const norm = (p) => p.replaceAll('/', '\\').toLowerCase().replace(/^\\\\\?\\/, '').replace(/\\+$/, '');
export function isWithin(p, dir) {
  const [a, b] = [norm(p), norm(dir)];
  return a === b || a.startsWith(b + '\\');
}

const EXACT = {
  'openrouter.bin': '凭据', '.credentials.json': '凭据', 'auth.json': '凭据', '.sandbox-secrets': '凭据', '.netrc': '凭据', '_netrc': '凭据', '.pgpass': '凭据', 'wallet.dat': '凭据',
  'config.toml': '配置', '.claude.json': '配置', '.npmrc': '配置', 'session_index.jsonl': '会话索引',
};
const CODE = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.map', '.md', '.py', '.rs', '.html', '.css'];
// Pictures, films and sound: "secret-santa.png" is a card, not a secret.
const MEDIA = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.mp4', '.mov', '.webm', '.mkv', '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.woff', '.woff2', '.ttf', '.otf'];
const endsAny = (n, list) => list.some((e) => n.endsWith(e));
/** One of the names in EXACT, also with something added: "auth.json.bak-2026", "config.toml (1)". */
const exactName = (n) => { for (const k of Object.keys(EXACT)) if (n === k || (n.startsWith(k) && /[.\-_~#( ]/.test(n[k.length]) && !endsAny(n, CODE))) return EXACT[k]; return null; };

export function forbiddenName(name, isDir) {
  const n = name.toLowerCase();
  if (n === '.git') return tr`Git 仓库数据`;
  if (isDir) return ['.ssh', '.gnupg', '.aws', '.kube'].includes(n) ? tr`凭据` : null;
  const exact = exactName(n);
  if (exact) return tr(exact);
  if (/^settings.*\.json([.\-_~#( ].*)?$/.test(n) && !endsAny(n, CODE)) return tr`配置`;
  if (n === '.env' || n.startsWith('.env.')) return tr`环境变量文件（可能有密钥）`;
  // Package trees are full of source files such as `tokens.js`; only data-like files count as credentials.
  if (!endsAny(n, CODE) && !endsAny(n, MEDIA) && ['credential', 'secret', 'token', 'apikey', 'api_key', 'password'].some((k) => n.includes(k))) return tr`疑似凭据`;
  if (/\.(key|pem|pfx|p12|ppk|kdbx?|ovpn|jks|keystore|gpg)$/.test(n) || (/^id_(rsa|dsa|ecdsa|ed25519)/.test(n) && !n.endsWith('.pub'))) return tr`密钥`;
  if (/(\.(sqlite3?|db|mdb|accdb|pst|ost)|-wal|-shm|-journal)$/.test(n) || (/\.(sqlite3?|db|mdb|accdb|pst|ost)[.\-~]/.test(n) && !endsAny(n, CODE) && !endsAny(n, MEDIA))) return tr`数据库`;
  return null;
}

/** forbiddenName, and "my.key.bak" is as private as "my.key". */
export function privateName(name, isDir) {
  const why = forbiddenName(name, isDir);
  if (why || isDir) return why;
  let n = name.toLowerCase();
  for (;;) {
    const shorter = n.replace(/(\.(bak|tmp|temp|old|new|part|partial|cache|download)|~|#)$/, '');
    if (shorter === n || !shorter) return null;
    n = shorter;
    const inner = forbiddenName(n, false);
    if (inner) return tr`${inner}的备份`;
  }
}

/** Where a path really is, links and short names followed. What does not exist is taken as written. */
export const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };
/**
 * Windows gives folders a second, short name (C:\Users\RUNNER~1), and often names Temp that way when the user's name is long or has a space in it.
 * This spells it out and follows no link, so that a short name is not taken for a link to somewhere else.
 */
export function long(p) {
  if (!p?.includes('~')) return p;
  let at = path.parse(p).root;
  for (const n of p.slice(at.length).split(/[\\/]+/).filter(Boolean)) {
    const q = path.join(at, n);
    let name = n;
    if (/~\d/.test(n)) try { if (!fs.lstatSync(q).isSymbolicLink()) name = path.basename(fs.realpathSync.native(q)); } catch { /* not there: as it is written */ }
    at = path.join(at, name);
  }
  return at;
}
/** A command line, and once more with its short names spelled out: what a program uses has to be found under either name. */
export function spelled(line) {
  let out = line;
  for (const [p] of line.matchAll(/[a-z]:\\(?:[^\\"|<>*?:]+\\)*[^\\"|<>*?:\s]*~\d+[^\\"|<>*?:\s]*/gi)) out = out.replaceAll(p, long(p));
  return out === line ? line : `${line} | ${out}`;
}
const once = (map, key, f) => { if (!map.has(key)) map.set(key, f()); return map.get(key); };
const realOf = (at, p) => { const d = path.dirname(p); return d === p ? p : path.join(once(at.real, d, () => real(d)), path.basename(p)); };

const sessionPlaces = (env) => [path.join(env.codex, 'sessions'), path.join(env.codex, 'archived_sessions'), path.join(env.claude, 'projects'), path.join(env.claude, 'file-history')];
/** The folders that matter, as they are written and as they really are. Made once per look; what is found out about parent folders is kept for that look only. */
export function places(env) {
  const both = (...list) => [...new Set(list.filter(Boolean).flatMap((p) => [norm(p), norm(real(p))]))];
  return {
    whole: both(env.home, env.local, env.temp, env.oldTemp, env.claude, env.codex, env.jaja), ai: both(env.claude, env.codex), own: both(env.jaja, env.stomach),
    live: both(path.join(env.claude, 'sessions')), sessions: both(...sessionPlaces(env)), npx: both(path.join(env.local, 'npm-cache', '_npx')), only: env.only ? both(env.only) : null,
    real: new Map(), bad: new Map(),
  };
}
const inAny = (n, list) => list.some((b) => n === b || n.startsWith(b + '\\'));

function forbiddenDir(at, p) {
  const n = norm(p);
  if (!inAny(n, at.ai)) return null;
  const name = path.win32.basename(n);
  if (['memory', 'memories', 'memories_v2'].includes(name)) return tr`AI 的记忆`;
  if (['skills', 'plugins'].includes(name)) return tr`已安装的技能或插件`;
  return null;
}

function protectedPath(at, target) {
  const p = norm(target);
  if (at.only && !inAny(p, at.only)) return true;
  if (p.length <= 3 || at.whole.includes(p) || inAny(p, at.own) || inAny(p, at.live)) return true;
  if (/^[a-z]:\\\.jaja-stomach(\\|$)/.test(p)) return true;
  return inAny(p, ['c:\\windows', 'c:\\program files', 'c:\\program files (x86)', 'c:\\programdata']);
}

export const guarded = (env, p) => protectedPath(places(env), p);

/** Where a path may not be, whatever it is called: [folder, reason] or null. */
function badPlace(at, p) {
  if (protectedPath(at, p)) return [p, tr`受保护的位置`];
  return once(at.bad, path.dirname(p), () => {
    for (let dir = path.dirname(p); ; dir = path.dirname(dir)) {
      const why = forbiddenDir(at, dir) ?? (path.basename(dir).toLowerCase() === '.git' ? tr`Git 仓库数据` : null);
      if (why) return [dir, why];
      if (dir === path.dirname(dir)) return null;
    }
  });
}

// What people write or draw themselves, and what stands at the top of a project.
export const OWN_WORK = /\.(docx?|xlsx?|pptx?|pdf|od[tsp]|rtf|wps|et|dps|csv|psd|ai|sketch|fig|xd|blend|dwg|dxf|skp|prproj|aep|drp|tex|epub|heic|cr[23]|nef|arw|dng)$/;
const PROJECT = /^(package\.json|pyproject\.toml|cargo\.toml|go\.mod|cmakelists\.txt|.*\.(sln|csproj|xcodeproj|uproject))$/;
// A picture, film or archive lying about by itself may have been opened from a mail; copies the AI tools make of the clipboard and tiny icons are not that.
const LOOSE = /^(?!codex-|claude-).*\.(jpe?g|png|gif|webp|mp4|mov|mkv|mp3|wav|m4a|zip|7z|rar)$/;
// Folders full of other people's packages.
export const FETCHED = /\\(node_modules|site-packages)\\/i;
const COUNT_ON = 200_000;
/** The same thing, untouched: number on the disk, and when it was last written to. */
const markOf = (st) => `${st.dev} ${st.ino} ${st.isDirectory()} ${st.mtimeMs}`;

/**
 * Walk a candidate without following links. blocked = [path, reason] of the first thing that may not be eaten; the size is still
 * counted to the end (least = true: not everything could be counted). work = a document in it, maybe = a sign of a project or a loose
 * picture: what people make themselves. mark = which thing exactly was looked at.
 */
export function survey(env, target, at = places(env)) {
  const out = { bytes: 0, files: 0, newest: null, blocked: null, work: null, maybe: null, mark: null, least: false, real: realOf(at, target) };
  for (const p of new Set([target, out.real])) out.blocked ??= badPlace(at, p);
  if (out.blocked) return out;
  const block = (p, why) => { out.blocked ??= [p, why]; };
  let rootDev = null, born = 0;
  const installs = new Map();
  /** A file that came with a package npx unpacked: it is as old as the install and was not touched since. Its name says nothing about the user then. */
  const cameWithPackage = (p, st) => {
    const m = /^(.*\\_npx\\[^\\]+)\\node_modules\\/.exec(norm(p));
    if (!m || !inAny(m[1], at.npx) || path.basename(p).toLowerCase() === '.git' || exactName(path.basename(p).toLowerCase())) return false;
    const installed = once(installs, m[1], () => { try { return fs.statSync(path.join(m[1], 'node_modules', '.package-lock.json')).birthtimeMs; } catch { return null; } });
    return installed !== null && st.birthtimeMs <= installed + 1000 && st.mtimeMs <= installed + 1000;
  };
  const walk = (p, depth) => {
    if (out.blocked && out.files > COUNT_ON) { out.least = true; return; }
    let st;
    try {
      st = fs.lstatSync(p);
    } catch (e) {
      if (e.code !== 'ENOENT') { block(p, tr`读不了`); out.least = true; }
      return;
    }
    rootDev ??= st.dev;
    out.mark ??= markOf(st);
    if (st.isSymbolicLink() || st.dev !== rootDev) return block(p, tr`链接或挂载点`);
    const isDir = st.isDirectory(), name = path.basename(p), n = name.toLowerCase();
    if (!out.blocked) {
      const why = privateName(name, isDir) ?? (isDir ? forbiddenDir(at, p) : null);
      if (why && (isDir || !cameWithPackage(p, st))) block(p, why);
    }
    // A thing is as new as the newest of: written, made here. Unpacking and copying keep the old written dates.
    if (env.born !== false) born = Math.max(born, st.birthtimeMs);
    if (!isDir) {
      // Only files say when something was last used; a folder's time changes whenever anything is added or removed.
      out.newest = Math.max(out.newest ?? 0, st.mtimeMs);
      out.files += 1;
      out.bytes += st.size;
      if (!out.work && OWN_WORK.test(n.replace(/(\.(bak|tmp|temp|old)|~)$/, '')) && !FETCHED.test(p)) out.work = p;
      if (!out.maybe && ((PROJECT.test(n) && !FETCHED.test(p)) || (depth === 0 && st.size > 50_000 && LOOSE.test(n)))) out.maybe = p;
      return;
    }
    let names;
    try {
      names = fs.readdirSync(p);
    } catch {
      block(p, tr`读不了这个文件夹`);
      out.least = true;
      return;
    }
    for (const x of names) walk(path.join(p, x), depth + 1);
  };
  walk(target, 0);
  // An empty folder has no file to date it; its own time says when it was made or last emptied.
  if (out.newest === null && !out.blocked) {
    try {
      out.newest = fs.lstatSync(target).mtimeMs;
    } catch { /* gone */ }
  }
  if (out.newest !== null) out.newest = Math.max(out.newest, born);
  return out;
}

// ---------- what is running ----------

const NPX = /\\npx-cli\.js\b|\\npm-cli\.js"? +(exec|x)\b/i;
/**
 * "npx jaja-pet": that npx only waits until we are done. It must not count as "npm is running", or no node_modules could ever be touched.
 * list: [{ Id, Parent, At, CommandLine }]; At = when it was started. Gives the numbers of the ones that wait for `pid`, and no other npx.
 * (The place in npm's cache we run from stays protected all the same: our own command line names it.)
 */
export function waitingForUs(list, pid) {
  const by = new Map(list.map((p) => [p.Id, p])), out = new Set();
  // Windows gives the numbers of ended programs away again: a "parent" that is younger than its child is somebody else.
  for (let p = by.get(pid), n = 0; p && n < 32; n++) { const up = by.get(p.Parent); if (!up || up === p || !(up.At <= p.At)) break; if (NPX.test(String(up.CommandLine ?? '').replaceAll('/', '\\'))) out.add(up.Id); p = up; }
  return out;
}
/** Lowercased "name | exe | command line" per process. Throws when the list can't be read: then nothing is cleaned. */
export function runningNow() {
  const script = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; '
    + "Get-CimInstance Win32_Process | Select-Object Name,ExecutablePath,CommandLine,@{n='Id';e={$_.ProcessId}},@{n='Parent';e={$_.ParentProcessId}},@{n='At';e={if ($_.CreationDate) { $_.CreationDate.Ticks }}} | ConvertTo-Json -Compress";
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  let list;
  try {
    list = JSON.parse(execFileSync(exe, ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    throw new Error(tr`读不到正在运行的程序，为了安全这次不清。`);
  }
  if (!Array.isArray(list) || !list.some((p) => p.CommandLine)) throw new Error(tr`读不到正在运行的程序，为了安全这次不清。`);
  // A sandbox is shut: only what names it in its command line can be at work in there.
  const waits = waitingForUs(list, process.pid), box = process.env.JAJA_SANDBOX && norm(long(process.env.JAJA_SANDBOX)), line = (...l) => spelled(l.map((x) => x ?? '').join(' | ').replaceAll('/', '\\')).toLowerCase();
  return list.filter((p) => !waits.has(p.Id) && (!box || line(p.CommandLine).includes(box))).map((p) => line(p.Name, p.ExecutablePath, p.CommandLine));
}

/** Which package tools run right now: their caches stay alone meanwhile. */
export const toolsBusy = (running) => ({
  npm: running.some((l) => l.includes('npm-cli.js') || l.includes('npx-cli.js') || /^np[mx]\.exe/.test(l)),
  pip: running.some((l) => /^(pip|uv|poetry|conda)[\d.]*\.exe/.test(l) || / -m pip\b|\\pip[\d.]*(\.exe|-script\.py)/.test(l)),
  cargo: running.some((l) => /^(cargo|rustc|rust-analyzer)\.exe/.test(l)),
  gyp: running.some((l) => l.includes('node-gyp')),
});
const BUSY_NAME = { npm: 'npm', pip: 'pip', cargo: 'cargo', gyp: 'node-gyp' };

// ---------- what JaJa may eat ----------

export function rules(env) {
  const npm = path.join(env.local, 'npm-cache');
  const c = (...p) => path.join(env.claude, ...p);
  const x = (...p) => path.join(env.codex, ...p);
  const t = (...p) => [env.temp, env.oldTemp].filter(Boolean).map((d) => path.join(d, ...p));
  const rule = (id, label, tier, roots, pick, days, busy = null, match = null) => ({ id, label, tier, roots, pick, days, busy, match });
  // Places where people and programs also put real work: what looks like it is shown apart and never ticked.
  const mixed = (...a) => ({ ...rule(...a), apart: true });
  // Caches that come back by themselves. When one did, clearing it again gains nothing.
  const cache = (...a) => ({ ...rule(...a), regrows: true });
  return [
    cache('npx', tr`npm 临时装的工具（用到会自动重装）`, 'auto', [path.join(npm, '_npx')], 'children', 3, 'referenced'),
    // The cache is one database: eating part of it broke npm on 2026-12-06. Whole or not at all. Not by itself either: npm fills it again within days.
    cache('npm-cache', tr`npm 下载缓存（整个一起清，用到会自动重下）`, 'deep', [npm], 'children', 1, 'npm', (n) => n === '_cacache'),
    rule('claude-scratch', tr`Claude Code 的调试日志、命令快照、待办和图片缓存`, 'auto',
      ['debug', 'shell-snapshots', 'todos', 'statsig', 'image-cache', 'session-env'].map((d) => c(d)), 'children', 1, 'referenced'),
    rule('codex-logs', tr`Codex 7 天前的旧日志`, 'auto', [x('log')], 'children', 7),
    rule('codex-bak', tr`Codex 写配置时留下的 .bak.tmp 残片`, 'auto', [x()], 'children', 1, null, (n) => n.endsWith('.bak.tmp')),
    rule('codex-cache', tr`Codex 缓存（会重新生成）`, 'deep', [x('cache')], 'children', 1),
    rule('codex-tmp', tr`Codex 临时文件夹 .tmp`, 'deep', [x('.tmp')], 'children', 1),
    mixed('claude-temp', tr`Claude Code 的临时工作区（7 天前的）`, 'deep', t('claude'), 'children', 7, 'referenced'),
    mixed('codex-temp', tr`Codex 安装技能留下的临时克隆`, 'deep', t('codex'), 'children', 7, 'referenced'),
    rule('claude-plans', tr`Claude Code 30 天前的计划草稿`, 'deep', [c('plans')], 'children', 30),
    mixed('temp-files', tr`AI 工具文件夹里的零散临时文件`, 'deep', [x(), c(), ...t('claude'), ...t('codex')], 'temp', 1, 'referenced'),
    // Leftovers of any program, not only of AI tools. Everything can be made again or was only meant for a short time.
    mixed('temp-old', tr`系统临时文件夹里 7 天没动过的东西`, 'deep', t(), 'children', 7, 'referenced', (n) => !['claude', 'codex'].includes(n) && !n.startsWith('jaja')),
    rule('crash-dumps', tr`程序崩溃时留下的记录`, 'deep', [path.join(env.local, 'CrashDumps')], 'children', 3, null, (n) => n.endsWith('.dmp')),
    rule('error-reports', tr`Windows 的旧错误报告`, 'deep', ['ReportArchive', 'ReportQueue'].map((d) => path.join(env.local, 'Microsoft', 'Windows', 'WER', d)), 'children', 7),
    cache('pip-cache', tr`pip 下载缓存（用到会自动重下）`, 'deep', [path.join(env.local, 'pip')], 'children', 1, 'pip', (n) => n === 'cache'),
    cache('gyp-cache', tr`node-gyp 编译缓存（用到会自动重下）`, 'deep', [path.join(env.local, 'node-gyp')], 'children', 1, 'gyp', (n) => n === 'cache'),
    cache('cargo-cache', tr`Rust 下载缓存（用到会自动重下）`, 'deep', [path.join(env.home, '.cargo', 'registry')], 'children', 1, 'cargo', (n) => n === 'cache'),
    // The user's own files: shown one by one, never ticked beforehand, never taken by itself.
    rule('temp-own', tr`临时文件夹里像是你自己的文件或项目`, 'ask', [], 'apart', 7),
    rule('old-installers', tr`下载文件夹里 30 天前的安装包`, 'ask', [path.join(env.home, 'Downloads')], 'children', 30, 'referenced', (n) => /\.(exe|msi|msix|appx|msixbundle)$/.test(n)),
    rule('codex-sessions', tr`Codex 30 天前的会话记录`, 'session', [x('sessions')], 'files', 30),
    rule('claude-sessions', tr`Claude Code 30 天前的会话记录`, 'session', [c('projects')], 'files', 30),
    rule('claude-rewind', tr`Claude Code 30 天前的改动备份（用于回退）`, 'session', [c('file-history')], 'files', 30),
  ];
}

// Same list as Czkawka's default temporary-file scan.
const TEMP_ENDINGS = ['#', 'thumbs.db', '.bak', '~', '.tmp', '.temp', '.ds_store', '.crdownload', '.part', '.cache', '.dmp', '.download', '.partial'];

function filesBelow(at, dir, out, skip) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (!forbiddenName(e.name, true) && !forbiddenDir(at, p) && !(skip && inAny(norm(p), skip))) filesBelow(at, p, out, skip);
    } else if (e.isFile()) out.push(p);
  }
}

/**
 * May a rule look into this folder? The tools' homes and Temp themselves may lie elsewhere (people move them to a bigger drive), if the
 * place there still says what it is. Further down a link means: this belongs to somebody else, except for a cache that was moved and kept
 * its name. Downloads is the user's own and only listed.
 */
function reachable(env, root, cache) {
  const says = [[env.temp, /\\te?mp(\\\d+)?$/], ...(env.oldTemp ? [[env.oldTemp, /\\te?mp$/]] : []), [env.claude, /claude[^\\]*$/], [env.codex, /codex[^\\]*$/], [env.local, null], [env.home, null]];
  const base = says.find(([b]) => isWithin(root, b));
  if (!base || (base[1] && !base[1].test(norm(real(base[0]))))) return false;
  if (norm(root) === norm(path.join(env.home, 'Downloads'))) return true;
  for (let d = root; norm(d) !== norm(base[0]); d = path.dirname(d)) {
    try {
      if (fs.lstatSync(d).isSymbolicLink() && !(cache && path.win32.basename(norm(real(d))) === path.win32.basename(norm(d)))) return false;
    } catch { /* not there: nothing to find */ }
  }
  return true;
}

function candidates(env, at, rule) {
  const out = [];
  for (const root of rule.roots) {
    if (!reachable(env, root, rule.regrows)) continue;
    if (rule.pick === 'children') {
      let names;
      try {
        names = fs.readdirSync(root);
      } catch {
        continue;
      }
      for (const n of names) if (!rule.match || rule.match(n.toLowerCase())) out.push(path.join(root, n));
    } else {
      const found = [];
      // Session folders have rules of their own: a .tmp in there is not a loose temporary file.
      filesBelow(at, root, found, rule.pick === 'temp' ? at.sessions : null);
      for (const p of found) if (rule.pick === 'files' || endsAny(path.basename(p).toLowerCase(), TEMP_ENDINGS)) out.push(p);
    }
  }
  return out.sort();
}

export const recently = (days) => tr`最近 ${days} 天内用过`;
function holdReason(rule, p, s, running, busy, now) {
  if (s.blocked) return s.blocked[0] === p ? tr`不能吃：${s.blocked[1]}` : tr`里面有不能吃的东西（${s.blocked[1]}）：${s.blocked[0]}`;
  if (busy[rule.busy]) return tr`${BUSY_NAME[rule.busy]} 正在运行`;
  // A running program may name the item by its id alone, e.g. Claude Code's `--resume=<session id>`.
  const name = path.basename(p).toLowerCase(), ways = [norm(p), norm(s.real)];
  if (rule.busy === 'referenced' && running.some((l) => ways.some((w) => l.includes(w)) || (name.length >= 16 && l.includes(name)))) return tr`有程序正在用`;
  if (s.newest === null) return tr`看不出新旧`;
  if (now - s.newest < rule.days * DAY) return recently(rule.days);
  return null;
}

/** What the log teaches: things the user put back, and things that were taken lately. Both only ever make JaJa more careful. */
function learned(env, now) {
  const back = new Set(), took = new Map();
  for (const l of readLog(env)) {
    const at = Date.parse(l.time);
    if (l.result !== 'ok' || typeof l.path !== 'string') continue;
    // A "no" of the user counts for good; that something was taken only for a month.
    if (l.action === 'restore') back.add(norm(l.path)); else if (l.action === 'eat' && now - at < LEARN_DAYS * DAY) took.set(norm(l.path), at);
  }
  return { back, took };
}

/**
 * Groups of { rule, items: [{ rule, path, bytes, files, newest, least, held, tick, note }] }. held = why it stays; null = can be eaten.
 * tick = taken without being picked one by one; note = what the user should know about it.
 */
export function scan(env, running, tiers, now = Date.now()) {
  const groups = [], apart = [];
  const taken = new Set();
  const isTaken = (p) => {
    for (let q = norm(p); ; q = path.win32.dirname(q)) {
      if (taken.has(q)) return true;
      if (q === path.win32.dirname(q)) return false;
    }
  };
  const busy = toolsBusy(running), at = places(env), { back, took } = learned(env, now);
  for (const rule of rules(env)) {
    // Looked for before the tiers are: what looks like the user's own must not be offered under another name.
    if (rule.pick === 'apart') {
      if (tiers.includes(rule.tier)) groups.push({ rule, items: apart });
      continue;
    }
    if (!tiers.includes(rule.tier)) continue;
    let paths = candidates(env, at, rule);
    // Leave files already covered by another rule to that rule.
    if (rule.pick === 'temp') paths = paths.filter((p) => !isTaken(p));
    const items = [];
    for (const p of paths) {
      const s = survey(env, p, at), n = norm(p), held = holdReason(rule, p, s, running, busy, now);
      const item = { rule: rule.id, path: p, bytes: s.bytes, files: s.files, newest: s.newest, least: s.least, held, tick: false, note: null };
      const own = s.work ?? (rule.apart ? s.maybe : null), says = own === p ? tr`像是你自己的文件` : own && tr`里面有「${path.basename(own)}」`;
      if (rule.apart && own && !held) {
        apart.push({ ...item, rule: 'temp-own', note: says });
        continue;
      }
      if (own) item.note = says;
      else if (back.has(n)) item.note = tr`你放回来过，所以没有替你勾选`;
      else if (rule.regrows && took.has(n)) item.note = tr`${Math.max(1, Math.round((now - took.get(n)) / DAY))} 天前清过，又长回来了，说明还在用`;
      item.tick = !held && !item.note && ['auto', 'deep'].includes(rule.tier);
      items.push(item);
    }
    for (const p of paths) taken.add(norm(p));
    groups.push({ rule, items });
  }
  return groups;
}

export const edible = (g) => g.items.filter((i) => !i.held);
export const sumBytes = (items) => items.reduce((n, i) => n + i.bytes, 0);
export const deepGroups = (env, running, now) => scan(env, running, ['auto', 'deep', 'ask', 'session'], now);
export const ticked = (g) => g.items.filter((i) => i.tick);
/** Ticked by default in the thorough list: never session history, the user's own files, or what was put back or came back. */
export const defaultPicks = (groups) => groups.flatMap((g, i) => (ticked(g).length ? [i + 1] : []));

// ---------- the stomach: moved here, kept 7 days, can be put back ----------

const pad = (n, w = 2) => String(n).padStart(w, '0');
function localTime(d) {
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    + `.${pad(d.getMilliseconds(), 3)}${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}
const batchId = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;

export { log as note };
function log(env, action, source, rule, p, bytes, result) {
  try {
    fs.mkdirSync(env.jaja, { recursive: true });
    fs.appendFileSync(path.join(env.jaja, 'log.jsonl'), JSON.stringify({ time: localTime(new Date()), action, source, rule, path: p, bytes, result }) + '\n');
  } catch { /* a missing log line must not stop a restore */ }
}

// The pet asks for the log and the stomach twice a minute, all day: a file that did not change is not read again.
const kept = new Map();
function unchanged(file, read) {
  const st = fs.statSync(file), mark = `${st.mtimeMs} ${st.size}`, had = kept.get(file);
  if (had?.mark === mark) return had.value;
  const value = read(fs.readFileSync(file, 'utf8'));
  kept.set(file, { mark, value });
  return value;
}

export function readLog(env) {
  try {
    return unchanged(path.join(env.jaja, 'log.jsonl'), (text) => text.split(/\r?\n/).flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    }));
  } catch {
    return [];
  }
}

function writeManifest(dir, m) {
  const tmp = path.join(dir, 'manifest.json.new');
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2));
  fs.renameSync(tmp, path.join(dir, 'manifest.json'));
  kept.delete(path.join(dir, 'manifest.json'));
}

/** Every batch, oldest first: [{ dir, m }]. */
export function batches(env) {
  const out = [];
  for (const stomach of stomachs(env)) {
    let names;
    try {
      names = fs.readdirSync(stomach);
    } catch {
      continue;
    }
    for (const name of names) {
      const dir = path.join(stomach, name);
      try {
        const m = unchanged(path.join(dir, 'manifest.json'), JSON.parse);
        if (m.batch === name && Array.isArray(m.items) && !Number.isNaN(Date.parse(m.created))) out.push({ dir, m });
      } catch { /* not a batch */ }
    }
  }
  return out.sort((a, b) => Date.parse(a.m.created) - Date.parse(b.m.created));
}

export const batchBytes = (m) => sumBytes(m.items.filter((i) => !i.restored));
export const usedBytes = (env) => batches(env).reduce((n, b) => n + batchBytes(b.m), 0);

/**
 * Programs started inside a packaged app (Claude, ChatGPT ...) get a private copy of AppData: what they put into the stomach
 * lands in that copy, where the user's own pet cannot see it and where removing the app deletes it. True when `dir` is such a copy.
 */
export function inPrivateCopy(env, dir) {
  const rel = path.relative(env.local, dir), apps = path.join(env.local, 'Packages');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  let names = [];
  try { names = fs.readdirSync(apps); } catch { /* no packaged apps */ }
  return names.some((n) => fs.existsSync(path.join(apps, n, 'LocalCache', 'Local', rel)));
}

/**
 * Only one program at a time writes into the stomach. A lock left behind by a crash is taken over; whoever works keeps touching
 * its own (work gets a function for that), so a lock nobody touched for a quarter of an hour belongs to nobody.
 */
function locked(env, work) {
  const lock = hold(env);
  try { return work(lock.touch); } finally { lock.release(); }
}
export function hold(env) {
  const file = path.join(env.jaja, '.busy'), end = Date.now() + 2500, mine = `${process.pid} ${Math.random()}`;
  const left = () => {
    try {
      const pid = Number.parseInt(fs.readFileSync(file, 'utf8'), 10), age = Date.now() - fs.statSync(file).mtimeMs;
      if (age > 15 * 60_000) return true;
      if (!pid) return age > 60_000;
      try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
    } catch {
      return false;
    }
  };
  /** Several may see the dead lock at once; only the one that holds this second, very short lock removes it, after one more look. */
  const takeOver = () => {
    const gate = `${file}.take`;
    try {
      fs.writeFileSync(gate, mine, { flag: 'wx' });
    } catch {
      try { if (Date.now() - fs.statSync(gate).mtimeMs > 60_000) fs.rmSync(gate, { force: true }); } catch { /* gone */ }
      return;
    }
    try {
      if (left()) fs.rmSync(file, { force: true });
    } finally {
      fs.rmSync(gate, { force: true });
    }
  };
  fs.mkdirSync(env.jaja, { recursive: true });
  for (;;) {
    try {
      fs.writeFileSync(file, mine, { flag: 'wx' });
      break;
    } catch (e) {
      if (!['EEXIST', 'EPERM', 'EBUSY'].includes(e.code)) throw e;
      if (left()) takeOver();
      else if (Date.now() > end) throw new Error(tr`正在收拾另一批，等它做完再试一次。`);
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  const touch = () => { try { const t = new Date(); fs.utimesSync(file, t, t); } catch { /* the work goes on */ } };
  return { touch, release: () => { try { if (fs.readFileSync(file, 'utf8') === mine) fs.rmSync(file, { force: true }); } catch { /* already gone */ } } };
}
/** Tried out before anything moves: where does a new folder of ours really land? */
export function notAstray(env) {
  const probe = path.join(env.jaja, `.probe-${process.pid}-${Date.now()}`);
  fs.mkdirSync(probe, { recursive: true });
  const astray = inPrivateCopy(env, probe);
  fs.rmdirSync(probe);
  if (astray) throw new Error(tr`现在是在 Claude 之类的应用里面运行的，收走的东西会放错地方，所以没有动。请自己从文件夹或「开始」菜单里打开它。`);
}

/** Move items into a new batch. Every item is checked again right before it moves. */
export const eat = (env, items, source) => locked(env, (touch) => move(env, items, source, touch));
function move(env, items, source, touch) {
  const report = { eaten: [], skipped: [], full: false };
  let now = new Date();
  while (stomachs(env).some((s) => fs.existsSync(path.join(s, batchId(now))))) now = new Date(now.getTime() + 1);
  const id = batchId(now), at = places(env), session = new Set(rules(env).filter((r) => r.tier === 'session').map((r) => r.id));
  const open = new Map();
  let count = 0;   // one count for all drives: a number names one thing only
  notAstray(env);
  let used = usedBytes(env);
  // Little time may pass between looking at a thing and moving it: only so many are written down ahead, and what waited longer than this is looked at again.
  const AHEAD = 40, AHEAD_MS = 300, plan = [];
  /** Move what is planned. All of it was written into the manifests first, so a crash can never leave something in the stomach without a record of where it came from. */
  const flush = () => {
    if (!plan.length) return;
    const dirs = new Set(plan.map((q) => q.dir));
    for (const d of dirs) writeManifest(d, open.get(d));
    let failed = false;
    for (const { dir, entry, saw, at: when } of plan.splice(0)) {
      try {
        const same = () => { const s = survey(env, entry.original); return !s.blocked && s.bytes === saw.bytes && s.files === saw.files && s.newest === saw.newest && s.work === saw.work; };
        if (markOf(fs.lstatSync(entry.original)) !== saw.mark || (Date.now() - when > AHEAD_MS && !same())) throw Object.assign(new Error('changed'), { code: 'CHANGED' });
        fs.mkdirSync(path.dirname(entry.stored), { recursive: true });
        fs.renameSync(entry.original, entry.stored);
      } catch (e) {
        const m = open.get(dir);
        m.items.splice(m.items.indexOf(entry), 1);
        failed = true;
        used -= entry.bytes;
        try {
          fs.rmdirSync(path.dirname(entry.stored));
        } catch { /* leave it */ }
        const why = ['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? tr`正在被占用` : e.code === 'ENOENT' ? tr`已经不在了` : e.code === 'CHANGED' ? tr`刚刚又被用过` : tr`移动失败：${e.code ?? e.message}`;
        log(env, 'eat', source, entry.rule, entry.original, entry.bytes, why);
        report.skipped.push([entry.original, why]);
        continue;
      }
      log(env, 'eat', source, entry.rule, entry.original, entry.bytes, 'ok');
      report.eaten.push(entry);
    }
    if (failed) for (const d of dirs) writeManifest(d, open.get(d));
  };
  for (const item of items) {
    touch();
    const s = survey(env, item.path, at);
    // What the user feeds by hand is their own choice; what a rule found must still be what the rule saw.
    if (source !== 'feed' && !session.has(item.rule) && (inAny(norm(item.path), at.sessions) || inAny(norm(s.real), at.sessions))) s.blocked ??= [item.path, tr`会话记录`];
    if (!s.blocked && item.newest != null && (s.newest ?? Infinity) > item.newest) {
      report.skipped.push([item.path, s.newest === null ? tr`已经不在了` : tr`刚刚又被用过`]);
      continue;
    }
    if (s.blocked) {
      report.skipped.push([item.path, tr`${s.blocked[1]}：${s.blocked[0]}`]);
      continue;
    }
    if (used + s.bytes > CAP_BYTES) {
      report.full = true;
      report.skipped.push([item.path, s.bytes > CAP_BYTES ? tr`比肚子还大（5 GB）` : tr`肚子满了（5 GB）`]);
      continue;
    }
    // Kept on the drive where it really is: a folder may be a link to another drive.
    const dir = path.join(stomachFor(env, s.real), id);
    if (!open.has(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      open.set(dir, { batch: id, source, created: localTime(now), items: [] });
    }
    const m = open.get(dir), n = ++count;
    const entry = { n, original: item.path, stored: path.join(dir, 'items', String(n), path.basename(item.path)), rule: item.rule, bytes: s.bytes, files: s.files, restored: false };
    m.items.push(entry);
    plan.push({ dir, entry, saw: s, at: Date.now() });
    used += s.bytes;
    if (plan.length >= AHEAD || Date.now() - plan[0].at > AHEAD_MS) flush();
  }
  flush();
  for (const [dir, m] of open) if (!m.items.length) fs.rmSync(dir, { recursive: true, force: true });
  return report;
}

function exists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e) {
    return e.code !== 'ENOENT';
  }
}

/** The original path, or "name (JaJa 恢复 1)" when something new already sits there. */
function freeName(original) {
  if (!exists(original)) return original;
  const { dir, name, ext } = path.parse(original);
  for (let i = 1; ; i++) {
    const p = path.join(dir, tr`${name} (JaJa 恢复 ${i})${ext}`);
    if (!exists(p)) return p;
  }
}

/** Move out of the stomach without ever replacing anything: Windows itself refuses a second name for a file when the name is taken. */
function place(stored, original) {
  const st = fs.lstatSync(stored);
  for (let i = 0; i < 100; i++) {
    const target = freeName(original);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (st.isDirectory()) {   // a folder that holds something is never replaced
      fs.renameSync(stored, target);
      return target;
    }
    try {
      fs.linkSync(stored, target);
    } catch (e) {
      if (e.code === 'EEXIST') continue;
      try {   // a drive without such second names (USB sticks): a copy that refuses to replace
        fs.copyFileSync(stored, target, fs.constants.COPYFILE_EXCL);
      } catch (e2) {
        if (e2.code === 'EEXIST') continue;
        throw e2;
      }
    }
    try {
      fs.unlinkSync(stored);
    } catch (e) {
      fs.unlinkSync(target);
      throw e;
    }
    if (!(st.mode & 0o200)) try { fs.chmodSync(target, st.mode); } catch { /* only the write protection */ }
    return target;
  }
  throw new Error(tr`原来的位置一直被占着`);
}

/** Put items back. only = one item number, or null for the whole batch; original = where that item was (older lists used the same number on two drives). */
export const restore = (env, batch, only = null, original = null) => locked(env, (touch) => putBack(env, batch, only, original, touch));
function putBack(env, batch, only, original, touch) {
  const found = batches(env).filter((b) => b.m.batch === batch);
  if (!found.length) throw new Error(tr`没有找到批次 ${batch}`);
  const done = [];
  const problems = [];
  for (const { dir, m } of found) {
    let unsaved = 0;
    for (const item of m.items) {
      if (item.restored || (only !== null && item.n !== only) || (original !== null && norm(item.original) !== norm(original))) continue;
      const stored = path.join(dir, 'items', String(item.n), path.basename(item.original));
      try {
        touch();
        const target = place(stored, item.original);
        item.restored = true;
        if (++unsaved >= 40) { writeManifest(dir, m); unsaved = 0; }
        log(env, 'restore', m.source, item.rule, target, item.bytes, 'ok');
        done.push(target);
      } catch (e) {
        problems.push(tr`${item.original}：${e.code ?? e.message}`);
      }
    }
    if (unsaved) writeManifest(dir, m);
  }
  return { done, problems };
}

/**
 * After a crash or a power cut the lists may name things that were never moved (the list is written first). Those entries go; what is
 * in the stomach stays. Returns how many went.
 */
export const settle = (env) => (batches(env).some((b) => over(b) || b.m.items.some((i) => missing(b.dir, i))) ? locked(env, () => tidyLists(env)) : 0);
/** Everything in it was put back, and that is a while ago: only an empty shell. */
const over = (b) => b.m.items.every((i) => i.restored) && Date.now() - Date.parse(b.m.created) >= KEEP_DAYS * DAY;
const missing = (dir, i) => !i.restored && !exists(path.join(dir, 'items', String(i.n), path.basename(i.original)));
function tidyLists(env) {
  let gone = 0;
  for (const { dir, m } of batches(env)) {
    if (over({ m }) && dropEmpty(dir)) continue;
    const lost = m.items.filter((i) => missing(dir, i));
    if (!lost.length) continue;
    gone += lost.length;
    m.items = m.items.filter((i) => !lost.includes(i));
    for (const i of lost) log(env, 'settle', m.source, i.rule, i.original, i.bytes, tr`没有搬成，已从清单里去掉`);
    if (m.items.length || !dropEmpty(dir)) writeManifest(dir, m);
  }
  return gone;
}

export const expired = (env, now = Date.now()) => batches(env).filter((b) => now - Date.parse(b.m.created) >= KEEP_DAYS * DAY);

/** Remove the folder of a batch when nothing but empty folders and its list is left in it. */
function dropEmpty(dir) {
  const tryTo = (f) => { try { f(); return true; } catch { return false; } }, box = path.join(dir, 'items');
  tryTo(() => { for (const n of fs.readdirSync(box)) tryTo(() => fs.rmdirSync(path.join(box, n))); fs.rmdirSync(box); });
  let left = [];
  if (!tryTo(() => { left = fs.readdirSync(dir).filter((n) => !/^manifest\.json(\.new)?$/.test(n)); }) || left.length) return false;
  kept.delete(path.join(dir, 'manifest.json'));
  return tryTo(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }));
}

/** Things the user dragged onto the pet are their own files, not AI garbage: never deleted together with it. */
export const isFed = (b) => b.m.source === 'feed';

/**
 * Really delete batches older than 7 days, either AI garbage or (fed = true) the user's own fed files. Only after the user agreed.
 * only = [batch ids]: exactly these, whatever they are and however old: the user picked them one by one and confirmed.
 */
export const digest = (env, options = {}) => locked(env, (touch) => remove(env, options, touch));
/** Exactly what is on the lists goes, one by one; anything else that lies in those folders stays. */
function remove(env, { fed = false, only = null, now = Date.now() }, touch) {
  const out = [];
  const list = only ? batches(env).filter((b) => only.includes(b.m.batch)) : expired(env, now).filter((b) => isFed(b) === fed);
  for (const { dir, m } of list) {
    const box = path.join(dir, 'items'), gone = [], had = m.items.some((i) => !i.restored);
    let why = null;
    for (const i of m.items.filter((x) => !x.restored)) {
      touch();
      try {
        fs.rmSync(path.join(box, String(i.n), path.basename(i.original)), { recursive: true, force: true, maxRetries: 2 });
        gone.push(i);
      } catch (e) {
        why = e.code ?? e.message;
      }
    }
    m.items = m.items.filter((i) => !gone.includes(i));
    const bytes = sumBytes(gone);
    if (why) log(env, 'digest', m.source, '-', dir, batchBytes(m), tr`失败：${why}`);
    const dropped = !why && dropEmpty(dir);
    if (!dropped) writeManifest(dir, m);
    if (had ? !gone.length : !dropped) continue;
    log(env, 'digest', m.source, '-', dir, bytes, 'ok');
    out.push({ batch: m.batch, bytes });
  }
  return out;
}

/**
 * Whitelist garbage only. Small things first, up to the limit; what does not fit is left to the user (big).
 * Returns { kind: 'nothing' | 'dry' | 'big' | 'ate', groups, big, bytes, files, report }.
 */
export function auto(env, running, { dryRun = false, bigOk = false, now = Date.now() } = {}) {
  const groups = scan(env, running, ['auto'], now), items = groups.flatMap(ticked).sort((a, b) => a.bytes - b.bytes);
  const small = [], big = [], files = (l) => l.reduce((n, i) => n + i.files, 0);
  for (const i of items) (bigOk || (sumBytes(small) + i.bytes <= AUTO_MAX_BYTES && files(small) + i.files <= AUTO_MAX_FILES) ? small : big).push(i);
  const told = small.length ? small : big, out = { groups, big, bytes: sumBytes(told), files: files(told) };
  if (!items.length) return { kind: 'nothing', ...out };
  if (dryRun) return { kind: 'dry', ...out };
  return small.length ? { kind: 'ate', ...out, report: eat(env, small, 'auto') } : { kind: 'big', ...out };
}

export function human(bytes) {
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < 3) {
    v /= 1024;
    u += 1;
  }
  return u ? `${v.toFixed(1)} ${['B', 'KB', 'MB', 'GB'][u]}` : `${bytes} B`;
}
