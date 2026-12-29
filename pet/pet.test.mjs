import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as J from '../lib.mjs';
import * as A from './art.mjs';
import { sheet } from './sheets.mjs';
import * as B from './brain.mjs';
import { Watcher, meaning } from './watch.mjs';
import { problems } from './look.mjs';

const MB = 1024 * 1024, HOUR = 3_600_000, T0 = Date.parse('2026-12-22T12:00:00-05:00');
const entry = (at, action, source, bytes) => ({ time: new Date(at).toISOString(), action, source, bytes, rule: 'r', path: 'p', result: 'ok' });
function box(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-pet-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = J.sandboxEnv(root);
  for (const d of [env.temp, env.claude, env.codex, path.join(env.home, 'Desktop')]) fs.mkdirSync(d, { recursive: true });
  return env;
}

test('the real meal of 2026-12-08 (60 files, 202.8 MB) makes it clearly fatter, and it is still chubby a day later', () => {
  const log = Array.from({ length: 60 }, (_, i) => entry(T0 + i * 10, 'eat', 'feed', 202.8 * MB / 60));
  assert.ok(B.status(log, T0 + 1000).step >= 4);
  assert.ok(B.status(log, T0 + 24 * HOUR).step >= 3);
  assert.ok(B.status(log, T0 + 14 * J.DAY).step === 0, 'it does slim down in the end');
});

test('even one tiny file shows, and feeding again and again always makes it rounder until it is full', () => {
  assert.ok(B.status([entry(T0, 'eat', 'feed', 5)], T0).step >= 1);
  const log = [];
  let last = 0;
  for (let i = 0; i < 5; i++) {
    log.push(entry(T0 + i * 20_000, 'eat', 'feed', 20 * MB));
    const w = B.status(log, T0 + i * 20_000).weight;
    assert.ok(w > last);
    last = w;
  }
  for (let i = 5; i < 20; i++) log.push(entry(T0 + i * 20_000, 'eat', 'feed', 500 * MB));
  const s = B.status(log, T0 + 20 * 20_000);
  assert.equal(s.step, A.STEPS - 1);
  assert.ok(s.weight <= 100);
});

test('automatic crumbs do not fatten it; putting a meal back takes the weight away', () => {
  const crumbs = Array.from({ length: 16 }, (_, i) => entry(T0 + i * 3 * HOUR, 'eat', 'auto', 0));
  assert.ok(B.status(crumbs, T0 + 48 * HOUR).step <= 1);
  const s = B.status([entry(T0, 'eat', 'feed', 300 * MB), entry(T0 + 60_000, 'restore', 'feed', 300 * MB)], T0 + 61_000);
  assert.equal(s.step, 0);
  assert.equal(s.eaten, 0);
});

test('refuses whole user folders, secrets and its own home; takes the rest; the meal can be put back', (t) => {
  const env = box(t), desk = path.join(env.home, 'Desktop'), a = path.join(desk, 'a.txt'), dir = path.join(desk, 'old');
  fs.writeFileSync(a, 'hello');
  fs.writeFileSync(path.join(desk, 'my-password.txt'), 'x');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'b.txt'), '1234');
  for (const p of [desk, env.home, path.join(desk, 'my-password.txt'), path.join(desk, 'gone.txt')]) assert.equal(B.checkFood(env, [p]).items.length, 0, p);
  assert.equal(B.checkFood(env, [dir], dir).items.length, 0);
  const c = B.checkFood(env, [a, dir, path.join(dir, 'b.txt'), a]);
  assert.deepEqual([c.items.length, c.bytes, c.files], [2, 9, 2]);
  assert.equal(J.eat(env, c.items, 'feed').eaten.length, 2);
  assert.ok(!fs.existsSync(a) && !fs.existsSync(dir));
  J.restore(env, J.batches(env).at(-1).m.batch);
  assert.equal(fs.readFileSync(a, 'utf8'), 'hello');
  assert.equal(fs.readFileSync(path.join(dir, 'b.txt'), 'utf8'), '1234');
});

test('getting fatter only makes it wider: the height never changes, and no pose touches the picture edge', () => {
  for (const animal of Object.keys(A.ANIMALS)) {
    let last = 0, tall = 0;
    for (let step = 0; step < A.STEPS; step++) {
      const width = (pose) => {
        const px = A.draw({ animal, color: 'natural' }, step, pose);
        let lo = A.W, hi = 0, up = A.H, down = 0;
        for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) if (px[(y * A.W + x) * 4 + 3] === 255) { lo = Math.min(lo, x); hi = Math.max(hi, x); up = Math.min(up, y); down = Math.max(down, y); }
        return [lo, hi, down - up];
      };
      const [lo, hi, height] = width({});
      if (step) assert.equal(height, tall, `${animal} ${step} height`); else tall = height;
      assert.ok(hi - lo > last, `${animal} ${step}`);
      last = hi - lo;
      if (step === A.STEPS - 1) for (const [name, a] of Object.entries(A.ANIMS)) for (const [pose] of a.frames) { const [l, r] = width({ ...pose, fx: [] }); assert.ok(l > 0 && r < A.W - 1, `${animal} ${name}`); }
    }
  }
});

