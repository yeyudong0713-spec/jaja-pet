// "npx <the package> need 20 C": packed, fetched and run the way somebody else would, without the network and away from the user's own npm cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import * as B from './build.mjs';
import * as J from '../lib.mjs';

const ROOT = path.dirname(import.meta.dirname), NPM = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

test('one command, nothing installed: everything is in the package, the page and the terminal work', { skip: fs.existsSync(NPM) ? false : 'this Node has no npm next to it', timeout: 110_000 }, async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-npx-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 }));
  const box = path.join(d, 'box'), home = J.sandboxEnv(box).home, old = new Date(Date.now() - 20 * J.DAY), web = path.join(home, 'web'), x = path.join(web, 'node_modules', 'x'); fs.mkdirSync(x, { recursive: true });
  for (const n of ['package.json', 'package-lock.json']) fs.writeFileSync(path.join(web, n), '{}');
  for (let i = 0; i < 200; i++) { const f = path.join(x, `${i}.js`); fs.writeFileSync(f, `${i} ` + 'module.exports = function again() { return again; };\n'.repeat(20_000)); fs.utimesSync(f, old, old); }
  const env = { ...process.env, npm_config_update_notifier: 'false', npm_config_registry: 'http://127.0.0.1:9/', JAJA_SANDBOX: box, JAJA_LANG: 'en' };
  const npm = (args, seen = () => {}) => new Promise((done) => { const c = spawn(process.execPath, [NPM, ...args], { cwd: d, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', all = ''; c.stdout.on('data', (b) => { out += b; all += b; seen(out); }); c.stderr.on('data', (b) => { all += b; }); c.on('close', (code) => done({ code, out, all })); });

  const packed = await npm(['pack', ROOT, '--json', '--cache', path.join(box, 'cache'), '--pack-destination', d]); assert.equal(packed.code, 0, packed.all);
  const info = Object.values(JSON.parse(packed.out))[0], names = new Set(info.files.map((f) => f.path)), tgz = fs.readdirSync(d).find((f) => f.endsWith('.tgz'));
  for (const [, to] of B.program()) assert.ok(names.has(to.replace('jaja-node/', '')), to);
  for (const n of ['setup/build.mjs', 'setup/setup.mjs', 'setup/setup.ps1', 'setup/node-license/v26.13.1.txt', 'README.md', 'LICENSE']) assert.ok(names.has(n), n);
  assert.deepEqual([...names].filter((n) => /test\.mjs|look\.mjs|\.claude|\.github|^docs/.test(n)), []);

  // Fetched from an address, as from the releases page.
  const server = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/octet-stream' }); r.end(fs.readFileSync(path.join(d, tgz))); }); await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); t.after(() => server.close());
  const from = `http://127.0.0.1:${server.address().port}/v${B.VERSION}/${tgz}`, run = (args, seen) => npm(['exec', '--yes', '--cache', path.join(box, 'cache'), '--package', from, '--', 'jaja', ...args], seen);
  const help = await run(['help']); assert.equal(help.code, 0, help.all); assert.match(help.out, /need <GB>/); assert.doesNotMatch(help.out, /[\u3400-\u9fff]/);
  let shut = null;
  // One after the other: two at once would each see the other one's npm at work (its command line names the sandbox, so it counts).
  const plan = await run(['need', '0.1', 'C', '--yes']), page = await run(['page'], (out) => { const m = /"url":"(http:[^#]+)#k=(\w+)/.exec(out); if (m) shut ??= (async () => { const ask = (n) => fetch(m[1] + 'api/' + n, { method: 'POST', headers: { 'x-jaja': m[2] }, body: '{}' }); const s = (await (await ask('state')).json()).ok; await ask('bye'); return s.page; })(); });
  assert.equal(plan.code, 0, plan.all); assert.match(plan.out, /Squeeze .*node_modules/); assert.match(plan.out, /My part of it: 19\d/, 'the npx that waits for us is no reason to leave node_modules alone');
  assert.ok(fs.statSync(path.join(x, '7.js')).blocks * 512 < fs.statSync(path.join(x, '7.js')).size / 2);
  assert.equal(page.code, 0, page.all); assert.equal(await shut, true, 'the page was there, and closing it ended everything');
});
