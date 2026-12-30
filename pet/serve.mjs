// The pet's head: talks to host.ps1 (the window) in JSON lines over stdin/stdout.
// The window only shows pictures and reports what the user does; every decision is made here. No AI is called and nothing is sent anywhere.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as J from '../lib.mjs';
import * as S from '../space.mjs';
import * as V from '../move.mjs';
import * as Q from '../squeeze.mjs';
import * as G from '../guard.mjs';
import * as P from '../plan.mjs';
import * as A from './art.mjs';
import { sheet as drawn } from './sheets.mjs';
import * as M from './mine.mjs';
import { Home } from './home.mjs';
import * as B from './brain.mjs';
import { Watcher } from './watch.mjs';
import * as T from './trace.mjs';
import { png } from './png.mjs';
import { tr, setLang, english, LANGS } from '../lang.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.dirname(path.dirname(HERE));
const SANDBOX = process.env.JAJA_SANDBOX;
/** Started for the page alone ("node jaja.mjs page"): no pet, no guard, nothing by itself, and it ends when the page is closed. */
const PAGE = process.argv[2] === 'page';
const env = SANDBOX ? J.sandboxEnv(SANDBOX) : J.systemEnv();
/** Now and, through the environment, for every helper that is started from here. */
const speak = (l) => { setLang(l); process.env.JAJA_LANG = l; };
const FORCED = process.env.JAJA_LANG;
speak(J.chooseLang(env));
const DIR = path.join(env.jaja, 'pet');
const FILE = path.join(DIR, 'pet.json'), SPACE = path.join(DIR, 'space.json');
const SHEETS = path.join(DIR, 'sheets'), MINE = path.join(DIR, 'mine');
const STARTUP = path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'JaJa Pet.lnk');
const VERSION = crypto.createHash('sha1').update(Buffer.concat(['art', 'rig', 'sheets', 'bake', 'mine'].map((n) => fs.readFileSync(path.join(HERE, n + '.mjs'))))).digest('hex').slice(0, 8);
const MIN = 60_000, HOUR = 60 * MIN;
const MB = 1024 * 1024;
// Soon after an AI finished, so that one sees what belongs together; what is eaten then is days old, nobody is using it.
const AUTO_EVERY = 3 * HOUR, AFTER_AI = 20_000, AUTO_GAP = HOUR;

// ASCII only on the wire, so no code page can break it.
const send = (m) => (PAGE && !SANDBOX ? m.t === 'open' && browse(m.url) : wire(m));
const browse = (url) => spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
const wire = (m) => process.stdout.write(JSON.stringify(m).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n');
let shift = 0;   // tests move the clock
const now = () => Date.now() + shift;

// ---------- what is remembered ----------
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeJson(p, o) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(p + '.new', JSON.stringify(o, null, 2));
  fs.renameSync(p + '.new', p);
}
// met: it has said what it is for. squash: may squeeze by itself while the user is away; asked for once (askedSquash), after the first time by hand.
const cfg = Object.assign({ animal: 'capy', color: 'natural', size: 3, hat: 'auto', name: null, walk: true, auto: true, keys: true, shy: true, watch: true, odd: true, squash: false, askedSquash: false, met: false, dnd: false, hidden: false, digest: false, pos: null, lastAuto: 0, lastFull: 0, lastBig: 0, lastHot: 0, lastLook: 0, lastOld: 0, lastSquash: 0, lastPress: 0, lastLow: 0, lastFest: '', later: 0, lang: 'auto' }, readJson(FILE));
// Older than the choice of a language: this user reads Chinese.
if (readJson(FILE)?.lang === undefined && fs.existsSync(FILE)) cfg.lang = 'zh';
// Until 0.10 the name was kept in a file of its own, which stays as it is.
cfg.name ??= String(readJson(path.join(DIR, 'life.json'))?.name ?? '');
const save = () => { if (!PAGE) writeJson(FILE, cfg); };   // the pet may be running beside the page: its settings are its own
/** Not a word by itself now: the user wants quiet, or nobody would see it. (The guard has its own way, see alarm.) */
const quietly = () => cfg.dnd || cfg.hidden;
const isMine = (a) => typeof a === 'string' && a.startsWith('my-');
if (!(cfg.animal in A.ANIMALS) && !(isMine(cfg.animal) && M.listMine(MINE).some((m) => 'my-' + m.id === cfg.animal))) cfg.animal = 'capy';
const status = () => B.status(J.readLog(env), now());

/** The name it answers to: its own, else the one given to the photo, else its kind. */
const petName = () => cfg.name || (isMine(cfg.animal) ? M.listMine(MINE).find((m) => 'my-' + m.id === cfg.animal)?.name : tr(A.ANIMALS[cfg.animal].name)) || 'JaJa';
/** What was squeezed and is still there: { list, saved } with the stomach's share in `saved`. Every look around corrects the list (Q.recount). */
function pressed() {
  const list = Q.squeezed(env).filter((e) => e.saved > 0 && fs.existsSync(e.path)).sort((a, b) => b.saved - a.saved), inside = Q.bellySaved(env);
  return { list, inside, saved: list.reduce((n, e) => n + e.saved, 0) + inside };
}

// ---------- pictures ----------
const festivalHat = () => B.festival(now())?.hat ?? 'own';
const wears = () => (cfg.hat === 'auto' ? festivalHat() : cfg.hat);
function sheet(step) {
  if (isMine(cfg.animal)) return photo(step);
  const it = { animal: cfg.animal, color: cfg.color, hat: wears() };
  const key = `${VERSION}-${it.animal}-${it.color}-${it.hat}-${step}`, file = path.join(SHEETS, key + '.png'), info = path.join(SHEETS, key + '.json');
  if (!fs.existsSync(file) || !fs.existsSync(info)) {
    fs.mkdirSync(SHEETS, { recursive: true });
    const s = drawn(it, step);
    fs.writeFileSync(file, s.png);
    fs.writeFileSync(info, JSON.stringify({ cols: s.cols, w: A.W, h: A.H, ground: A.GROUND, top: A.topOf(it), anims: s.anims }));
  }
  return { key: key + cfg.size, file, px: cfg.size, gap: 3, faces: 0, ...readJson(info) };
}
let mine = null;   // the photo pet in use: { id, rev, name, size, m: its measures }
function photo(step) {
  const id = cfg.animal.slice(3);
  if (mine?.id !== id || mine.size !== cfg.size) { const p = M.loadMine(MINE, id); mine = { id, rev: p.rev, name: p.rig.name, fat: p.rig.fat, size: cfg.size, m: M.measure(p, cfg.size) }; }
  const { per, tops, ...m } = mine.m, hat = wears(), at = mine.fat ? step : 0, key = `${VERSION}-my-${id}-${mine.rev}-${hat}-${per}-${at}`;
  return { key: key + cfg.size, dir: path.join(SHEETS, key), cols: 1, ...m, top: tops[hat] ?? tops.none, anims: M.timeline().anims, step: at };
}
// Drawn first: what is needed at once, then answers to the user, then the rest.
const FIRST = ['idle4', 'jump', 'eat', 'chew', 'gulp', 'pat', 'wave', 'stroke', 'work', 'press', 'done', 'held', 'land', 'wait', 'walk', 'tapL', 'tapR'];
let baker = null, wish = [], missed = 0;
/** Have the pictures of a photo pet drawn: `hops` = the body sizes it passes through on the way to the shown one. */
function draw(hops = []) {
  if (!isMine(cfg.animal)) return;
  const all = [...new Set([...FIRST, ...Object.keys(M.timeline().anims).filter((n) => !A.ODDS.includes(n)), ...A.ODDS])].filter((n) => n !== 'idle');
  const jobs = [...hops.map((s) => [s, ['grow', 'shrink', 'idle4']]), [sheet(shown), all]].map(([s, names]) => ({ mine: MINE, id: mine.id, rev: mine.rev, dir: s.dir, step: s.step, hat: wears(), per: mine.m.per, names: names.filter((n) => !fs.existsSync(path.join(s.dir, n + '.txt'))) })).filter((j) => j.names.length);
  if (!jobs.length) return;
  wish = jobs;
  if (!baker) {
    const c = baker = fork(path.join(HERE, 'bake.mjs'), ['bake'], { windowsHide: true, stdio: 'ignore' });
    c.on('message', (m) => { if (m.done) { wish = []; missed = 0; tidy(); } if (m.bye) c.kill(); });
    // It is ended when it is idle; what was asked for in that very moment is asked for again.
    c.on('exit', () => { if (baker === c) baker = null; if (wish.length && ++missed < 3) draw(); });
    c.on('error', () => { if (baker === c) baker = null; });
  }
  try { baker.send(jobs); } catch { /* it is just ending; see above */ }
}
/** Old pictures go: other versions at once, photo pets when they take more than 90 MB (they can be drawn again any time). */
function tidy() {
  let names = [];
  try { names = fs.readdirSync(SHEETS); } catch { return; }
  const now = isMine(cfg.animal) ? path.basename(sheet(shown).dir) : '', dirs = [];
  for (const n of names) {
    const p = path.join(SHEETS, n);
    try {
      if (!n.startsWith(VERSION)) { fs.rmSync(p, { recursive: true, force: true }); continue; }
      const st = fs.statSync(p);
      if (st.isDirectory()) dirs.push({ p, n, at: st.mtimeMs, bytes: fs.readdirSync(p).reduce((s, x) => s + fs.statSync(path.join(p, x)).size, 0) });
    } catch { /* next time */ }
  }
  let sum = 0;
  for (const d of dirs.sort((x, y) => (y.n === now) - (x.n === now) || y.at - x.at)) { sum += d.bytes; if (sum > 90e6 && d.n !== now) try { fs.rmSync(d.p, { recursive: true, force: true }); } catch { /* next time */ } }
}

