// Knows when Claude Code and Codex are working, finished or waiting for an answer, by reading the end of the session records they
// already write on this computer. Only markers are looked at (who, which kind of line, end of turn); nothing is stored or sent, no AI is called.
import fs from 'node:fs';
import path from 'node:path';

const RESCAN = 20_000, HOT = 30 * 60_000, STALE = 10 * 60_000, MOST = 4 * 1024 * 1024;

/** What one record line means: 'start', 'end', 'ask', 'stop' (interrupted) or null. */
export function meaning(line, tool) {
  if (tool === 'codex') {
    if (line.includes('"type":"task_complete"')) return 'end';
    if (line.includes('"type":"turn_aborted"')) return 'stop';
    if (line.includes('"type":"task_started"')) return 'start';
    return line.includes('"type":"response_item"') ? 'work' : null;
  }
  if (line.includes('"isSidechain":true')) return null;
  if (line.includes('"type":"assistant"')) {
    if (line.includes('"stop_reason":"end_turn"')) return 'end';
    if (line.includes('"stop_reason":"stop_sequence"')) return 'stop';
    return /"type":"tool_use"[^{}]*"name":"(AskUserQuestion|ExitPlanMode)"/.test(line) ? 'ask' : 'work';
  }
  if (line.includes('"type":"user"') && !line.includes('"isMeta":true')) return line.includes('[Request interrupted by user') ? 'stop' : 'work';
  return null;
}

export class Watcher {
  constructor(env, now = Date.now()) {
    this.roots = [[path.join(env.claude, 'projects'), 'claude', 2], [path.join(env.codex, 'sessions'), 'codex', 4]];
    this.files = new Map();
    this.scanned = -Infinity;
    this.born = now;
    this.spans = [];   // [tool, from, to]: when one was at work; whoever wants to know takes them out
  }

  /** Find session files written to lately. Files of helpers (subagents) lie deeper and are left out. */
  scan(now) {
    this.scanned = now;
    const walk = (dir, tool, depth) => {
      let names = [];
      try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of names) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth > 1) walk(p, tool, depth - 1); continue; }
        if (!e.name.endsWith('.jsonl') || this.files.has(p)) continue;
        try {
          const s = fs.statSync(p);
          // An old file is read from its end; one born after us from its start.
          if (now - s.mtimeMs < HOT) this.files.set(p, { tool, at: s.birthtimeMs > this.born ? 0 : s.size, rest: '', since: null, grew: s.mtimeMs, asking: false, place: '' });
        } catch { /* gone again */ }
      }
    };
    for (const [dir, tool, depth] of this.roots) walk(dir, tool, depth);
    for (const [p, f] of this.files) if (f.since === null && now - f.grew > HOT) this.files.delete(p);
  }

  /** Read what is new. Returns events: { kind: 'done' | 'ask', tool, place, ms }. */
  poll(now = Date.now()) {
    if (now - this.scanned >= RESCAN) this.scan(now);
    const events = [];
    for (const [p, f] of this.files) {
      let text = '';
      try {
        const size = fs.statSync(p).size;
        if (size < f.at) { f.at = size; f.rest = ''; }
        if (size > f.at) {
          if (size - f.at > MOST) { f.at = size - MOST; f.rest = ''; }
          const fd = fs.openSync(p, 'r');
          try {
            const b = Buffer.alloc(size - f.at), n = fs.readSync(fd, b, 0, b.length, f.at);
            // Kept as bytes-in-latin1: only ASCII markers are looked for, so a character cut in half does no harm.
            text = b.toString('latin1', 0, n);
            f.at += n;
          } finally { fs.closeSync(fd); }
        }
      } catch { this.files.delete(p); continue; }
      if (text) {
        const lines = (f.rest + text).split('\n');
        f.rest = lines.pop().slice(-MOST);
        for (const line of lines) this.line(f, line, now, events);
      }
      if (f.since !== null && !f.asking && now - f.grew > STALE) { this.spans.push([f.tool, f.since, f.grew]); f.since = null; }
    }
    // A question that was answered before we looked is no news.
    return events.filter((e) => e.kind !== 'ask' || e.of.asking).map(({ of, ...e }) => e);
  }

  line(f, line, now, events) {
    const m = meaning(line, f.tool);
    if (!m) return;
    f.grew = now;
    // The record knows when it was written; that is better than when we happened to look.
    const wrote = Date.parse(/"timestamp":"([^"]+)"/.exec(line)?.[1] ?? ''), at = wrote <= now ? wrote : now;
    const cwd = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(line.slice(0, 20_000));
    if (cwd) f.place = path.win32.basename(cwd[1].replace(/\\\\/g, '\\'));
    if (m === 'end' || m === 'stop') {
      if (m === 'end' && f.since !== null) events.push({ kind: 'done', tool: f.tool, place: niceName(f.place), ms: at - f.since });
      if (f.since !== null) this.spans.push([f.tool, f.since, at]);
      f.since = null; f.asking = false;
      return;
    }
    f.since ??= at;
    if (m === 'ask' && !f.asking) events.push({ kind: 'ask', tool: f.tool, place: niceName(f.place), ms: at - f.since, of: f });
    f.asking = m === 'ask';
  }

  /** 'call' while one waits for the user, 'work' while one is busy, otherwise null. */
  state() {
    const on = [...this.files.values()].filter((f) => f.since !== null);
    return on.some((f) => f.asking) ? 'call' : on.length ? 'work' : null;
  }
}

/** Folder names made by programs (ids, non-ASCII bytes) are not worth reading out. */
const niceName = (n) => (/^[\x20-\x7e]{1,24}$/.test(n) && !/^[0-9a-f]{8}-/.test(n) ? n : '');
