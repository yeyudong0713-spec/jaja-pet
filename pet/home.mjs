// The pet's "home": one page for making a pet from a photo, for cleaning with a full list, and for looking into its stomach.
// Served only to this computer, only while it is open, and only to whoever knows the one-time key in the page's address.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tr, english } from '../lang.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = { '/': ['home.html', 'text/html'], '/home.js': ['home.js', 'text/javascript'], '/home.css': ['home.css', 'text/css'], '/icon.png': ['icon.png', 'image/png'] };
for (const f of ['art.mjs', 'rig.mjs', 'cut.mjs', 'find.mjs', 'cutter.mjs', 'segment.mjs', 'model/ort.wasm.min.mjs', 'model/ort-wasm-simd-threaded.mjs']) FILES['/' + f] = [f, 'text/javascript'];
FILES['/model/ort-wasm-simd-threaded.wasm'] = ['model/ort-wasm-simd-threaded.wasm', 'application/wasm'];
FILES['/model/u2netp.onnx'] = ['model/u2netp.onnx', 'application/octet-stream'];
const HEAD = {
  // The page may talk to nobody but us: a photo cannot leave this computer even by mistake. (wasm-unsafe-eval lets our own model run, no foreign code.)
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
};
FILES['/lang.mjs'] = ['../lang.mjs', 'text/javascript'];
FILES['/words.en.mjs'] = ['../words.en.mjs', 'text/javascript'];
const MOST = 6 * 1024 * 1024;
/** The page is written in Chinese; its words are changed before it goes out, so nobody sees them change. */
export const inWords = (html) => (english() ? html.replace('<html lang="zh-CN">', '<html lang="en">').replace(/(>\s*)([^<>]*?[\u3400-\u9fff][^<>]*?)(\s*<)/g, (_, a, s, b) => a + tr(s) + b).replace(/(aria-label|title|placeholder)="([^"]*[\u3400-\u9fff][^"]*)"/g, (_, n, s) => `${n}="${tr(s)}"`) : html);

export class Home {
  /** api: { name: (body) => result or promise }. quiet = ms without any sign of life from the page after which the door closes. */
  constructor(api, quiet = 5 * 60_000) { this.api = api; this.quiet = quiet; this.server = null; this.key = ''; this.port = 0; this.seen = 0; }

  /** The address to open; starts the server when it is not running. */
  async open(tab = '', more = {}) {
    if (!this.server) await this.start();
    this.seen = Date.now();
    return `http://127.0.0.1:${this.port}/#k=${this.key}${tab ? `&tab=${tab}` : ''}${Object.entries(more).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('')}`;
  }
  async start() {
    this.key = crypto.randomBytes(24).toString('hex');
    const server = http.createServer((q, r) => this.answer(q, r).catch(() => { try { r.destroy(); } catch { /* gone */ } }));
    await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
    this.server = server; this.port = server.address().port; this.seen = Date.now();
    this.timer = setInterval(() => { if (Date.now() - this.seen > this.quiet) this.close(); }, Math.min(30_000, this.quiet));
    this.timer.unref();
  }
  close() { clearInterval(this.timer); this.server?.close(); this.server?.closeAllConnections?.(); this.server = null; }

  async answer(q, r) {
    const end = (code, type, body) => { r.writeHead(code, { ...HEAD, 'Content-Type': type + (/^(text|application\/json)/.test(type) ? '; charset=utf-8' : '') }); r.end(body); };
    const json = (code, o) => end(code, 'application/json', JSON.stringify(o));
    // Another website cannot reach us under a name of its own (DNS rebinding), nor from its own pages.
    const own = `127.0.0.1:${this.port}`, from = q.headers.origin;
    if (q.headers.host !== own || (from !== undefined && from !== `http://${own}`)) return json(403, { error: 'no' });
    const url = (q.url ?? '/').split('?')[0];
    if (q.method === 'GET') { const f = Object.hasOwn(FILES, url) ? FILES[url] : null; return f ? end(200, f[1], url === '/' ? inWords(fs.readFileSync(path.join(HERE, f[0]), 'utf8')) : fs.readFileSync(path.join(HERE, f[0]))) : json(404, { error: 'not here' }); }
    if (q.method !== 'POST' || !url.startsWith('/api/')) return json(404, { error: 'not here' });
    const key = Buffer.from(String(q.headers['x-jaja'] ?? '')), right = Buffer.from(this.key);
    if (key.length !== right.length || !crypto.timingSafeEqual(key, right)) return json(403, { error: 'no' });
    this.seen = Date.now();
    const parts = [];
    let size = 0;
    for await (const c of q) { size += c.length; if (size > MOST) { json(413, { error: tr`太大了` }); q.destroy(); return; } parts.push(c); }
    const name = url.slice(5);
    if (!Object.hasOwn(this.api, name)) return json(404, { error: 'not here' });
    try {
      const body = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {};
      json(200, { ok: (await this.api[name](body && typeof body === 'object' ? body : {})) ?? null });
    } catch (e) { json(400, { error: e.message }); }
    this.seen = Date.now();
  }
}
