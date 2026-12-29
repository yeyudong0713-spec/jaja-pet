// Watches how fast the drives fill up. AI tools sometimes write logs of hundreds of gigabytes while nobody looks; then every minute counts.
// It only counts and tells: nothing is stopped, closed or deleted. Nothing but the free space is asked for until something is wrong.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as J from './lib.mjs';

const MB = 1024 ** 2, GB = 1024 ** 3, SEC = 1000, MIN = 60 * SEC;
export const EVERY = 10 * SEC;
/** At least this much a minute, for half a minute, is "fast". */
const FAST = GB / MIN, HALF = 28 * SEC, LONG = 3 * MIN;
const NEARLY = 20 * GB, LOW = 2 * GB;

/** Which drives there are to look at (the letters of what is built in), asked once. */
export function letters() {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try { return execFileSync(exe, ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3').DeviceID -join ' '"], { encoding: 'utf8', windowsHide: true, timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/[A-Z]:/g) ?? []; } catch { return []; }
}
export function freeNow(list) {
  return list.flatMap((drive) => { try { const d = fs.statfsSync(drive + '\\'); return [{ drive, free: d.bavail * d.bsize, total: d.blocks * d.bsize }]; } catch { return []; } });
}

/** Give it the free space every ten seconds; it answers with what is worth an alarm. Each thing is told once, until it is over. */
export class Gate {
  constructor() { this.seen = new Map(); }
  /**
   * now = [{ drive, free, total }]. Returns [{ why, drive, free, rate, left }]; rate = bytes a minute, left = minutes until it is full. why:
   * 'fast' = full within minutes; 'low' = next to nothing left; 'grows' = fast for minutes, but there is room: only a reason to look who it is.
   */
  look(t, now) {
    const out = [];
    for (const { drive, free, total } of now) {
      let s = this.seen.get(drive);
      // The first look, or the computer slept meanwhile: the time in between says nothing.
      if (!s || t - s.list.at(-1).t > 6 * EVERY || t < s.list.at(-1).t) { s = { list: [], told: s?.told ?? {} }; this.seen.set(drive, s); }
      s.list.push({ t, free }); while (t - s.list[0].t > LONG + EVERY) s.list.shift();
      const since = (ms) => { const a = s.list.findLast((x) => t - x.t >= ms); return a ? (a.free - free) / (t - a.t) : 0; };
      const rate = since(HALF), left = rate > 0 ? free / rate / MIN : Infinity, tell = (why) => { if (s.told[why] !== undefined) return; s.told[why] = t; out.push({ why, drive, free, total, rate: rate * MIN, left }); };
      // One big copy that is over already is a single step down; whoever keeps writing takes several.
      const steps = s.list.slice(-4), goes = steps.filter((x, i) => i && steps[i - 1].free - x.free >= (FAST / 2) * (x.t - steps[i - 1].t)).length >= 2;
      // Over: it stands still (or got more room) for a while. Then the next time is a new one.
      if (rate < FAST / 4) { for (const w of ['fast', 'grows']) if (t - (s.told[w] ?? t) > 2 * MIN) delete s.told[w]; }
      if (free > 2 * LOW) delete s.told.low;
      if (free < LOW && total > 4 * LOW) tell('low');
      else if (goes && rate >= FAST && left <= 5 && (free <= NEARLY || left <= 2.5)) tell('fast');
      else if (goes && since(LONG) >= FAST && rate >= FAST) tell('grows');
    }
    return out;
  }
}

/** The big files below some folders: path -> size. Not longer than `ms`. */
function bigOnes(dirs, least, ms) {
  const out = new Map(), open = dirs.filter((d) => fs.existsSync(d)), end = Date.now() + ms;
  while (open.length && Date.now() < end) {
    const d = open.pop(); let l = [];
    try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of l) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) open.unshift(p); else try { const s = fs.lstatSync(p).size; if (s >= least) out.set(p, s); } catch { /* gone */ }
    }
  }
  return out;
}
/** What every program has written since it started: [{ id, name, line, bytes }]. */
function written() {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    return JSON.parse(execFileSync(exe, ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine,WriteTransferCount | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64 * MB, windowsHide: true, timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }))
      .map((p) => ({ id: p.ProcessId, name: p.Name ?? '', line: p.CommandLine ?? '', bytes: Number(p.WriteTransferCount) || 0 }));
  } catch { return []; }
}
const toolOf = (p) => (/claude/i.test(p) ? 'Claude' : /codex/i.test(p) ? 'Codex' : null);

/**
 * Who is it? Looks twice, a few seconds apart: which file grew where AI tools and downloads write to, and which program wrote most.
 * Returns { file: { path, bytes, grew, ai } | null, who: { name, ai, rate } | null }. Only a guess; the words have to say so.
 */
export async function culprit(env, drive, { wait = 3000, least = 200 * MB, programs = true } = {}) {
  const dirs = [path.join(env.temp, 'claude'), path.join(env.temp, 'codex'), env.claude, env.codex, env.temp, env.oldTemp, path.join(env.home, 'Downloads')].filter(Boolean).map((d) => J.real(d)).filter((d, i, l) => d.slice(0, 2).toUpperCase() === drive.toUpperCase() && l.indexOf(d) === i).reverse();
  const before = programs ? written() : [], t = Date.now(), a = bigOnes(dirs, least, 8000);   // what they wrote is counted from here on
  await new Promise((ok) => setTimeout(ok, wait));
  const grew = [...a].flatMap(([p, s]) => { try { const n = fs.lstatSync(p).size; return n > s ? [{ path: p, bytes: n, grew: n - s, ai: toolOf(p) }] : []; } catch { return []; } }).sort((x, y) => y.grew - x.grew)[0] ?? null;
  const after = programs ? written() : [], was = new Map(before.map((p) => [p.id, p.bytes])), secs = (Date.now() - t) / 1000;
  const top = after.filter((p) => was.has(p.id) && p.id !== process.pid).map((p) => ({ name: p.name, ai: toolOf(p.line), rate: ((p.bytes - was.get(p.id)) / secs) * 60 })).sort((x, y) => y.rate - x.rate)[0] ?? null;
  return { file: grew, who: top && top.rate >= GB / 4 ? top : null };
}