// ---------- mood ----------
const watcher = new Watcher(env), turns = new T.Turns(path.join(DIR, 'turns.jsonl'));
let shown = 0, mood = null, tasting = false, offer = null, moving = null;
const busy = () => !!moving && !moving.over;
/** What it does while nothing happens. */
const baseOf = () => (tasting || offer ? 'sniff' : busy() && ['squeeze', 'carry'].includes(moving.what) && !moving.calm ? 'press' : cfg.dnd ? 'dnd' : (cfg.watch && mood) || (busy() ? 'work' : 'idle'));
/** Something absurd about every eighth time, so that it stays a surprise. */
const idles = (s) => (cfg.odd ? [...Array(8).fill(usual(s)).flat(), ...A.ODDS] : usual(s));
const usual = (s) => ['look', 'yawn', 'hum', 'look', 'sneeze', 'stretch', 'dance', 'butterfly', ...(s.step >= 7 ? ['full', 'rub'] : s.step >= 4 ? ['rub'] : [])];
const sayItem = (text, extra = {}) => ({ say: text, ms: 6500, ...extra });

/** Queue items that take the body from the shown step to the real one, in at most four visible hops. */
function bodyHops(to) {
  const from = shown, hops = Math.min(4, Math.abs(to - from)), out = [];
  for (let i = 1; i <= hops; i++) out.push({ play: to > from ? 'grow' : 'shrink', sheet: sheet(Math.round(from + ((to - from) * i) / hops)) });
  shown = to;
  if (hops) draw(out.slice(0, -1).map((h) => h.sheet));
  return out;
}
function queue(...items) { const s = status(); send({ t: 'queue', items: items.flat(), base: baseOf(), idles: idles(s) }); }
/** Answer to something the user just did: drop whatever is still waiting to be played. */
function answer(...items) { send({ t: 'clear' }); queue(...items); }

// ---------- menu ----------
let lastMenu = '';
const BOTH = '语言 / Language';   // the one who needs it cannot read the other words
function menu(force = false) {
  const radio = (key, entries) => entries.map(([value, label]) => ({ label, on: cfg[key] === value, send: { t: 'set', key, value } }));
  const toggle = (key, label) => ({ label, on: !!cfg[key], send: { t: 'set', key, value: !cfg[key] } });
  const old = oldOnes(), photos = M.listMine(MINE), disk = diskOf(env.local), inside = J.batches(env).filter((b) => b.m.items.some((i) => !i.restored)), full = inside.reduce((n, b) => n + J.batchBytes(b.m), 0), left = disk ? tr`${disk.drive[0]} 盘还剩 ${J.human(disk.free)}` : petName();
  const m = { t: 'menu', items: [
    { label: left, off: true },
    { label: room >= 20 * MB ? tr`腾地方（约 ${J.human(room)}）` : tr`腾地方`, send: { t: 'home', tab: 'clean' } },
    { label: tr`要多少地方？说个数`, send: { t: 'askroom' } },
    { label: tr`吃掉 AI 掉的渣`, send: { t: 'clean' } },
    ...(inside.length ? [{ label: tr`肚子（${J.human(full)}）`, items: [{ label: tr`看看里面有什么`, send: { t: 'home', tab: 'belly' } }, { label: tr`吐出上一批`, send: { t: 'undo' } }, ...(old.length ? [{ label: tr`真正删除满 7 天的垃圾（${J.human(old.reduce((n, b) => n + J.batchBytes(b.m), 0))}）`, send: { t: 'digest' } }] : [])] }] : []), null,
    { label: tr`样子`, items: [
      { label: cfg.name ? tr`改名字` : tr`起名字`, send: { t: 'askname' } }, { label: tr`动物`, items: [...radio('animal', [...Object.entries(A.ANIMALS).map(([k, v]) => [k, tr(v.name)]), ...photos.map((p) => ['my-' + p.id, tr`${p.name}（照片）`])]), null, { label: tr`用照片做一个……`, send: { t: 'home', tab: 'make' } }] },
      ...(isMine(cfg.animal) ? [] : [{ label: tr`颜色`, items: radio('color', Object.entries(A.COLOR_NAMES).map(([k, v]) => [k, tr(v)])) }]),
      { label: tr`帽子`, items: radio('hat', [['auto', tr`跟着节日换`], ['none', tr`不戴`], ...Object.entries(A.HATS).map(([k, h]) => [k, tr(h.name)])]) }, { label: tr`大小`, items: radio('size', [[2, tr`小`], [3, tr`中`], [4, tr`大`]]) }] },
    { label: tr`习惯`, items: [
      toggle('squash', tr`我不在时自己压扁旧文件`), toggle('auto', tr`AI 忙完后自动清理`), toggle('digest', tr`满 7 天的垃圾自动删掉`), toggle('watch', tr`看着 AI 干活，好了叫我`), null,
      toggle('keys', tr`跟着我打字`), toggle('walk', tr`偶尔走动`), toggle('odd', tr`偶尔抽象一下`), toggle('shy', tr`全屏时躲起来`),
      ...(SANDBOX ? [] : [{ label: tr`开机自动出现`, on: fs.existsSync(STARTUP), host: 'startup' }])] },
    toggle('dnd', tr`勿扰`), { label: BOTH, items: radio('lang', [['auto', tr`跟着 Windows`], ['zh', '中文'], ['en', 'English']]) }, null,
    { label: tr`藏起来，硬盘出事才叫我`, host: 'hide' }, { label: tr`退出`, host: 'exit' },
  ], tray: { show: tr`显示小宠物`, exit: tr`退出`, tip: `${petName()} · ${left}` } };
  const text = JSON.stringify(m);
  if (force || text !== lastMenu) { lastMenu = text; send(m); }
}

function look() {
  const s = status();
  shown = s.step;
  draw();
  send({ t: 'look', sheet: sheet(shown), size: cfg.size, walk: cfg.walk && !cfg.dnd, keys: cfg.keys && !cfg.dnd, shy: cfg.shy, hidden: cfg.hidden, pos: cfg.pos, base: baseOf(), idles: idles(s) });
  menu(true);
}

// ---------- what is dropped on it: eat it, or only squeeze it ----------
let food = null, foodId = 0;
const quoted = (names) => names.map((n) => tr`「${n}」`).join(english() ? ', ' : '');
const list = (names, most = english() ? 30 : 18) => quoted(names.slice(0, 2).map((n) => (n.length > most ? n.slice(0, most - 1) + '…' : n))) + (names.length > 2 ? tr` 等 ${names.length} 项` : '');