test('all animations use the same frame numbers at every body size, so growing can swap pictures midway', () => {
  const at = (step) => sheet({ animal: 'capy', color: 'mint' }, step).anims;
  assert.deepEqual(at(0), at(9));
});

test('every hat fits on every animal at every size, and every pose used by the window exists', () => {
  for (const animal of Object.keys(A.ANIMALS)) for (const hat of [...Object.keys(A.HATS), 'none', 'own']) for (const step of [0, 9]) {
    assert.ok(A.topOf({ animal, color: 'natural', hat }) >= 8, `${animal} ${hat}`);
    const px = A.draw({ animal, color: 'natural', hat }, step, {});
    for (let x = 0; x < A.W; x++) assert.equal(px[x * 4 + 3], 0, `${hat} touches the top`);
  }
  const names = ['idle', ...Array.from({ length: 9 }, (_, i) => `idle${i}`), 'tapL', 'tapR', 'held', 'land', 'walk', 'wait', 'sleep', 'dnd', 'work', 'press', 'call', 'done', 'wave', 'cheer', 'stroke', 'pat', 'rub', 'shy', 'yawn', 'stretch', 'look', 'hum', 'sneeze',
    'dance', 'butterfly', 'jump', 'full', 'burp', 'eat', 'chew', 'gulp', 'grow', 'shrink', 'spit', 'refuse', 'think', 'noticeL', 'noticeR', 'sniffL', 'sniffR', 'munchL', 'munchR', ...A.ODDS];
  for (const n of names) assert.ok(A.ANIMS[n], n);
  for (let i = 0; i < 9; i++) assert.equal(A.ANIMS[`idle${i}`].frames.length, A.ANIMS.idle.frames.length);
});

test('squeezing shows: with every jump the heap under its feet gets lower and wider, and it never sinks in', () => {
  const heights = A.ANIMS.press.frames.map(([p]) => [p.fx?.find((f) => f[0] === 'stack')?.[1] ?? 0, -(p.dy ?? 0)]);
  assert.ok(heights.every(([k, up]) => k > 0 && up >= k), JSON.stringify(heights));
  const firsts = heights.map((h) => h[0]); assert.deepEqual([firsts[0] > firsts.at(-2), Math.min(...firsts)], [true, 1]);
});

test('the absurd moves bend the whole picture, keep its feet on the floor and end as if nothing had happened', () => {
  assert.ok(A.ODDS.length >= 8);
  for (const animal of Object.keys(A.ANIMALS)) for (const step of [0, 9]) for (const name of A.ODDS) {
    const frames = A.ANIMS[name].frames, look = { animal, color: 'natural', hat: 'party' };
    assert.ok(frames.some(([p]) => A.isOdd(p)), name);
    assert.ok(!A.isOdd(frames.at(-1)[0]), `${name} ends upright`);
    assert.ok(frames.reduce((t, f) => t + f[1], 0) < 8000, `${name} is short`);
    for (const [pose] of frames) {
      const px = A.draw(look, step, { ...pose, fx: [] }); let up = A.H, down = 0, lo = A.W, hi = 0;
      for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) if (px[(y * A.W + x) * 4 + 3] > 200) { up = Math.min(up, y); down = Math.max(down, y); lo = Math.min(lo, x); hi = Math.max(hi, x); }
      assert.ok(up > 0 && lo > 0 && hi < A.W - 1, `${animal} ${step} ${name} stays in the picture`);
      assert.ok(Math.abs(down + 1 - A.GROUND) <= 3, `${animal} ${step} ${name} stands on the floor: ${down + 1}`);
    }
  }
  assert.ok(!A.isOdd({ rot: 24 }) && A.isOdd({ rot: 12 }) && !A.isOdd({ phase: 3 }));
});

test('festivals, by the sun and by the moon', () => {
  const on = (d) => { const f = B.festival(new Date(`${d}T12:00:00`).getTime()); return f && [f.hat, f.line?.slice(0, 2)]; };
  for (const [day, hat, line] of [['2026-12-22', 'santa', undefined], ['2026-12-25', 'santa', '圣诞'], ['2026-12-31', 'party', '今年'], ['2027-02-05', 'lion', '除夕'], ['2027-02-06', 'lion', '新年'], ['2027-02-20', 'lion', '元宵'], ['2030-02-02', 'lion', '除夕'], ['2030-02-03', 'lion', '新年'], ['2030-02-17', 'lion', '元宵'], ['2026-09-25', null, '中秋'], ['2026-06-19', null, '端午']]) assert.deepEqual(on(day), [hat, line], day);
  assert.deepEqual([on('2030-02-01'), on('2026-11-11')], [null, null]);
});

test('no line comes twice before all of a kind were said', () => {
  const said = Array.from({ length: B.LINES.pet.length }, () => B.line('pet'));
  assert.equal(new Set(said).size, B.LINES.pet.length);
});

