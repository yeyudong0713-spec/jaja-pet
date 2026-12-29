// Nothing may be left in Chinese for somebody who chose English, and nothing may be translated that is no longer said.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as J from './lib.mjs';
import * as S from './space.mjs';
import * as B from './pet/brain.mjs';
import * as A from './pet/art.mjs';
import { inWords } from './pet/home.mjs';
import { tr, setLang } from './lang.mjs';
import { WORDS, LINES } from './words.en.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ZH = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;
const FILES = ['lib.mjs', 'space.mjs', 'move.mjs', 'drop.mjs', 'gone.mjs', 'squeeze.mjs', 'guard.mjs', 'plan.mjs', 'jaja.mjs', ...['brain', 'trace', 'serve', 'mine', 'home', 'chore', 'find', 'png', 'rig', 'art', 'cut', 'cutter', 'segment', 'watch', 'bake', 'sheets'].map((n) => `pet/${n}.mjs`), 'pet/home.js', 'setup/setup.mjs'];
/** Tables whose words are looked up when they are shown, and what has its own text in both languages. */
const LATER = ['EXACT', 'KINDS', 'LABEL', 'DOING', 'SOURCE', 'ANIMALS', 'HATS', 'COLOR_NAMES', 'PARTS', 'DIFFERENT'], OWN = ['LINES', 'HELP', 'MENU', 'BOTH', 'ONES'];
/** Every piece of Chinese in the program, read with the parser that Node itself brings along: [file, how, text]. how = tr, a table's name, or null. */
function pieces() {
  const code = `const acorn = require('internal/deps/acorn/acorn/dist/acorn'), fs = require('fs'), out = [], ZH = ${ZH};
    for (const f of ${JSON.stringify(FILES)}) {
      const walk = (n, how) => {
        if (n.type === 'TaggedTemplateExpression' && n.tag.name === 'tr') { out.push([f, 'tr', n.quasi.quasis.map((q) => q.value.cooked).reduce((a, s, i) => a + '{' + (i - 1) + '}' + s)]); for (const e of n.quasi.expressions) walk(e, how); return; }
        if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && /^[A-Z]{2,}(_[A-Z]+)?$/.test(n.id.name)) how = n.id.name;
        if (n.type === 'Property' && !n.computed && n.key.type === 'Identifier' && ZH.test(n.key.name)) out.push([f, how, n.key.name]);
        if (n.type === 'Literal' && typeof n.value === 'string' && ZH.test(n.value)) out.push([f, how, n.value]);
        if (n.type === 'TemplateLiteral') for (const q of n.quasis) if (ZH.test(q.value.cooked)) out.push([f, how, q.value.cooked]);
        for (const [k, v] of Object.entries(n)) for (const c of Array.isArray(v) ? v : [v]) if (c && typeof c === 'object' && typeof c.type === 'string') walk(c, how);
      };
      walk(acorn.parse(fs.readFileSync(f, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module' }), null);
    }
    process.stdout.write(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--expose-internals', '-e', code], { cwd: HERE, encoding: 'utf8', maxBuffer: 1e8 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const html = () => fs.readFileSync(path.join(HERE, 'pet', 'home.html'), 'utf8');
const pageWords = () => [...html().matchAll(/>\s*([^<>]*?[\u3400-\u9fff][^<>]*?)\s*</g), ...html().matchAll(/(?:aria-label|title|placeholder)="([^"]*[\u3400-\u9fff][^"]*)"/g)].map((m) => m[1]);
export const said = () => new Set([...pieces().filter(([, how]) => how === 'tr' || LATER.includes(how)).map((p) => p[2]), ...pageWords()]);

test('every sentence of the program has an English one, and none is left over', () => {
  const all = pieces(), now = new Set([...all.filter(([, how]) => how === 'tr' || LATER.includes(how)).map((p) => p[2]), ...pageWords()]);
  assert.deepEqual([...now].filter((s) => !Object.hasOwn(WORDS, s)), [], 'not translated');
  assert.deepEqual(Object.keys(WORDS).filter((s) => !now.has(s)), [], 'translated, but never said');
  // Data in Chinese that is not said to anybody, or said in both languages at once.
  const free = new Set(['中文', '眼睛', 'JaJa 小宠物', 'JaJa 搬家说明.txt', '\n  安装包不完整。请重新解压整个压缩包，再试一次。\n  The package is incomplete. Please unpack the whole zip again and retry.\n', 'Which language do you like better?\n你想用哪种语言？']);
  assert.deepEqual(all.filter(([, how, s]) => how !== 'tr' && !LATER.includes(how) && !OWN.includes(how) && !free.has(s)), [], 'said without tr');
});

test('the English sentences use the same values, and hold no Chinese', () => {
  for (const [zh, en] of Object.entries(WORDS)) {
    const holes = (s) => [...new Set(s.match(/\{\d\}/g) ?? [])].sort().join();
    if (typeof en === 'function') { assert.ok(en.length <= new Set(zh.match(/\{\d\}/g) ?? []).size, zh); continue; }
    assert.ok(!ZH.test(en), en); assert.equal(holes(en), holes(zh), zh);
    assert.equal(en.trim() === '' && zh.trim() !== '', false, zh);
  }
  assert.deepEqual(Object.keys(LINES).sort(), Object.keys(B.LINES).sort());
  for (const [k, l] of Object.entries(LINES)) { assert.ok(l.length >= Math.min(3, B.LINES[k].length) && new Set(l).size === l.length, k); for (const s of l) assert.ok(!ZH.test(s) && s.length <= 90 && s.includes('%') === (k === 'crumbs'), s); }
});

test('one of something, many of something', (t) => {
  assert.equal(tr`有 ${1} 项没动：${'a'}`, '有 1 项没动：a');
  setLang('en'); t.after(() => setLang('zh'));
  for (const [zh, en] of Object.entries(WORDS)) {
    if (typeof en !== 'function') continue;
    const n = new Set(zh.match(/\{\d\}/g)).size;
    for (const v of [1, 2, 0, '1', '0.3']) { const s = en(...Array(n).fill(v)); assert.ok(typeof s === 'string' && !ZH.test(s) && !/undefined|NaN|\{\d\}/.test(s), `${zh} -> ${s}`); assert.ok(!/\b1 (items|files|days|minutes|times|programs|batches|folders|places|hours)\b/.test(s), s); }
  }
  assert.ok(!ZH.test(inWords(html())), inWords(html()).match(/.*[\u3400-\u9fff].*/)?.[0]);
  assert.match(inWords(html()), /<html lang="en">/);
});

test('what it says out of facts is English too: hats, festivals, answers, advice', (t) => {
  setLang('en'); B.newDecks(); t.after(() => { setLang('zh'); B.newDecks(); });
  const out = [];
  for (const x of [...Object.values(A.HATS).map((h) => h.name), ...Object.values(A.ANIMALS).map((a) => a.name), ...Object.values(A.COLOR_NAMES), ...Object.values(S.KINDS).flat()]) out.push(tr(x));
  const first = new Date(2026, 5, 3, 12).getTime();
  for (let d = 0; d < 800; d++) out.push(B.festival(first + d * J.DAY)?.line ?? null);
  for (let i = 0; i < 300; i++) out.push(B.petLine({ step: i % 10, today: 5e6 }, { name: 'Bob', room: 5e8 }));
  for (const ms of [1, 60_000, 3_600_000, 5_000_000]) out.push(B.span(ms));
  for (const disk of [{ drive: 'C:', free: 5e9, total: 1e12 }, { drive: 'C:', free: 9e11, total: 1e12 }]) out.push(B.advice({ disk, ticked: 5e9, map: { kinds: [{ id: 'build', name: tr(S.KINDS.build[0]), bytes: 9e9, items: [{ path: 'C:\\x', bytes: 9e9 }] }] }, grew: {}, move: { to: 'D:', bytes: 1e10 } }), B.advice({ disk, press: 5e9, map: { kinds: [], flat: [{ path: 'C:\\x', saves: 5e9 }] } }), B.advice({ disk, ticked: 0, map: { kinds: [{ id: 'build', name: tr(S.KINDS.build[0]), bytes: 9e9, items: [] }] }, grew: { build: 6e9 } }));
  for (const s of out) assert.ok(typeof s === 'string' ? !ZH.test(s) && !/undefined|NaN/.test(s) : s === null, s);
});

test('who gets which language: chosen in the menu, had it before there was a choice, or neither', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-lang-test-')), env = J.sandboxEnv(root), had = process.env.JAJA_LANG;
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); if (had === undefined) delete process.env.JAJA_LANG; else process.env.JAJA_LANG = had; });
  delete process.env.JAJA_LANG;
  const pet = (o) => { fs.mkdirSync(path.join(env.jaja, 'pet'), { recursive: true }); fs.writeFileSync(path.join(env.jaja, 'pet', 'pet.json'), JSON.stringify(o)); return J.chooseLang(env); };
  assert.equal(J.chooseLang(env), J.systemLang().lang);
  assert.deepEqual([pet({ animal: 'bear' }), pet({ lang: 'en' }), pet({ lang: 'zh' }), pet({ lang: 'auto' }) === J.systemLang().lang, pet({ lang: 'xx' }) === J.systemLang().lang], ['zh', 'en', 'zh', true, true]);
  process.env.JAJA_LANG = 'en'; assert.equal(pet({ lang: 'zh' }), 'en');
});

const run = (root, lang, ...a) => { const r = spawnSync(process.execPath, [path.join(HERE, 'jaja.mjs'), ...a], { encoding: 'utf8', env: { ...process.env, JAJA_SANDBOX: root, JAJA_LANG: lang } }); return r.stdout + r.stderr; };
const OLD = new Date(Date.now() - 20 * J.DAY);
const file = (p, text = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); fs.utimesSync(p, OLD, OLD); return p; };

test('the command line in English, from the first look to really deleting', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-lang-test-')), env = J.sandboxEnv(root);
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  file(path.join(env.claude, 'debug', 'a.txt'), 'x'.repeat(5000)); file(path.join(env.temp, 'old', 'my.docx')); file(path.join(env.temp, 'k', 'id_rsa')); file(path.join(env.codex, 'log', 'b.log')); file(path.join(env.home, '.cache', 'torch', 'm.bin'), 'x'.repeat(9000));
  fs.mkdirSync(path.join(root, 'big'), { recursive: true });
  for (const a of [['help'], ['scan', '--detail'], ['auto', '--dry-run'], ['auto'], ['deep'], ['deep', '--dry-run', '--pick', '1'], ['stomach'], ['restore'], ['restore', 'last', 'x'], ['restore', 'nope'], ['digest'], ['digest', '--fed'], ['move'], ['move', 'nope'], ['drop'], ['drop', env.home], ['squeeze', path.join(env.claude, 'debug')], ['squeeze', env.home], ['squeeze', '--back'], ['log']]) {
    const s = run(root, 'en', ...a);
    assert.ok(s.trim() && !ZH.test(s), `${a.join(' ')}: ${s}`);
  }
  assert.match(run(root, 'zh', 'help'), /清理 AI 工具留下的垃圾/);
});

test('the pet in English, and changing the language while it runs', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-lang-test-')), env = J.sandboxEnv(root), out = [];
  for (const d of [env.temp, env.claude, env.codex]) fs.mkdirSync(d, { recursive: true });
  const food = file(path.join(root, 'food', 'old thing.txt'), 'x'.repeat(4000)), crumb = file(path.join(env.claude, 'debug', 'a.txt'), 'x'.repeat(50_000)), secret = file(path.join(root, 'food', 'id_rsa'));
  const p = spawn(process.execPath, [path.join(HERE, 'pet', 'serve.mjs')], { env: { ...process.env, JAJA_SANDBOX: root, JAJA_LANG: 'en' }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  t.after(async () => { await new Promise((ok) => { p.once('exit', ok); p.stdin.end(); }); await new Promise((ok) => setTimeout(ok, 300)); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  readline.createInterface({ input: p.stdout }).on('line', (l) => out.push(JSON.parse(l)));
  const say = (m) => p.stdin.write(JSON.stringify(m) + '\n'), until = async (what, f) => { for (let i = 0; i < 400; i++) { const r = f(); if (r) return r; await new Promise((ok) => setTimeout(ok, 50)); } assert.fail('never: ' + what); };
  const bubbles = () => out.flatMap((m) => m.items ?? []).filter((i) => i?.say), menu = () => out.findLast((m) => m.t === 'menu');
  const words = () => { const l = []; const go = (v) => { if (typeof v === 'string') l.push(v); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['send', 'file', 'dir', 'key', 'url', 'sheet'].includes(k)) go(x); }; for (const m of out) go(m); return l.filter((s) => ZH.test(s) && !['中文', '语言 / Language'].includes(s)); };
  say({ t: 'hello' }); await until('a menu', menu);
  say({ t: 'check', paths: [food, secret] });
  const ask = await until('a question', () => bubbles().find((b) => b.buttons?.[0]?.send.t === 'eat'));
  assert.match(ask.say, /old thing\.txt/); say(ask.buttons[0].send);
  await until('a full mouth', () => bubbles().find((b) => /Ate 1 item/.test(b.say)));
  say({ t: 'clean' }); await until('crumbs', () => bubbles().some((b) => /Claude/.test(b.say)));
  for (const m of [{ t: 'pat' }, { t: 'pat' }, { t: 'stroke' }, { t: 'tickle' }, { t: 'odd' }, { t: 'wake' }, { t: 'free', list: [{ drive: 'X:', free: 9e9, total: 1e12 }] }, { t: 'askname' }, { t: 'name', value: 'Captain Fluffy' }, { t: 'undo' }, { t: 'undo' }, { t: 'undo' }, { t: 'digest' }, { t: 'check', paths: [secret] }, { t: 'home', tab: 'move' }]) say(m);
  const url = new URL((await until('the page', () => out.find((m) => m.t === 'open'))).url), key = new URLSearchParams(url.hash.slice(1)).get('k');
  assert.ok(!ZH.test(await (await fetch(url.origin + '/')).text()));
  for (const f of ['/lang.mjs', '/words.en.mjs']) assert.equal((await fetch(url.origin + f)).status, 200);
  const api = async (name, body = {}) => (await fetch(`${url.origin}/api/${name}`, { method: 'POST', headers: { 'x-jaja': key }, body: JSON.stringify(body) })).text();
  for (const [n, b] of [['state'], ['scan'], ['places'], ['look'], ['space'], ['take', { paths: ['x'] }], ['drop', {}], ['squeeze', {}], ['loosen', {}], ['move', { id: '..' }], ['restore', {}], ['digest', {}], ['loadpet', { id: 'x' }], ['set', { key: 'x' }], ['reveal', {}], ['savepet', {}]]) { const s = await api(n, b); assert.ok(!ZH.test(s), `${n}: ${s.match(/.{0,30}[\u3400-\u9fff].{0,30}/)?.[0]}`); }
  assert.deepEqual(words(), []);
  assert.match(JSON.stringify(menu()), /Captain Fluffy/);
  // The other way round: the menu, the next words and the page follow at once, and the choice is remembered.
  out.length = 0; say({ t: 'set', key: 'lang', value: 'zh' });
  await until('a Chinese menu', () => menu() && /腾地方/.test(JSON.stringify(menu())));
  assert.ok(ZH.test((await until('a word', () => bubbles()[0])).say));
  assert.match(await (await fetch(url.origin + '/')).text(), /形象工坊/); assert.match(await api('scan'), /调试日志|\[\]/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.jaja, 'pet', 'pet.json'), 'utf8')).lang, 'zh');
  assert.ok(fs.existsSync(food) && fs.existsSync(crumb) && fs.existsSync(secret));
});