async function check(paths) {
  const id = ++foodId;
  food = null;
  const c = B.checkFood(env, paths, APP), big = paths.filter((p) => J.sumBytes(c.items.filter((i) => J.norm(i.path) === J.norm(p))) >= 5 * MB || c.refused.some(([n]) => n === path.basename(p)));
  const why = c.refused.slice(0, 2).map(([n, w]) => tr`${n}（${w}）`).join(tr`、`), no = why && tr`\n不敢吃：${why}`;
  let can = { paths: [], saves: 0 };
  if (big.length) {
    answer({ play: 'think' }, sayItem(tr`让我看看……`, { ms: 60_000 }));
    try { can = await chore('guess', { paths: big }); } catch { /* then it can only be eaten */ }
    if (id !== foodId) return;   // something else was dropped meanwhile
  }
  const press = can.saves >= 5 * MB ? [{ label: tr`压扁`, send: { t: 'press', id } }] : [], none = { label: tr`不用了`, send: { t: 'cancel' } };
  food = { id, ...c, press: can.paths };
  if (!c.items.length && !press.length) return answer(sayItem(`${B.line('refuse')}\n${why}`, { ms: 9000 }), { play: 'refuse' });
  if (!c.items.length) return answer({ ...sayItem(tr`这个我不敢吃：${why}。\n不过可以压扁，腾出约 ${J.human(can.saves)}：\n东西一样不少，照样能打开。`, { ms: 60_000 }), buttons: [...press, none] }, { play: 'think' });
  answer({ ...sayItem(press.length ? tr`${list(c.items.map((i) => path.basename(i.path)))}一共 ${J.human(c.bytes)}。\n还要用就压扁：照样能打开，腾出约 ${J.human(can.saves)}。\n不要了就吃掉：随时能吐出来。${no}` : tr`要我吃掉${list(c.items.map((i) => path.basename(i.path)))}吗？\n共 ${J.human(c.bytes)}，先放在肚子里，随时能吐出来。${no}`, { ms: 60_000 }),
    buttons: [...press, { label: tr`吃掉`, send: { t: 'eat', id } }, none] }, { play: 'think' });
}
function press(id) {
  if (food?.id !== id || !food.press.length) return;
  const picks = food.press.map((p) => ({ path: p, kind: 'own', label: path.basename(p) }));
  food = null;
  send({ t: 'clear' });   // it jumps on the heap at once
  squeeze(picks, { dropped: true });
}

function eat(id, sure) {
  if (!food || food.id !== id) return;
  if (food.big && !sure) return answer({ ...sayItem(tr`这顿真的很多（${J.human(food.bytes)}，${food.files} 个文件），确定吗？`, { ms: 60_000 }), buttons: [{ label: tr`确定`, send: { t: 'eat', id, sure: true } }, { label: tr`算了`, send: { t: 'cancel' } }] });
  const f = food;
  food = null;
  meal(J.eat(env, f.items, 'feed'));
}

/** Show a meal the user fed it: chewing, and the body getting rounder. */
function meal(r) {
  if (!r.eaten.length) return queue({ play: 'refuse' }, sayItem(tr`没吃到：${r.skipped[0]?.[1] ?? tr`不知道为什么`}`));
  const s = status(), bytes = J.sumBytes(r.eaten), big = bytes >= 100 * MB || r.eaten.length >= 20;
  const text = tr`${B.line(big ? 'ateBig' : 'ate')}\n吃了 ${r.eaten.length} 项，${J.human(bytes)}。` + (r.skipped.length ? tr`\n有 ${r.skipped.length} 项没吃：${r.skipped[0][1]}` : '');
  answer({ play: 'eat' }, big ? { play: 'eat' } : [], { play: 'chew' }, { play: 'gulp' },
    { ...sayItem(text, { ms: 14_000, soft: true }), buttons: [spitOut()] }, bodyHops(s.step), { play: s.step >= 7 ? 'full' : big ? 'burp' : 'rub' });
  settled();
}
/** After a meal: what lies in the stomach is squeezed there, so that it makes room at once and not only after seven days. */
function settled() { menu(); chore('belly').then(() => menu(), () => { /* after the next meal */ }); }
const spitOut = () => ({ label: tr`吐出来`, send: { t: 'undo', batch: J.batches(env).at(-1)?.m.batch } });

// What it finds by itself lies on the floor as a small pile: it notices it, walks over, eats it bite by bite, says who left it, and walks back.
const stageOf = (bytes) => (bytes >= 100 * MB ? 0 : bytes >= 5 * MB ? 1 : 2);
/** The pile, in the colours of those who left it. `reach` = how far from its middle the pet stands when it eats (cells), `far` = how far it has to walk first. */
function pileItem(groups, bytes, ms) {
  const who = T.colours(groups), { w, h, n } = A.PILE, file = path.join(SHEETS, `${VERSION}-pile-${who.join('-')}.png`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(SHEETS, { recursive: true });
    fs.writeFileSync(file, png(w, h * n, Buffer.concat(Array.from({ length: n }, (_, i) => A.pile(who, i)))));
  }
  const s = sheet(shown), wide = s.half ? s.half[0] + (s.half[1] - s.half[0]) * (s.step / (A.STEPS - 1)) ** 0.9 : A.halfWidth(shown), from = stageOf(bytes);
  return { pile: { file, w, h, n, from, reach: Math.ceil(wide) + [12, 9, 8][from], far: cfg.walk ? 30 : 0, ms } };
}
const walkOver = [{ play: 'notice', side: true }, { go: 'pile' }], leave = [{ pile: null }, { go: 'home' }];
/** Eat what lies there. `lying`: the pile is on the floor already and it stands beside it. `quiet`: a few crumbs are not worth a word. */
function feast(r, { lying = false, quiet = false, hot = '' } = {}) {
  const s = status(), bytes = J.sumBytes(r.eaten), groups = T.trail(r.eaten, turns), top = groups[0];
  const text = [top.ai ? B.line('crumbs').replace('%', top.label) : B.line('clean'), groups.length === 1 && top.ai ? tr`一共 ${T.size(top)}。` : T.lines(groups), hot,
    r.skipped.length ? tr`有 ${r.skipped.length} 项没吃：${r.skipped[0][1]}` : ''].filter(Boolean).join('\n');
  queue(lying ? [] : [pileItem(groups, bytes, 90_000), ...walkOver], Array.from({ length: A.PILE.n - stageOf(bytes) }, () => ({ play: 'munch', side: true, bite: true })), { play: 'chew' }, { play: 'gulp' },
    quiet && bytes < MB ? [] : { ...sayItem(text, { ms: 14_000, soft: true }), buttons: [spitOut()] }, bodyHops(s.step), { play: s.step >= 7 ? 'full' : bytes >= 100 * MB ? 'burp' : 'rub' }, { go: 'home' });
  settled();
}
/** Too much to decide alone: it stands beside the pile and asks. Yes = exactly these things, if they may still be eaten then. */
function askAbout(items) {
  const groups = T.trail(items, turns), bytes = J.sumBytes(items), files = items.reduce((n, i) => n + i.files, 0);
  offer = { id: ++foodId, paths: items.map((i) => i.path), until: now() + MIN };
  queue(pileItem(groups, bytes, 60_000), ...walkOver, { ...sayItem(tr`${B.line('heap')}\n${T.lines(groups)}\n共 ${files} 个文件。先放在肚子里，随时能吐出来。`, { ms: 45_000, soft: true }),
    buttons: [{ label: tr`吃掉`, send: { t: 'bite', id: offer.id } }, { label: tr`看清单`, send: { t: 'home', tab: 'clean' } }, { label: tr`先不吃`, send: { t: 'cancel' } }] });
}
async function bite(id) {
  if (offer?.id !== id) return queue(leave);
  const { paths } = offer;
  offer = null; tasting = true;
  // Everything is looked at once more before it goes; meanwhile it sniffs at the pile.
  queue({ pile: { keep: true, ms: 10 * MIN } });
  let r = null, why = null;
  try { r = await chore('take', { paths, tiers: ['auto'] }); } catch (e) { why = e.message; } finally { tasting = false; }
  if (r?.eaten.length) return feast(r, { lying: true });
  queue({ pile: null }, { play: 'refuse' }, sayItem(tr`没吃成：${why ?? r.skipped[0]?.[1] ?? tr`刚刚又被用过，或者已经不在了`}`), { go: 'home' });
}

