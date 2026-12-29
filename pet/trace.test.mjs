// The signature move: an AI finishes, its crumbs lie on the floor, the pet walks over, eats them and says who left them and how much.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as J from '../lib.mjs';
import * as A from './art.mjs';
import * as T from './trace.mjs';
import { Watcher } from './watch.mjs';

const MB = 1024 * 1024, HOUR = 3_600_000, HERE = path.dirname(fileURLToPath(import.meta.url));
function box(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-trace-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const env = J.sandboxEnv(root);
  for (const d of [env.temp, env.claude, env.codex]) fs.mkdirSync(d, { recursive: true });
  return { root, env };
}
function file(p, age, text = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  const at = new Date(Date.now() - age * J.DAY);
  fs.utimesSync(p, at, at);
  return p;
}
/** A tool as npx unpacks it, `files` small files big. */
function tool(env, id, name, files = 3, age = 9, size = 1) {
  const d = path.join(env.local, 'npm-cache', '_npx', id);
  file(path.join(d, 'package.json'), age, JSON.stringify({ _npx: { packages: [name] } }));
  for (let i = 0; i < files; i++) file(path.join(d, 'node_modules', 'x', `${i}.js`), age, 'y'.repeat(size));
  return d;
}

test('the folder says who left it; for what npx unpacked, the hours of work do; and nobody is blamed on a guess', (t) => {
  const { root, env } = box(t), now = Date.now(), turns = new T.Turns(path.join(root, 'turns.jsonl'), now);
  turns.add([['claude', now - 10 * HOUR, now - 9 * HOUR], ['codex', now - 9.5 * HOUR, now - 8 * HOUR]]);
  assert.deepEqual([9.8, 9.2, 8.5, 5].map((h) => turns.who(now - h * HOUR)), ['claude', null, 'codex', null], 'both at work, or none: not known');
  const d = tool(env, 'aaaa', 'netlify-cli@latest'), e = tool(env, 'bbbb', '@scope/thing@1.2.3'), odd = tool(env, 'cccc', 'C:\\Users\\me\\private');
  const seen = (rule, p, bytes, made) => ({ rule, path: p, bytes, files: 1, made });
  const g = T.trail([seen('claude-scratch', path.join(env.claude, 'debug', 'a'), 3 * MB), seen('npx', d, 5 * MB, now - 9.8 * HOUR), seen('codex-logs', path.join(env.codex, 'log', 'a'), MB), seen('npx', e, 100 * MB, now - 5 * HOUR), seen('npx', odd, 1, now - 5 * HOUR), { rule: 'temp-files', original: path.join(env.temp, 'codex', 'q.tmp'), stored: 'x', bytes: 7, files: 1 }, seen('temp-old', path.join(env.temp, 'q'), 2 * MB, now - 9.8 * HOUR)], turns);
  assert.deepEqual(g.map((x) => [x.who, x.ai, x.bytes, x.count, x.names]), [['npx', false, 100 * MB + 1, 2, ['@scope/thing']], ['claude', true, 8 * MB, 2, ['netlify-cli']], ['temp-old', false, 2 * MB, 1, []], ['codex', true, MB + 7, 2, []]]);
  assert.match(T.lines(g), /npm 临时装的工具：100\.0 MB（@scope\/thing）\nClaude：8\.0 MB（临时装的 netlify-cli）\n/);
  assert.ok(!T.lines(g).includes('private'), 'a path is not read out');
  assert.deepEqual([T.colours(g), T.colours(g.slice(1, 2))], [['claude', 'codex', 'other'], ['claude']]);
});

test('the hours of work are kept over a restart, and forgotten after forty days', (t) => {
  const { root } = box(t), f = path.join(root, 'deep', 'turns.jsonl'), now = Date.now();
  const a = new T.Turns(f, now);
  a.add([['claude', now - 50 * J.DAY, now - 50 * J.DAY + HOUR], ['codex', now - J.DAY, now - J.DAY + HOUR]]);
  a.add([]);
  fs.appendFileSync(f, 'broken\n["x"]\n["claude","a","b"]\n');
  const b = new T.Turns(f, now);
  assert.deepEqual([b.who(now - J.DAY + 60_000), b.who(now - 50 * J.DAY + 60_000)], ['codex', null]);
  assert.equal(fs.readFileSync(f, 'utf8').trim().split('\n').length, 1, 'only what still counts stays in the file');
});

