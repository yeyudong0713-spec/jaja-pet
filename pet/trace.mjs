// Who left it lying about: which AI tool or which kind of program, and how to say it. Worked out from the folder a thing lay in and, for what
// npx unpacked, from the hours a tool was at work. When that is not clear nobody is named. Everything stays on this computer, no AI is called.
import fs from 'node:fs';
import path from 'node:path';
import * as J from '../lib.mjs';
import { tr } from '../lang.mjs';

export const TOOL = { claude: 'Claude', codex: 'Codex' };
/** Rules whose folders belong to one tool. */
const OWNER = {
  'claude-scratch': 'claude', 'claude-temp': 'claude', 'claude-plans': 'claude', 'claude-sessions': 'claude', 'claude-rewind': 'claude',
  'codex-logs': 'codex', 'codex-bak': 'codex', 'codex-cache': 'codex', 'codex-tmp': 'codex', 'codex-temp': 'codex', 'codex-sessions': 'codex',
};
const KIND = { 'npm-cache': 'cache', 'pip-cache': 'cache', 'gyp-cache': 'cache', 'cargo-cache': 'cache', 'crash-dumps': 'crash', 'error-reports': 'crash' };
const LABEL = { ...TOOL, npx: 'npm 临时装的工具', cache: '下载缓存', crash: '崩溃记录', 'temp-old': '别的程序的临时文件', 'temp-own': '你选的文件', 'old-installers': '旧安装包', other: '其他' };
const KEEP = 40 * J.DAY, SLACK = 5000;

/** The hours each tool was at work: [tool, from, to], one per line in a small file. */
export class Turns {
  constructor(file, now = Date.now()) {
    this.file = file;
    let lines = [];
    try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { /* none yet */ }
    this.list = lines.flatMap((l) => { try { const [who, from, to] = JSON.parse(l); return who in TOOL && from <= to && to > now - KEEP ? [[who, from, to]] : []; } catch { return []; } });
    if (this.list.length < lines.length) this.write(this.list, fs.writeFileSync);
  }
  write(list, how) {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); how(this.file, list.map((s) => JSON.stringify(s) + '\n').join('')); } catch { /* then it names nobody */ }
  }
  add(spans) {
    if (!spans.length) return;
    this.list.push(...spans);
    this.write(spans, fs.appendFileSync);
  }
  /** The one tool that was at work at that moment; null when it was none, or more than one. */
  who(t) {
    const on = new Set(this.list.filter(([, from, to]) => t >= from - SLACK && t <= to + SLACK).map(([w]) => w));
    return on.size === 1 ? [...on][0] : null;
  }
}

/** When it was made. Moving it into the stomach does not change that. */
const madeOf = (p) => { try { return fs.statSync(p).birthtimeMs; } catch { return null; } };
/** What npx was asked for: package names only, never a path or an address. */
function packages(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')), all = j._npx?.packages ?? Object.keys(j.dependencies ?? {});
    return all.map((s) => String(s).replace(/(?!^)@.*$/, '')).filter((s) => s.length <= 40 && /^(@[\w.-]+\/)?[\w.-]+$/.test(s));
  } catch { return []; }
}
/** Where it lay: items of a scan call it path, entries of a meal original. */
const whereOf = (i) => i.original ?? i.path;
function ownerOf(i, turns) {
  if (OWNER[i.rule]) return OWNER[i.rule];
  if (i.rule === 'temp-files') { const p = J.norm(whereOf(i)); return p.lastIndexOf('claude\\') > p.lastIndexOf('codex\\') ? 'claude' : 'codex'; }
  if (i.rule === 'npx') { const made = i.made ?? madeOf(i.stored ?? i.path); return (made !== null && turns.who(made)) || 'npx'; }
  return KIND[i.rule] ?? i.rule;
}

/** Sorted by owner, the biggest first: [{ who, label, ai, bytes, count, names }]. Items of a scan, or entries of a meal (original = where it was, stored = where it is now). */
export function trail(items, turns) {
  const out = new Map();
  for (const i of items) {
    const who = ownerOf(i, turns);
    if (!out.has(who)) out.set(who, { who, label: tr(LABEL[who] ?? LABEL.other), ai: who in TOOL, bytes: 0, count: 0, names: [] });
    const g = out.get(who);
    g.bytes += i.bytes; g.count += 1;
    if (i.rule === 'npx') for (const n of packages(i.stored ?? i.path)) if (!g.names.includes(n)) g.names.push(n);
  }
  return [...out.values()].sort((a, b) => b.bytes - a.bytes);
}

/** "8.0 MB（临时装的 x、y 等）" or "8.0 MB（12 项）". */
export function size(g) {
  const names = g.names.length ? `${g.who === 'npx' ? '' : tr`临时装的 `}${g.names.slice(0, 2).join(tr`、`)}${g.names.length > 2 ? tr` 等` : ''}` : g.count > 1 ? tr`${g.count} 项` : '';
  return `${J.human(g.bytes)}${names ? tr`（${names}）` : ''}`;
}
/** One line per owner, three at most. */
export function lines(groups) {
  const more = groups.slice(3);
  return [...groups.slice(0, 3).map((g) => tr`${g.label}：${size(g)}`), ...(more.length ? [tr`其他：${J.human(J.sumBytes(more))}`] : [])].join('\n');
}
/** Which colours the pile on the floor has. */
export const colours = (groups) => ['claude', 'codex', 'other'].filter((c) => groups.some((g) => (g.ai ? g.who : 'other') === c));

/** What was left since `since` and is still too new to be eaten: { bytes, days until it may be }. `groups` come from a scan. */
export function fresh(groups, since) {
  const out = { bytes: 0, days: 0 };
  for (const g of groups) for (const i of g.items) if (i.held === J.recently(g.rule.days) && (madeOf(i.path) ?? 0) >= since) { out.bytes += i.bytes; out.days = Math.max(out.days, g.rule.days); }
  return out;
}