let line = Promise.resolve();
const LONG = new Set(['move', 'back', 'finish', 'drop', 'squeeze', 'loosen', 'carry']), LOOKS = new Set(['space', 'guess', 'letters', 'culprit']);
/** Do one chore beside the pet. They wait for each other, except those that only look. `tell` hears how far it is; `made` gets the process, to say stop to it. */
function chore(name, extra = {}, { tell = () => {}, made = () => {} } = {}) {
  makeWay();
  if (busy() && !LOOKS.has(name) && moving.what !== name) return Promise.reject(new Error(tr`正在忙一件大的，等它做完再来。`));
  const run = () => new Promise((ok, no) => {
    const c = fork(path.join(HERE, 'chore.mjs'), ['chore'], { windowsHide: true, stdio: 'ignore' });
    let got = null, told = false;
    const end = () => { if (told) return; told = true; clearTimeout(slow); if (!got) no(new Error(tr`清理程序中断了，没有动更多东西。`)); else if (got.error) no(new Error(got.error)); else ok(got.ok); };
    // Without any sign of life for ten minutes it hangs. Whatever a move left half done is put right at the next start.
    let slow; const alive = () => { clearTimeout(slow); slow = setTimeout(() => c.kill(), (LONG.has(name) ? 60 : 10) * MIN); };
    alive(); made(c);
    c.on('message', (m) => { if (m.tell) { alive(); tell(m.tell); } else { got = m; c.kill(); end(); } }); c.on('error', no);
    // Its last words may come in after it is gone.
    c.on('exit', () => { if (c.connected) { c.once('disconnect', end); setTimeout(end, 2000); } else end(); });
    c.send({ chore: name, env, ...extra });
  });
  return LOOKS.has(name) ? run() : (line = line.catch(() => {}).then(run));
}
// ---------- who takes up the space ----------
let looking = null, room = 0;   // room = what squeezing would win, as far as the last look knows
const lastMap = () => { const s = readJson(SPACE); return s?.last?.kinds ? s : null; };
const roomIn = (map) => (map?.flat ?? []).reduce((n, f) => n + f.saves, 0);
/** Look (or wait for the look that is going on) and remember it, so that the next one can say what grew. */
function lookAround(hurry = false) {
  return (looking ??= chore('space', { hurry }).then((r) => {
    const old = lastMap();
    // Compared with a look at least a day older: two looks in a row would always say "nothing new".
    const before = old && r.at - old.last.at >= J.DAY ? old.last : old?.before ?? null;
    const slim = before && { at: before.at, done: before.done, kinds: before.kinds.map((k) => ({ id: k.id, bytes: k.bytes })) };
    writeJson(SPACE, { lang: english() ? 'en' : 'zh', last: r, before: slim });
    room = roomIn(r); menu();
    return spaceNow();
  }).finally(() => { looking = null; }));
}
const spaceNow = () => {
  const s = lastMap(), old = s && (s.lang ?? 'zh') !== (english() ? 'en' : 'zh');
  if (!s) return null;
  // Told in the language of now. Why a thing had to stay was written down in the one of then: that needs a new look.
  const kinds = s.last.kinds.map((k) => ({ ...k, name: tr(S.KINDS[k.id][0]), back: tr(S.KINDS[k.id][1]), items: old ? k.items.map((i) => ({ ...i, keep: i.keep === null ? null : tr`重新看一遍就知道原因` })) : k.items }));
  // Did it last the other time? What mostly came back is shown, but nobody ticks it beforehand.
  const book = new Map(Q.squeezed(env).filter((e) => e.back).map((e) => [J.norm(e.path), e])), flat = s.last.flat?.map((f) => { const e = book.get(J.norm(f.path)); return e ? { ...f, back: e.back, net: e.saved, tired: Q.tired(e, now()) } : f; });
  return { ...s.last, kinds, flat, grew: S.growth(s.before, s.last), since: s.before?.at ?? null };
};
let hint = null;
/** Every few days, while the user is away: look around, squeeze what may be squeezed, and have one useful sentence ready for later, or none. */
async function studyDisk() {
  cfg.lastLook = now(); save();
  try {
    const map = await lookAround(), groups = await chore('scan'), can = await chore('places').catch(() => null);
    const move = can && { to: can.best, bytes: can.items.filter((i) => i.state === 'here' && !i.held).reduce((n, i) => n + i.bytes, 0) }, news = cfg.squash || now() - cfg.lastPress < 14 * J.DAY ? 0 : room;
    // "Later" is an answer: not a word about it for a week.
    hint = now() - cfg.later < 7 * J.DAY ? null : B.advice({ disk: diskOf(env.local), map, grew: map.grew, move, press: news, ticked: groups.flatMap((g) => g.items).filter((i) => i.tick).reduce((n, i) => n + i.bytes, 0) });
    if (news && hint) { cfg.lastPress = now(); save(); }
  } catch { return; /* in a few days again */ }
  // Programs are left out here: one of them might bring itself up to date at that very moment. With the user there it does not matter.
  // Not where most of it came back the other time, and not on a drive that is nearly full: there the user should be looking on.
  const picks = cfg.squash && wasAway > 0 && !battery ? (spaceNow()?.flat ?? []).filter((f) => f.saves >= 20 * MB && f.kind !== 'apps' && !f.tired && Q.freeOn(f.path) > NEARLY_FULL) : [];
  if (picks.length && !busy()) { cfg.lastSquash = now(); save(); squeeze(picks, { calm: true }); }
}
const NEARLY_FULL = 5 * 1024 * MB;
let cleaning = false;
async function clean(quiet) {
  if (cleaning || (quiet && busy())) return;
  const since = cfg.lastAuto - shift;
  cleaning = true; cfg.lastAuto = now(); save();
  if (!quiet) queue({ play: 'look' });
  let r;
  try { r = await chore('auto', { calm: quiet }); } catch (e) { if (!quiet) queue({ play: 'think' }, sayItem(e.message)); return; } finally { cleaning = false; }
  const open = [{ label: tr`打开清单`, send: { t: 'home', tab: 'clean' } }, { label: tr`以后再说`, send: { t: 'cancel' } }];
  // What the last round itself left is still hot: safe to eat only when nobody touched it for days.
  const young = since > 0 ? T.fresh(r.groups, since) : { bytes: 0 }, hot = young.bytes >= 20 * MB ? tr`这轮新掉的 ${J.human(young.bytes)} 还烫，放凉 ${young.days} 天再吃。` : '';
  if (r.kind === 'ate' && r.report.eaten.length) {
    // Empty shells are swept up unseen; a few crumbs are eaten without a word.
    if (quiet && (quietly() || J.sumBytes(r.report.eaten) < 10 * 1024)) body();
    else feast(r.report, { quiet, hot });
  } else if (quiet && young.bytes >= 100 * MB && !r.big.length && !quietly() && now() - cfg.lastHot > J.DAY) {
    cfg.lastHot = now(); save();
    queue({ play: 'look' }, sayItem(hot, { ms: 9000 }));
  }
  if (r.big.length) {
    // Asked by itself only once in three days: the same big thing is still there every time.
    if (quiet && (quietly() || now() - cfg.lastBig < 3 * J.DAY)) return;
    cfg.lastBig = now(); save();
    return askAbout(r.big);
  }
  if (r.report?.full) { if (!quiet) queue({ play: 'full' }, { ...sayItem(tr`肚子满了，这次放不下。先看看肚子里哪些可以真正删掉吧。`, { ms: 20_000, soft: true }), buttons: [{ label: tr`看看肚子`, send: { t: 'home', tab: 'belly' } }, { label: tr`以后再说`, send: { t: 'cancel' } }] }); return; }
  if (r.kind === 'ate') { if (!quiet && !r.report.eaten.length) queue({ play: 'refuse' }, sayItem(tr`没收成：${r.report.skipped[0]?.[1] ?? tr`不知道为什么`}`)); return; }
  if (!quiet) queue({ play: 'look' }, { ...sayItem(tr`${B.line('nothing')}\n想腾出更多地方，点「腾地方」看看。`, { ms: 15_000, soft: true }), buttons: [{ label: tr`腾地方`, send: { t: 'home', tab: 'clean' } }, { label: tr`以后再说`, send: { t: 'cancel' } }] });
}
/** Let the body follow without a word. */
function body() { const s = status(); if (s.step !== shown) queue(bodyHops(s.step)); }

function undo(batch) {
  const b = J.batches(env).findLast((x) => (!batch || x.m.batch === batch) && x.m.items.some((i) => !i.restored));
  if (!b) return queue({ play: 'look' }, sayItem(tr`肚子里没有能吐的东西了。`));
  const { done, problems } = J.restore(env, b.m.batch);
  answer({ play: 'spit' }, bodyHops(status().step), sayItem(tr`${B.line('spit')}\n放回 ${done.length} 项。${problems.length ? tr`\n有 ${problems.length} 项没放回：${problems[0]}` : ''}`, { ms: 9000 }));
  menu();
}