test('the watcher hands over when each tool was at work, also when it was stopped', (t) => {
  const { env } = box(t), dir = path.join(env.claude, 'projects', 'p'), log = path.join(dir, 's.jsonl'), now = Date.now();
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(log, '');
  const w = new Watcher(env, now), user = '{"type":"user","message":{"content":"hi"}}\n';
  w.poll(now); fs.appendFileSync(log, user); w.poll(now + 1000);
  fs.appendFileSync(log, '{"type":"assistant","message":{"stop_reason":"end_turn"}}\n'); w.poll(now + 31_000);
  fs.appendFileSync(log, user); w.poll(now + 40_000);
  fs.appendFileSync(log, '{"type":"user","message":{"content":"[Request interrupted by user]"}}\n'); w.poll(now + 50_000);
  assert.deepEqual(w.spans.splice(0), [['claude', now + 1000, now + 31_000], ['claude', now + 40_000, now + 50_000]]);
});

test('what the last round left is too hot to eat: it is measured, with the days until it may be eaten', (t) => {
  const { root, env } = box(t), before = Date.now() - 1000;
  tool(env, 'aaaa', 'old-one', 2, 9, 1000); tool(env, 'bbbb', 'new-one', 2, 0, 2000);
  const groups = J.scan(env, [], ['auto']), turns = new T.Turns(path.join(root, 't'), Date.now());
  const hot = T.fresh(groups, before);
  assert.deepEqual([hot.bytes > 4000 && hot.bytes < 5000, hot.days], [true, 3]);
  assert.equal(T.fresh(groups, Date.now() + 5000).bytes, 0, 'told once, not every time');
  assert.equal(T.trail(groups.flatMap((g) => g.items.filter((i) => i.tick)), turns)[0].names[0], 'old-one');
});

test('the pile on the floor gets smaller with every bite, for every mix of owners', () => {
  const { w, h, n } = A.PILE;
  for (const who of [['claude'], ['codex'], ['other'], ['claude', 'codex', 'other']]) {
    let last = Infinity;
    for (let s = 0; s < n; s++) {
      const px = A.pile(who, s); let area = 0, low = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] === 255) { area++; low = Math.max(low, y); assert.ok(x > 0 && x < w - 1 && y > 0, `${who} ${s} fits`); }
      assert.ok(area > 0 && area < last * 0.8, `${who} ${s}: ${area} after ${last}`);
      assert.equal(low, h - 1, 'it lies on the floor');
      last = area;
    }
  }
  assert.notDeepEqual(A.pile(['claude'], 0), A.pile(['codex'], 0));
  for (const move of ['notice', 'munch', 'sniff']) for (const side of ['L', 'R']) assert.ok(A.ANIMS[move + side], move + side);
  assert.ok(A.ANIMS.munchL.at > 0 && A.ANIMS.sniffR.loop);
});

