import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as J from './lib.mjs';
import { Gate, EVERY, culprit, letters, freeNow } from './guard.mjs';

const GB = 1024 ** 3;
/** free(i) in GB, every ten seconds; what it said, with the time in seconds. */
const run = (free, n, { total = 200, gate = new Gate(), from = 0 } = {}) => Array.from({ length: n }, (_, i) => gate.look((from + i) * EVERY, [{ drive: 'C:', free: free(i) * GB, total: total * GB }]).map((a) => [a.why, (from + i) * 10, Math.round(a.left * 10) / 10])).flat();

test('a drive that is filled within minutes is told once, early enough', () => {
  assert.deepEqual(run((i) => 24 - i * 0.8, 20), [['fast', 50, 4.2]], '4.8 GB a minute, told below 20 GB');
  const quick = run((i) => 39 - i * 5, 7);
  assert.deepEqual(quick.map((a) => a[0]), ['fast']); assert.ok(quick[0][1] <= 30, 'half a GB a second: at the first chance');
});

test('no alarm for ordinary life', () => {
  assert.deepEqual(run(() => 15, 50), [], 'little room, but nothing happens');
  assert.deepEqual(run((i) => 39 - i * 0.1, 60), [], 'a slow download');
  assert.deepEqual(run((i) => (i < 5 ? 60 : 45), 50), [], 'one big copy that is over');
  assert.deepEqual(run((i) => 100 + i, 50), [], 'it gets emptier');
});

test('growing for minutes with a lot of room is only a reason to look; nearly nothing left is told at once', () => {
  assert.deepEqual(run((i) => 150 - i * 0.3, 40).map((a) => a[0]), ['grows']);
  assert.deepEqual(run(() => 1.5, 30).map((a) => a.slice(0, 2)), [['low', 0]]);
  assert.deepEqual(run(() => 1.5, 5, { total: 4 }), [], 'a tiny drive is always like that');
});

test('what is over may be told again; a sleeping computer is no sign of anything', () => {
  const gate = new Gate(), a = run((i) => 24 - i * 0.8, 15, { gate }), b = run(() => 13, 30, { gate, from: 15 }), c = run((i) => 13 - i * 0.6, 12, { gate, from: 45 });
  assert.deepEqual([a, b, c].map((l) => l.map((x) => x[0])), [['fast'], [], ['fast']]);
  const g2 = new Gate(); run(() => 60, 10, { gate: g2 }); assert.deepEqual(run(() => 10, 10, { gate: g2, from: 2000 }), []);
});

test('finds the file that grows', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-test-')), env = J.sandboxEnv(root); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(env.temp, 'claude', 'p', 'tasks', 'b1.output'), still = path.join(env.temp, 'big.bin'); for (const p of [log, still]) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(300_000)); }
  const timer = setInterval(() => fs.appendFileSync(log, Buffer.alloc(50_000)), 20), r = await culprit(env, log.slice(0, 2), { wait: 300, least: 100_000, programs: false }); clearInterval(timer);
  assert.deepEqual([r.file.path, r.file.ai, r.who], [J.real(log), 'Claude', null]); assert.ok(r.file.grew > 0);
  assert.deepEqual(await culprit(env, log.slice(0, 2), { wait: 50, least: 100_000, programs: false }), { file: null, who: null });
});

test('the drives of this computer', () => { const l = letters(); assert.ok(l.includes(process.env.SystemDrive ?? 'C:')); assert.ok(freeNow(l).every((d) => d.free > 0 && d.total > d.free)); assert.deepEqual(freeNow(['1:']), []); });