const oldOnes = () => J.expired(env).filter((b) => !J.isFed(b) && b.m.items.some((i) => !i.restored));
const idsOf = (l) => l.map((b) => b.m.batch);
/** Asks first, then deletes exactly the batches that were in the question, not what became old enough meanwhile. */
function digest(sure, ids) {
  const old = oldOnes().filter((b) => !sure || (Array.isArray(ids) && ids.includes(b.m.batch)));
  if (!old.length) return queue(sayItem(tr`还没有放满 7 天的垃圾。`));
  if (!sure) return queue({ ...sayItem(tr`真正删除 ${old.length} 批满 7 天的垃圾，共 ${J.human(old.reduce((n, b) => n + J.batchBytes(b.m), 0))}？删掉后不能恢复。`, { ms: 60_000 }), buttons: [{ label: tr`删除`, send: { t: 'digest', sure: true, ids: idsOf(old) } }, { label: tr`先不删`, send: { t: 'cancel' } }] });
  digested(J.digest(env, { only: idsOf(old) }));
  menu();
}
/** What is gone for good, and what the disk itself says now. */
function digested(done) {
  if (!done.length) return queue({ play: 'think' }, sayItem(tr`没有删成，文件可能正被占用。过一会儿再试。`));
  const d = diskOf(env.local);
  queue({ play: 'jump' }, sayItem(tr`消化掉 ${J.human(J.sumBytes(done))}。${d ? tr`\n${d.drive[0]} 盘现在还剩 ${J.human(d.free)}。` : ''}`));
}

/** Once in a while: old garbage goes for good (only if the user switched that on), and a stomach that is nearly full is mentioned. */
function digestion(t) {
  const old = oldOnes();
  if (cfg.digest && old.length) { try { J.digest(env, { only: idsOf(old) }); } catch { /* another chore is at it: next time */ } menu(); return; }
  if (quietly() || t - cfg.lastFull < J.DAY * 3) return;
  const bytes = old.reduce((n, b) => n + J.batchBytes(b.m), 0), full = J.usedBytes(env) > J.CAP_BYTES * 0.85;
  if (bytes < 200 * 1024 * 1024 && !full) return;
  cfg.lastFull = t; save();
  if (bytes > 0) queue({ play: 'full' }, { ...sayItem(tr`肚子里有 ${J.human(bytes)} 垃圾已经放满 7 天了，删掉就真的腾出地方。删掉后不能恢复。`, { ms: 40_000, soft: true }), buttons: [{ label: tr`删掉`, send: { t: 'digest', sure: true, ids: idsOf(old) } }, { label: tr`先留着`, send: { t: 'cancel' } }] });
  else queue({ play: 'full' }, { ...sayItem(tr`肚子快满了，再吃就放不下啦。`, { ms: 20_000, soft: true }), buttons: [{ label: tr`看看肚子`, send: { t: 'home', tab: 'belly' } }, { label: tr`以后再说`, send: { t: 'cancel' } }] });
}

// ---------- the big things: squeezing, moving to another drive, and removing for good ----------
const DOING = { carry: '腾地方', squeeze: '压扁', loosen: '变回原样', move: '搬家', back: '搬回来', finish: '删掉旧的', drop: '删除' };
/** One at a time, beside the pet. The page asks for `progress`; the pet works meanwhile and says when it is done. `calm`: nobody asked for it, so not a word. */
function big(what, extra, done, { calm = false } = {}) {
  makeWay();
  if (busy()) throw new Error(moving.calm ? tr`我正好在压扁旧文件，马上停下。过几秒再点一次。` : tr`正在做另一件，等它做完再来。`);
  const m = moving = { what, id: extra.id ?? null, step: 'look', done: 0, of: 0, room: 0, over: false, error: null, result: null, child: null, calm, at: now() };
  const end = (text, play) => { m.over = true; m.child = null; menu(); if (!quietly() && !calm && text) queue({ play }, ...[text].flat().map((x) => (typeof x === 'string' ? sayItem(x, { ms: 14_000, soft: true }) : x))); else queue([]); };
  queue([]);
  chore(what, extra, { tell: (p) => Object.assign(m, p), made: (c) => { m.child = c; } }).then((r) => { m.result = r; end(done(r), 'jump'); }, (e) => { m.error = e.message; end(tr`${tr(DOING[what])}没有做成：${e.message}`, 'think'); });
  return progress();
}
/** Nobody asked for what it squeezes by itself: anything the user wants comes first. */
const makeWay = () => { if (busy() && moving.calm) API.stop(); };
/** Squeeze some folders. picks = [{ path, kind, label }]. */
function squeeze(picks, { dropped = false, calm = false } = {}) {
  return big('squeeze', { picks: picks.map(({ path: p, kind, label }) => ({ path: p, kind, label })), dropped, calm }, (r) => {
    remap({ pressed: r.done, rest: r.stopped || r.small > 0, not: r.stopped ? [] : r.skipped.map(([p]) => p).filter((p) => picks.some((x) => x.path === p)) });
    if (calm) { if (r.saved >= 100 * MB) hint = tr`你不在的时候，我压扁了一些旧东西，腾出 ${J.human(r.saved)}。\n一个文件都没少。`; return null; }
    if (!r.files) return tr`这次没有压：${r.skipped[0]?.[1] ?? tr`没有能再压小的了`}`;
    const d = diskOf(r.done[0].path), told = tr`${B.line('pressed')}\n腾出 ${J.human(r.saved)}。${d ? tr`\n${d.drive[0]} 盘现在还剩 ${J.human(d.free)}。` : ''}${r.small ? tr`\n硬盘太满，有 ${r.small} 个大文件这次没压，再来一次就好。` : ''}`;
    if (cfg.squash || cfg.askedSquash || dropped) return told;
    cfg.askedSquash = true; save();
    return { ...sayItem(tr`${told}\n以后我趁你不在的时候自己压，好吗？`, { ms: 60_000, soft: true }), buttons: [{ label: tr`好，自己压`, send: { t: 'set', key: 'squash', value: true } }, { label: tr`不用`, send: { t: 'cancel' } }] };
  }, { calm });
}
/** What was done is known to the map as well, without a new look. pressed = [{ path, saved }], rest = some of it is still to do; not = nothing to win there; gone = paths. */
function remap({ pressed: l = [], rest = false, not = [], gone = [] }) {
  const s = readJson(SPACE), same = (p) => (x) => J.norm(x.path ?? x) === J.norm(p);
  if (!s?.last) return;
  for (const f of s.last.flat ?? []) { const d = l.find(same(f.path)); if (d) { f.saved += d.saved; f.saves = rest ? Math.max(0, f.saves - d.saved) : 0; } else if (not.some(same(f.path))) f.saves = 0; }
  for (const k of s.last.kinds) { const out = k.items.filter((i) => gone.some(same(i.path))); k.items = k.items.filter((i) => !out.includes(i)); k.bytes -= J.sumBytes(out); }
  if (s.last.flat) s.last.flat = s.last.flat.filter((f) => !gone.some(same(f.path)));
  writeJson(SPACE, s); room = roomIn(s.last);
}
let planned = null, moves = null;   // moves = what could go to another drive, asked a moment ago
const placesNow = async () => { if (!moves || Date.now() - moves.at > 10 * MIN) moves = { at: Date.now(), r: await chore('places', SANDBOX ? { least: 0 } : {}) }; return moves.r; };
const progress = () => { if (!moving) return null; const { child, ...m } = moving; return m; };
/** What a move left behind on the first drive still takes up room: said once in three days, never deleted by itself. */
function oldCopies(t) {
  if (quietly() || moving || t - cfg.lastOld < 3 * J.DAY) return;
  const l = V.moved(env).filter((e) => e.old && t - e.at > J.DAY && fs.existsSync(e.old));
  if (!l.length) return;
  cfg.lastOld = t; save();
  queue({ play: 'think' }, { ...sayItem(tr`搬家时留下的旧文件还占 ${J.human(J.sumBytes(l))}。\n用着没问题的话，可以删掉它们了。`, { ms: 30_000, soft: true }), buttons: [{ label: tr`去看看`, send: { t: 'home', tab: 'clean' } }, { label: tr`以后再说`, send: { t: 'cancel' } }] });
}
/** Something was interrupted by a power cut or a closed window: put right first of all. */
const recover = () => chore('recover').then((say) => { if (say.length) queue({ play: 'think' }, sayItem(tr`上次搬家没有搬完：\n${say.join('\n')}`, { ms: 60_000 })); }, () => { /* next start */ });