// ---------- the whole thing, with the real head and the real chore, in a sandbox ----------
function head(t, root) {
  const p = spawn(process.execPath, [path.join(HERE, 'serve.mjs')], { env: { ...process.env, JAJA_SANDBOX: root, JAJA_LANG: 'zh' }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }), items = [], waits = [];
  let base = null;
  t.after(() => new Promise((ok) => { p.once('exit', ok); p.stdin.end(); }));
  readline.createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.t === 'clear') items.length = 0; if (m.base) base = m.base; items.push(...(m.items && m.t === 'queue' ? m.items : [])); for (const w of [...waits]) if (w.test(items)) { waits.splice(waits.indexOf(w), 1); w.ok(items.splice(0)); } });
  return {
    say: (m) => p.stdin.write(JSON.stringify(m) + '\n'), base: () => base, drop: () => items.splice(0),
    until: (test, what) => new Promise((ok, no) => { const w = { test, ok: (v) => { clearTimeout(late); ok(v); } }, late = setTimeout(() => no(new Error(`${what}: ${JSON.stringify(items).slice(0, 900)}`)), 60_000); waits.push(w); if (test(items)) { waits.splice(waits.indexOf(w), 1); w.ok(items.splice(0)); } }),
  };
}
const says = (l) => l.filter((i) => i.say).map((i) => i.say).join('\n'), wentHome = (l) => l.some((i) => i.go === 'home');
/** The steps of the move without what belongs to other things. */
const steps = (l) => l.map((i) => (i.pile ? 'pile' : i.pile === null ? 'gone' : i.go ? `go ${i.go}` : i.bite ? 'bite' : i.say ? 'say' : i.play)).filter((s) => !['look', 'cheer', 'grow'].includes(s));

test('a finished AI: the pile appears, it walks over, eats bite by bite, names who left it, and goes back', async (t) => {
  const { root, env } = box(t), now = Date.now();
  fs.mkdirSync(path.join(env.jaja, 'pet'), { recursive: true });
  fs.writeFileSync(path.join(env.jaja, 'pet', 'turns.jsonl'), JSON.stringify(['claude', now - HOUR, now + HOUR]) + '\n');
  const eaten = tool(env, 'aaaa', 'netlify-cli', 4, 9, 2 * MB), kept = tool(env, 'bbbb', 'fresh-one', 2, 0);
  const h = head(t, root);
  h.say({ t: 'hello' }); await h.until((l) => l.length > 0, 'hello'); h.drop();
  // One round of Claude, as its own record shows it, then the clock of the pet moves on.
  const log = path.join(env.claude, 'projects', 'p', 's.jsonl');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const stamp = (s) => `"timestamp":"${new Date(Date.now() + s * 1000).toISOString()}"`;
  h.say({ t: 'time', add: 2 * HOUR });
  fs.writeFileSync(log, ''); h.say({ t: 'watch' });
  await new Promise((ok) => setTimeout(ok, 300));
  fs.appendFileSync(log, `{"type":"user","message":{"content":"hi"},${stamp(7100)}}\n{"type":"assistant","message":{"stop_reason":"end_turn"},${stamp(7190)}}\n`);
  h.say({ t: 'time', add: 30_000 }); h.say({ t: 'watch' }); h.say({ t: 'time', add: 30_000 });
  h.say({ t: 'tick', away: 1, pids: [] });
  const l = await h.until(wentHome, 'the whole move'), s = steps(l);
  assert.deepEqual(s.slice(s.indexOf('pile')).filter((x) => x !== 'done'), ['pile', 'noticeX', 'go pile', 'bite', 'bite', 'bite', 'chew', 'gulp', 'say', 'rub', 'go home'].map((x) => (x === 'noticeX' ? 'notice' : x)));
  assert.match(says(l), /Claude/); assert.match(says(l), /8\.0 MB/); assert.match(says(l), /netlify-cli/);
  const pile = l.find((i) => i.pile).pile;
  assert.ok(fs.existsSync(pile.file) && pile.reach > 10 && pile.from === 1, JSON.stringify(pile));
  assert.deepEqual([fs.existsSync(eaten), fs.existsSync(kept)], [false, true], 'only what is old enough');
  // Wrongly eaten: it comes back out.
  h.say(l.find((i) => i.buttons).buttons[0].send);
  await h.until((x) => /放回 1 项/.test(says(x)), 'spit');
  assert.ok(fs.existsSync(eaten));
});