test('what it finds worth saying: what loses nothing first, and nothing at all when there is nothing to win', () => {
  const GB = 1024 ** 3, map = { kinds: [{ id: 'build', name: '编译', bytes: 9 * GB, items: [{ path: 'C:\\x', bytes: 9 * GB }] }], flat: [{ path: 'C:\\x', saves: 5 * GB }, { path: 'K:\\y', saves: 9 * GB }] }, full = { drive: 'C:', free: 9 * GB, total: 900 * GB }, fine = { drive: 'C:', free: 500 * GB, total: 900 * GB };
  assert.match(B.advice({ disk: full, map, ticked: GB, move: { to: 'K:', bytes: 2 * GB } }), /^C 盘只剩 9\.0 GB 了。\n不删东西，光压扁就能腾出约 5\.0 GB，有 2\.0 GB 缓存/, 'only what helps this drive');
  assert.match(B.advice({ disk: fine, map, ticked: 0, press: 14 * GB }), /一个文件都不删.*14\.0 GB/);
  assert.equal(B.advice({ disk: fine, map, ticked: 0, press: GB }), null);
});

test('notices when Claude and Codex start, ask, finish or are stopped, from what is appended only', (t) => {
  const env = box(t), dir = path.join(env.claude, 'projects', 'K--demo'), log = path.join(dir, 's.jsonl');
  const cdir = path.join(env.codex, 'sessions', '2026', '12', '25'), clog = path.join(cdir, 'rollout.jsonl');
  fs.mkdirSync(path.join(dir, 's', 'subagents'), { recursive: true }); fs.mkdirSync(cdir, { recursive: true });
  const says = (stop, extra = '') => `{"cwd":"K:\\\\demo","type":"assistant","message":{"content":[${extra}],"stop_reason":"${stop}"}}\n`, asks = '{"cwd":"K:\\\\demo","type":"user","message":{"role":"user","content":"hi"}}\n';
  fs.writeFileSync(log, says('end_turn')); fs.writeFileSync(clog, '');
  const now = Date.now(), w = new Watcher(env, now);
  assert.deepEqual(w.poll(now), [], 'what was there before is not news');
  assert.equal(w.state(), null);
  fs.appendFileSync(log, asks);
  assert.deepEqual(w.poll(now + 3000), []);
  assert.equal(w.state(), 'work');
  fs.appendFileSync(log, says('tool_use', '{"type":"tool_use","id":"t","name":"AskUserQuestion","input":{}}'));
  assert.deepEqual(w.poll(now + 6000).map((e) => [e.kind, e.tool, e.place]), [['ask', 'claude', 'demo']]);
  assert.equal(w.state(), 'call');
  const end = says('end_turn');
  fs.appendFileSync(log, asks + end.slice(0, 30));
  assert.deepEqual(w.poll(now + 9000), []);
  assert.equal(w.state(), 'work', 'half a line waits for its other half');
  fs.appendFileSync(log, end.slice(30) + '{"type":"cost-state"}\n');
  assert.deepEqual(w.poll(now + 63_000).map((e) => [e.kind, e.ms]), [['done', 60_000]]);
  assert.equal(w.state(), null);
  fs.appendFileSync(clog, '{"type":"event_msg","payload":{"type":"task_started"}}\n');
  w.poll(now + 64_000);
  fs.appendFileSync(clog, '{"type":"event_msg","payload":{"type":"task_complete"}}\n');
  assert.deepEqual(w.poll(now + 90_000).map((e) => [e.kind, e.tool, e.ms]), [['done', 'codex', 26_000]]);
  fs.appendFileSync(log, asks);
  w.poll(now + 91_000);
  fs.appendFileSync(log, '{"type":"user","message":{"content":"[Request interrupted by user]"}}\n');
  assert.deepEqual(w.poll(now + 92_000), [], 'a stop is not a finish');
  assert.equal(w.state(), null);
  fs.appendFileSync(log, asks);
  w.poll(now + 93_000);
  w.poll(now + 93_000 + 11 * 60_000);
  assert.equal(w.state(), null, 'ten silent minutes: it is not working any more');
  const stamp = (s) => `,"timestamp":"${new Date(now + s).toISOString()}"}\n`;
  fs.appendFileSync(log, asks.replace('}\n', stamp(700_000)).replace('}}', '}') + says('tool_use', '{"type":"tool_use","id":"t","name":"AskUserQuestion","input":{}}') + '{"type":"assistant","stop_reason":"end_turn"' + stamp(745_000));
  assert.deepEqual(w.poll(now + 760_000).map((e) => [e.kind, e.ms]), [['done', 45_000]], 'the times in the record count, and an answered question is no news');
  assert.equal(meaning('{"isSidechain":true,"type":"assistant","stop_reason":"end_turn"}', 'claude'), null);
});

test('every body reads at real size: light from the left, few lonely pixels, a clear outline', () => {
  for (const animal of Object.keys(A.ANIMALS)) for (const color of Object.keys(A.COLORS)) for (const step of [0, 4, 9]) assert.deepEqual(problems({ animal, color }, step).out, [], `${animal} ${color} ${step}`);
});