// ---------- its home: a page for photo pets, cleaning with a list, and the stomach ----------
const diskOf = (p) => { try { const d = fs.statfsSync(path.parse(p).root); return { drive: path.parse(p).root.slice(0, 2), free: d.bavail * d.bsize, total: d.blocks * d.bsize }; } catch { return null; } };
const SOURCE = { feed: '你喂的', auto: '自动清理', deep: '旧垃圾', space: '谁在占地方', move: '搬家' };
const API = {
  ping: () => null,
  state: () => {
    const s = status(), list = J.batches(env), flat = pressed(), all = G.freeNow(drives);
    return {
      lang: english() ? 'en' : 'zh', pet: { name: petName(), step: s.step, eaten: s.eaten, digested: s.digested, animal: cfg.animal, size: cfg.size, hat: wears() },
      page: PAGE, home: SANDBOX ? 'C:' : path.parse(env.home).root.slice(0, 2).toUpperCase(),
      drives: SANDBOX ? V.drives(env).map((d) => ({ drive: d.letter, free: d.free, total: d.total })) : all.length ? all : [diskOf(env.local)].filter(Boolean), pressed: flat.list.map(({ path: p, label, at, files, saved, back = 0 }) => ({ path: p, label, at, files, saved, back })), room: flat.saved, inside: flat.inside, squash: cfg.squash,
      mine: M.listMine(MINE), used: list.reduce((n, b) => n + J.batchBytes(b.m), 0), cap: J.CAP_BYTES, keep: J.KEEP_DAYS, digest: cfg.digest, auto: cfg.auto,
      belly: list.filter((b) => b.m.items.some((i) => !i.restored)).reverse().map(({ m }) => ({ id: m.batch, from: tr(SOURCE[m.source] ?? m.source), fed: m.source === 'feed', at: Date.parse(m.created), old: now() - Date.parse(m.created) >= J.KEEP_DAYS * J.DAY, bytes: J.batchBytes(m), count: m.items.filter((i) => !i.restored).length, items: m.items.filter((i) => !i.restored).sort((x, y) => y.bytes - x.bytes).slice(0, 300).map((i) => ({ n: i.n, path: i.original, bytes: i.bytes })) })),
      moved: V.moved(env).length, log: B.meals(J.readLog(env)).slice(-60).reverse().map((m) => ({ at: m.at, what: m.action, from: tr(SOURCE[m.source] ?? m.source), bytes: m.bytes, count: m.items })),
    };
  },
  scan: async () => { const g = await chore('scan'); seenPaths = new Set(g.flatMap((x) => x.items.filter((i) => !i.held).map((i) => J.norm(i.path)))); return g; },
  take: async ({ paths }) => {
    // Only what the list on the page showed as allowed; the chore looks at each of them once more before it moves anything.
    if (!Array.isArray(paths) || !paths.length || paths.some((p) => typeof p !== 'string' || !seenPaths.has(J.norm(p)))) throw new Error(tr`清单过期了，请重新扫描。`);
    const r = await chore('take', { paths });
    if (r.eaten.length) feast(r); else menu();
    return { eaten: r.eaten.length, bytes: J.sumBytes(r.eaten), skipped: r.skipped.slice(0, 50) };
  },
  /** The last look, without looking again (null when there was none). */
  space: () => spaceNow(),
  look: () => lookAround(true),   // somebody sits there and waits
  /** Show a folder of the map in the Explorer. Only what the map itself named. */
  reveal: ({ path: p }) => {
    const map = lastMap()?.last, all = [...(map?.kinds.flatMap((k) => k.items.map((i) => i.path)) ?? []), ...(map?.flat ?? []).map((f) => f.path), ...Q.squeezed(env).map((e) => e.path)];
    if (typeof p !== 'string' || !all.includes(p) || !fs.existsSync(p)) throw new Error(tr`找不到这个文件夹了，请重新看一遍。`);
    show(p);
    return {};
  },
  /** Squeeze: only what the map itself named. Taking it back: only what is written down as squeezed. */
  squeeze: ({ paths }) => {
    const known = new Map((lastMap()?.last.flat ?? []).filter((f) => f.saves > 0).map((f) => [f.path, f]));
    if (!Array.isArray(paths) || !paths.length || paths.some((p) => !known.has(p))) throw new Error(tr`清单过期了，请重新看一遍。`);
    return squeeze(paths.map((p) => known.get(p)));
  },
  loosen: ({ path: p, all = false }) => {
    const l = Q.squeezed(env).filter((e) => all === true || e.path === p);
    if (!l.length) throw new Error(tr`没有这一项`);
    return big('loosen', { path: all === true ? null : p }, (r) => {
      const s = readJson(SPACE), left = Q.squeezed(env);
      for (const f of s?.last?.flat ?? []) if (l.some((e) => e.path === f.path) && !left.some((e) => e.path === f.path)) { f.saves += f.saved; f.saved = 0; }
      if (s?.last) { writeJson(SPACE, s); room = roomIn(s.last); }
      return tr`变回原来的样子了，又占了 ${J.human(r.bytes)}。${r.small ? tr`\n硬盘太满，有 ${r.small} 个大文件还没变回来。` : ''}`;
    });
  },
  /** "This drive needs that much more": the way that loses the least. Only counts. */
  plan: async ({ drive, want }) => {
    word(drive);
    const map = spaceNow();
    if (!map?.flat) throw new Error(tr`还没看过硬盘，先看一遍才知道。`);
    return (planned = P.plan(env, drive, Number(want), { map, places: await placesNow(), now: now() }));
  },
  /** Do it: only what the plan itself named. enough = stop as soon as there is as much as was asked for. */
  carry: ({ picks, enough = true }) => {
    const p = planned, of = (x) => p?.things.find((t) => t.id === x?.id), way = (x) => (Object.hasOwn(of(x)?.ways ?? {}, x?.how) ? of(x).ways[x.how] : null);
    if (!p || !Array.isArray(picks) || !picks.length || new Set(picks.map((x) => x?.id)).size < picks.length || !picks.every(way)) throw new Error(tr`方案过期了，请重新排一个。`);
    const map = lastMap().last, steps = picks.map((x) => { const t = of(x); return { id: t.id, how: x.how, path: t.path, label: t.label ?? tr`满 7 天的垃圾`, kind: t.kind, ...way(x) }; });
    planned = null;
    return big('carry', { drive: p.drive, want: enough === false ? null : p.want, steps, map: { kinds: map.kinds.map((k) => ({ id: k.id, items: k.items.map((i) => ({ path: i.path })) })) } }, (r) => {
      moves = null;
      const by = (how) => r.done.filter((d) => d.how === how);
      remap({ pressed: by('squeeze').map((d) => ({ path: d.path, saved: d.got })), rest: r.stopped || r.small > 0, gone: [...by('drop'), ...by('move')].map((d) => d.path) });
      r.asked = p.want;
      if (!r.done.length) return tr`这次没腾出来：${r.skipped[0]?.[1] ?? tr`停下来了。`}`;
      const more = Math.max(0, r.after - r.before), text = r.waits && !r.won ? tr`搬好了。` : more >= p.want ? tr`够了！${p.drive[0]} 盘多出 ${J.human(r.won >= p.want ? Math.min(more, r.won) : more)}，现在还剩 ${J.human(r.after)}。` : tr`我腾出了 ${J.human(r.won)}，${p.drive[0]} 盘现在还剩 ${J.human(r.after)}。`;
      return r.waits ? tr`${text}\n还有 ${J.human(r.waits)} 是搬走的，你确认工具都正常以后才真正腾出来。` : text;
    });
  },
  /** The page was closed. Alone, it ends as well, unless it is only being loaded again. */
  bye: () => { const at = Date.now(); if (PAGE) setTimeout(() => { if (home.seen - at < 300) end(); }, 4000); },
  /** Remove for good: only what the map itself named and allowed; the page asked the user before, and everything is checked again. */
  drop: ({ picks }) => {
    const map = lastMap()?.last, ok = new Set(map?.kinds.flatMap((k) => k.items.filter((i) => i.keep === null).map((i) => `${k.id} ${i.path}`)) ?? []);
    if (!Array.isArray(picks) || !picks.length || picks.some((p) => !ok.has(`${p?.kind} ${p?.path}`))) throw new Error(tr`清单过期了，请重新看一遍。`);
    return big('drop', { picks: picks.map((p) => ({ kind: p.kind, path: p.path })), map: { kinds: map.kinds.map((k) => ({ id: k.id, items: k.items.map((i) => ({ path: i.path })) })) } }, (r) => {
      const d = diskOf(r.done[0]?.path ?? env.local);
      remap({ gone: r.done.map((x) => x.path) });
      return r.done.length ? tr`删掉了 ${r.done.length} 项，共 ${J.human(r.bytes)}。${d ? tr`\n${d.drive[0]} 盘现在还剩 ${J.human(d.free)}。` : ''}` : tr`一项也没删：${r.skipped[0]?.[1]}`;
    });
  },
  places: () => { moves = null; return placesNow(); },
  progress: () => progress(),
  stop: () => { try { moving?.child?.send({ stop: true }); } catch { /* it is just ending */ } return progress(); },
  move: ({ id, drive }) => { word(id); word(drive); return big('move', { id, drive }, (r) => tr`${B.line('moved')}\n${J.human(r.bytes)} 现在在 ${path.parse(r.to).root[0]} 盘。${r.again ? `\n${r.again}` : ''}\n旧的那份先留着，用几天没问题再删。`); },
  back: ({ id, lost }) => { word(id); return big('back', { id, lost: lost === true }, (r) => (r.bytes ? tr`搬回来了，共 ${J.human(r.bytes)}。` : tr`恢复成没搬过的样子了，工具会重新下载要用的东西。`) + (r.say ? `\n${r.say}` : '')); },
  finish: ({ id }) => { word(id); return big('finish', { id }, (r) => { const d = diskOf(env.home); return tr`旧的删掉了，腾出 ${J.human(r.bytes)}。${d ? tr`\n${d.drive[0]} 盘现在还剩 ${J.human(d.free)}。` : ''}`; }); },
  restore: ({ batch, n, path: at }) => {
    if (typeof batch !== 'string' || (n !== undefined && !Number.isInteger(n)) || (at !== undefined && typeof at !== 'string')) throw new Error(tr`没有这一批`);
    const r = J.restore(env, batch, n ?? null, at ?? null);
    queue({ play: 'spit' }, bodyHops(status().step)); menu();
    return { done: r.done.length, first: r.done[0], problems: r.problems.slice(0, 20) };
  },
  /** Delete for good: exactly the batches named; the page asked the user before. */
  digest: ({ batches: ids }) => {
    if (!Array.isArray(ids) || !ids.length || ids.some((i) => typeof i !== 'string')) throw new Error(tr`没有选中要删的`);
    const done = J.digest(env, { only: ids }), bytes = J.sumBytes(done);
    digested(done);
    menu(); return { count: done.length, bytes, free: diskOf(env.local) };
  },
  savepet: ({ id, rig, picture }) => {
    if (typeof picture !== 'string') throw new Error(tr`没有图片`);
    const to = M.saveMine(MINE, { id, rig, picture: Buffer.from(picture, 'base64') });
    mine = null; HANDLERS.set({ key: 'animal', value: 'my-' + to });
    return { id: to };
  },
  loadpet: ({ id }) => { const p = M.loadMine(MINE, id); return { rig: p.rig, picture: p.file.toString('base64') }; },
  removepet: ({ id }) => { if (cfg.animal === 'my-' + id) HANDLERS.set({ key: 'animal', value: 'capy' }); M.removeMine(MINE, id); mine = null; menu(); return {}; },
  set: ({ key, value }) => { if (!['animal', 'digest', 'auto', 'size', 'squash'].includes(key)) throw new Error(tr`不能改这个`); HANDLERS.set({ key, value }); return {}; },
};
const show = (p) => { if (!SANDBOX) spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [`/select,"${p}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref(); };
const word = (v) => { if (typeof v !== 'string' || !/^[\w-]{1,20}:?$/.test(v)) throw new Error(tr`没有这一项`); };
let seenPaths = new Set();
const home = new Home(API);
/** The page alone: over as soon as nothing is going on any more. */
function end() { if (busy()) return setTimeout(end, 1000); home.close(); process.exit(0); }
// ---------- on with the page ----------
/** The window opens the address; it goes nowhere else. */
async function openHome(tab, more = {}) { send({ t: 'open', url: await home.open(['make', 'clean', 'belly'].includes(tab) ? tab : 'clean', more) }); }

// ---------- the guard: a drive that fills up within minutes ----------
let drives = [], suspect = null;
const gate = new G.Gate();
function watchDisks(list = G.freeNow(drives)) { for (const a of gate.look(now(), list)) alarm(a).catch(() => { /* told another time */ }); }
async function alarm({ why, drive, free, rate, left }) {
  // What it copies itself is no surprise, and a drive that is always nearly full is told once a day.
  if (busy() || (why !== 'fast' && cfg.dnd) || (why === 'low' && now() - cfg.lastLow < J.DAY)) return;
  if (why === 'low') { cfg.lastLow = now(); save(); }
  const slow = new Promise((ok) => setTimeout(ok, 25_000, null)), { file = null, who = null } = await Promise.race([chore('culprit', { drive }).catch(() => null), slow]) ?? {};
  if (why === 'grows' && !file?.ai) return;
  suspect = file?.path ?? null;
  const text = [why === 'fast' ? tr`${drive[0]} 盘正在被飞快写满！\n还剩 ${J.human(free)}，照这样大约 ${Math.max(1, Math.round(left))} 分钟就满。` : why === 'low' ? tr`${drive[0]} 盘只剩 ${J.human(free)}，快写满了。` : tr`有个文件一直在变大，${drive[0]} 盘每分钟少 ${J.human(rate)}。`,
    file ? tr`在变大的是「${path.basename(file.path)}」，已经 ${J.human(file.bytes)}${file.ai ? tr`，看位置是 ${file.ai} 写的` : ''}。` : null, who ? tr`现在写得最多的程序：${who.name}。` : null, !file && !who && why === 'fast' ? tr`还看不出是谁在写。` : null].filter(Boolean).join('\n');
  // Seen even while the pet hides behind a film or a game: then Windows shows it.
  send({ t: 'alarm', title: 'JaJa', text });
  answer({ play: 'call' }, { ...sayItem(text, { ms: 5 * MIN, soft: true }), buttons: [file ? { label: tr`打开位置`, send: { t: 'where' } } : { label: tr`腾地方`, send: { t: 'home', tab: 'clean' } }, { label: tr`知道了`, send: { t: 'cancel' } }] });
}

// ---------- beside the AI ----------
let saidDone = 0, cleanAt = 0;
function watch() {
  if (!cfg.watch) { if (mood) { mood = null; queue([]); } return; }
  const events = watcher.poll(now()), before = mood;
  mood = watcher.state();
  turns.add(watcher.spans.splice(0));
  if (before && !mood) cleanAt = now() + AFTER_AI;
  const loud = !quietly(), out = [];
  for (const e of events) {
    if (e.kind === 'done') {
      if (e.ms >= 20_000) cleanAt = now() + AFTER_AI;
      // Quick replies pass unnoticed; the user is still looking at them.
      if (!loud || e.ms < 20_000) continue;
      out.push({ play: 'done' });
      if (now() - saidDone > MIN) { saidDone = now(); out.push(sayItem(tr`${T.TOOL[e.tool]} ${B.line('done')}\n${e.place ? tr`「${e.place}」` : ''}这轮用了 ${B.span(e.ms)}。`, { ms: 9000 })); }
    } else if (loud) out.push(sayItem(`${T.TOOL[e.tool]} ${B.line('call')}${e.place ? tr`\n在「${e.place}」。` : ''}`, { ms: 12_000 }));
  }
  if (out.length || before !== mood) queue(out);
}

// ---------- twice a minute ----------
let pids = new Set(), wasAway = 0, battery = false;
/** Twice a minute: how long ago the user last touched the computer, and which AI programs run. */
function tick(m) {
  const t = now(), away = (m.away ?? 0) * 1000, here = away < 2 * MIN;
  const next = new Set(m.pids ?? []);
  if ([...pids].some((p) => !next.has(p))) cleanAt = t + AFTER_AI;
  pids = next; battery = m.battery === true;
  if (cfg.auto && ((cleanAt && t >= cleanAt && t - cfg.lastAuto > AUTO_GAP) || t - cfg.lastAuto > AUTO_EVERY)) { cleanAt = 0; clean(true); }
  // Not on battery: looking at every file and squeezing takes some power.
  if ((cfg.auto || cfg.squash) && away > 4 * MIN && !m.battery && t - cfg.lastLook > 3 * J.DAY) studyDisk();
  // What it does by itself stops the moment the user is back. Nothing is half done then.
  if (here && busy() && moving.calm) API.stop();
  if (offer && t > offer.until) { offer = null; queue([]); }
  body(); digestion(t); oldCopies(t);
  wasAway = here ? 0 : away;
  if (cfg.hat === 'auto' && drawnHat !== wears()) { drawnHat = wears(); look(); }
  if (here && !quietly()) greet(t);
  menu();
}
let drawnHat = null;
/** The only words nobody asked for: once on a festival, and what is really worth knowing about the drives. */
function greet(t) {
  const f = B.festival(t), key = B.dayKey(t);
  if (f?.line && cfg.lastFest !== key) { cfg.lastFest = key; save(); return queue({ play: 'cheer' }, sayItem(f.line, { ms: 9000 })); }
  if (!hint) return;
  const text = hint;
  hint = null;
  queue({ play: 'think' }, { ...sayItem(text, { ms: 25_000, soft: true }), buttons: [{ label: tr`看看`, send: { t: 'home', tab: 'clean' } }, { label: tr`以后再说`, send: { t: 'cancel', later: true } }] });
}
/** Once, at the very beginning: what it is for. */
function introduce() {
  cfg.met = true; save();
  queue({ play: 'wave' }, { ...sayItem(tr`我是 JaJa，专门给硬盘腾地方。\n先不删，先压扁：东西一样不少，占得更小。\n也可以把文件夹直接拖给我。`, { ms: 60_000, soft: true }), buttons: [{ label: tr`看看能腾多少`, send: { t: 'home', tab: 'clean' } }, { label: tr`以后再说`, send: { t: 'cancel' } }] });
}

// ---------- being touched ----------
let petted = 0;
function pat() { queue({ play: ['pat', 'stroke', 'shy', 'rub'][petted++ % 4] }, sayItem(B.petLine(status(), { name: cfg.name, room: pressed().saved + status().digested }), { ms: 4500 })); }
const odd = () => answer({ play: B.draw('oddMove', A.ODDS) }, sayItem(B.line('odd'), { ms: 4000 }));
function rename(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!name) return;
  cfg.name = name; save();
  answer({ play: 'cheer' }, sayItem(tr`${name}……${name}！\n我喜欢这个名字。`, { ms: 8000 }));
  menu();
}

const bool = (v) => typeof v === 'boolean';
const SETTINGS = {
  animal: (v) => Object.hasOwn(A.ANIMALS, v) || (isMine(v) && M.listMine(MINE).some((m) => 'my-' + m.id === v)), color: (v) => v in A.COLORS, size: (v) => [2, 3, 4].includes(v), hat: (v) => ['auto', 'none'].includes(v) || Object.hasOwn(A.HATS, v),
  walk: bool, auto: bool, squash: bool, dnd: bool, keys: bool, watch: bool, shy: bool, digest: bool, odd: bool, lang: (v) => v === 'auto' || LANGS.includes(v),
};
const HANDLERS = {
  hello: () => {
    try { J.settle(env); } catch { /* next start */ }
    recover();
    drawnHat = wears(); room = roomIn(lastMap()?.last); look(); tidy();
    // In a sandbox the drives of this computer are none of its business.
    if (!SANDBOX) chore('letters').then((l) => { drives = l; setInterval(() => { try { watchDisks(); } catch { /* next time */ } }, G.EVERY); }, () => { /* next start */ });
    if (quietly()) return;
    if (cfg.met) { queue({ play: 'wave' }); return greet(now()); }
    // An English Windows whose user also reads Chinese: asked once, at the very first start.
    if (cfg.lang !== 'auto' || FORCED || J.systemLang().sure) introduce();
    else queue({ ...sayItem('Which language do you like better?\n你想用哪种语言？', { ms: 60_000 }), buttons: [{ label: 'English', send: { t: 'set', key: 'lang', value: 'en' } }, { label: '中文', send: { t: 'set', key: 'lang', value: 'zh' } }] });
  },
  check: (m) => check(m.paths.map(J.long)), eat: (m) => eat(m.id, m.sure), press: (m) => press(m.id), where: () => { if (suspect && fs.existsSync(suspect)) show(suspect); queue({ pile: null }); }, cancel: (m) => { if (m.later) { cfg.later = now(); save(); } const asked = offer; food = offer = null; queue(asked ? { pile: null } : [], m.quiet ? [] : { play: 'pat' }, asked ? { go: 'home' } : []); }, bite: (m) => bite(m.id),
  clean: () => clean(false), undo: (m) => undo(m.batch), digest: (m) => digest(m.sure, m.ids), tick,
  // Three quick clicks: it does something silly.
  pat, tickle: odd, stroke: () => queue({ play: 'stroke' }, sayItem(B.line('stroke'), { ms: 4500 })),
  wake: () => queue({ play: 'yawn' }, sayItem(B.line('wake'), { ms: 3500 })),
  hid: (m) => { cfg.hidden = m.on === true; save(); if (!cfg.hidden) { queue([]); greet(now()); } },
  pos: (m) => { cfg.pos = [m.x, m.y]; save(); if (Math.random() < 0.4 && !cfg.dnd) queue(sayItem(B.line('drop'), { ms: 3000 })); },
  menu: () => menu(true), home: (m) => { if (offer) { offer = null; queue(leave); } return openHome(m.tab); },
  askname: () => answer({ ...sayItem(tr`想叫我什么？`, { ms: 180_000 }), input: cfg.name, buttons: [{ label: tr`就叫这个`, send: { t: 'name' }, input: true }, { label: tr`算了`, send: { t: 'cancel' } }] }),
  name: (m) => rename(m.value),
  askroom: () => answer({ ...sayItem(tr`要多少地方？说个数就行，\n比如 20，或者 C 盘 20 GB。`, { ms: 180_000 }), input: '', buttons: [{ label: tr`想办法`, send: { t: 'wish' }, input: true }, { label: tr`算了`, send: { t: 'cancel' } }] }),
  wish: (m) => {
    const w = P.wish(m.value);
    if (!w) return answer({ play: 'think' }, sayItem(tr`没听懂要多少。写个数就行，比如 20。`));
    answer({ play: 'think' }, sayItem(tr`好，我想想怎么腾出 ${J.human(w.bytes)}。`));
    return openHome('clean', { want: Math.round((w.bytes / 1024 ** 3) * 10) / 10, ...(w.drive ? { drive: w.drive[0] } : {}) });
  },
  set: (m) => {
    if (!SETTINGS[m.key]?.(m.value)) return;
    cfg[m.key] = m.value; save(); drawnHat = wears();
    if (m.key === 'lang') { speak(m.value !== 'auto' ? m.value : FORCED ?? J.systemLang().lang); B.newDecks(); hint = null; }
    look();
    if (m.key === 'lang') { if (cfg.met) answer({ play: 'wave' }, sayItem(B.line('day'), { ms: 5000 })); else introduce(); }
    if (['animal', 'color', 'hat'].includes(m.key)) answer({ play: 'jump' });
    if (m.key === 'squash' && m.value) answer({ play: 'jump' }, sayItem(tr`好，你不在的时候我来压，你一回来我就停。`, { ms: 6000 }));
  },
  // Tests only.
  time: (m) => { if (SANDBOX) shift += m.add; }, watch: () => { if (SANDBOX) watch(); }, free: (m) => { if (SANDBOX) watchDisks(m.list); },
};

process.stdin.setEncoding('utf8');
const wrong = (e) => queue({ play: 'think' }, sayItem(tr`出错了：${e.message}`)), guard = (f) => { try { const r = f(); r?.catch?.(wrong); } catch (e) { wrong(e); } };
const rl = PAGE && !SANDBOX ? null : readline.createInterface({ input: process.stdin });   // the page alone has nobody to listen to
rl?.on('line', (text) => {
  let m;
  // Under a UTF-8 console the window's first line starts with a byte order mark.
  try { m = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return; }
  guard(() => HANDLERS[m.t]?.(m));
});
if (!PAGE) rl.on('close', () => process.exit(0));
// A problem here must not repeat in a bubble every few seconds.
if (!PAGE) setInterval(() => { try { watch(); } catch { /* next time */ } }, 2500);
else {
  try { J.settle(env); } catch { /* another time */ }
  recover(); if (!SANDBOX) chore('letters').then((l) => { drives = l; }, () => { /* then only the first drive */ });
  openHome('clean'); setInterval(() => { if (Date.now() - home.seen > 3 * MIN) end(); }, 20_000);
}