test('a folder dropped on it: squeezed instead of eaten, asked for in one bubble, and never what may not be read', async (t) => {
  const { root, env } = box(t), dir = path.join(root, 'stuff'), text = 'the same words again and again, '.repeat(40_000), h = head(t, root);
  for (let i = 0; i < 12; i++) file(path.join(dir, `${i}.log`), 1, text + i);
  const key = file(path.join(dir, 'id_rsa'), 1, text);
  h.say({ t: 'hello' }); await h.until((l) => l.length > 0, 'hello'); h.drop();
  h.say({ t: 'check', paths: [dir] });
  const q = (await h.until((l) => l.some((i) => i.buttons?.[0]?.send.t === 'press'), 'the question')).find((i) => i.buttons);
  assert.deepEqual(q.buttons.map((b) => b.send.t), ['press', 'cancel'], 'a key is in it: it is not eaten'); assert.match(q.say, /压扁/);
  const size = () => fs.readdirSync(dir).reduce((n, f) => n + fs.lstatSync(path.join(dir, f)).blocks * 512, 0), before = size();
  h.say(q.buttons[0].send);
  assert.match(says(await h.until((l) => /腾出/.test(says(l)), 'squeezed')), /腾出 1\d\.\d MB/);
  assert.ok(size() < before * 0.3, `${size()} of ${before}`); assert.ok(fs.lstatSync(key).blocks * 512 >= text.length);
  assert.equal(fs.readFileSync(path.join(dir, '3.log'), 'utf8'), text + 3);
});

test('the guard: a drive that fills up is told at once, also in quiet mode, and only once', async (t) => {
  const { root } = box(t), h = head(t, root), GB = 1024 ** 3, free = (gb) => h.say({ t: 'free', list: [{ drive: 'X:', free: gb * GB, total: 900 * GB }] });
  h.say({ t: 'hello' }); await h.until((l) => l.length > 0, 'hello'); h.say({ t: 'set', key: 'dnd', value: true }); h.drop();
  for (let gb = 60; gb > 30; gb -= 6) { free(gb); h.say({ t: 'time', add: 10_000 }); }
  const l = await h.until((x) => /飞快写满/.test(says(x)), 'the alarm');
  assert.match(says(l), /X 盘正在被飞快写满！\n还剩 \d+\.\d GB，照这样大约 \d+ 分钟就满/);
  for (let gb = 29; gb > 14; gb -= 5) { free(gb); h.say({ t: 'time', add: 10_000 }); }
  await new Promise((ok) => setTimeout(ok, 1500));
  assert.ok(!/飞快写满/.test(says(h.drop())), 'told once');
});

test('a heap too big to decide alone: it stands beside it and asks; one click eats exactly that, a no leaves everything', async (t) => {
  const { root, env } = box(t), d = tool(env, 'aaaa', 'huge', J.AUTO_MAX_FILES + 1), h = head(t, root);
  h.say({ t: 'hello' }); await h.until((l) => l.length > 0, 'hello'); h.drop();
  h.say({ t: 'clean' });
  const ask = await h.until((l) => l.some((i) => i.buttons?.length === 3), 'question'), s = steps(ask), q = ask.find((i) => i.buttons?.length === 3);
  assert.deepEqual(s.slice(s.indexOf('pile')), ['pile', 'notice', 'go pile', 'say']);
  assert.match(q.say, /huge/);
  assert.ok(fs.existsSync(d), 'nothing happens before the answer');
  h.say(q.buttons[2].send);
  assert.ok(steps(await h.until(wentHome, 'no')).includes('gone'));
  h.say(q.buttons[0].send); await h.until(wentHome, 'an old question is over');
  assert.ok(fs.existsSync(d));
  h.say({ t: 'clean' });
  const again = await h.until((l) => l.some((i) => i.buttons?.length === 3), 'question again'), late = tool(env, 'bbbb', 'later');
  h.say(again.find((i) => i.buttons?.length === 3).buttons[0].send);
  await h.until((l) => l.some((i) => i.pile?.keep), 'it looks once more'); assert.equal(h.base(), 'sniff');
  const done = await h.until(wentHome, 'eaten');
  assert.ok(steps(done).filter((x) => x === 'bite').length >= 2);
  assert.deepEqual([fs.existsSync(d), fs.existsSync(late)], [false, true], 'exactly what was in the question');
  assert.notEqual(h.base(), 'sniff');
});
