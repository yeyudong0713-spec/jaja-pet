// Removes the big blocks that a project can make again: build output and node_modules. For good and at once, not into the stomach (they are
// larger than it). So: only what the user picked and confirmed, never by itself, and every rule is checked again right before.
import path from 'node:path';
import fs from 'node:fs';
import * as J from './lib.mjs';
import { measure, unchanged } from './space.mjs';
import { gone } from './gone.mjs';
import { moved } from './move.mjs';
import { tr } from './lang.mjs';

export const QUIET_DAYS = 7;
const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'];

/** Why it stays, or null. `i` = { path, idle, work, git } as the look measured them. */
function why(env, kind, i, running) {
  if (!['build', 'deps'].includes(kind)) return tr`这一类只看不删`;
  const dir = path.dirname(i.path), n = J.norm(i.path);
  if (J.guarded(env, i.path) || [path.join(env.home, 'AppData'), env.claude, env.codex, env.jaja, ...moved(env).map((e) => e.to)].some((d) => J.isWithin(i.path, d)) || /\\(program files[^\\]*|programdata|windowsapps|steamapps)\\/.test(n)) return tr`不在项目里，可能是装好的软件在用`;
  if (kind === 'deps' && !LOCKS.some((f) => fs.existsSync(path.join(dir, f)))) return tr`旁边没有版本清单（lock 文件），重装出来可能不一样`;
  if (i.git) return tr`里面有 Git 仓库`;
  if (i.work) return tr`里面有像你自己的文件：${path.basename(i.work)}`;
  if (i.idle === null || i.idle < QUIET_DAYS) return tr`最近 ${QUIET_DAYS} 天内动过`;
  const busy = J.toolsBusy(running);
  if (kind === 'build' ? busy.cargo : busy.npm) return tr`${kind === 'build' ? 'Rust' : 'npm'} 正在运行`;
  // A program that runs out of this project: its command line names the folder.
  const near = J.norm(dir) + '\\';
  return running.some((l) => l.includes(near) || l.includes(n)) ? tr`有程序正在用这个项目` : null;
}
/** The map again, with `keep` (why it may not be picked, or null) for everything in it. */
export const judge = (env, map, running) => ({ ...map, kinds: map.kinds.map((k) => ({ ...k, items: k.items.map((i) => ({ ...i, keep: why(env, k.id, i, running) })) })) });

/** picks = [{ kind, path }], all of them named by `map`. Returns { done: [{ path, bytes }], skipped: [[path, why]], bytes }. */
export async function drop(env, picks, map, { running = J.runningNow(), at = () => {}, now = Date.now() } = {}) {
  const known = new Set(map.kinds.flatMap((k) => k.items.map((i) => `${k.id} ${J.norm(i.path)}`)));
  if (!picks.length || picks.some((p) => typeof p?.path !== 'string' || !known.has(`${p.kind} ${J.norm(p.path)}`))) throw new Error(tr`清单过期了，请重新看一遍。`);
  const lock = J.hold(env), done = [], skipped = [];
  try {
    for (const p of picks) {
      lock.touch();
      const i = measure(p.kind, p.path, now, env.born !== false), no = i ? why(env, p.kind, i, running) : tr`已经不在了，或者不是原来的样子了`;
      if (no) { skipped.push([p.path, no]); continue; }
      try {
        at('measured');
        const all = await gone(env, p.path, { at, touch: lock.touch, check: (d) => unchanged(d, i.mark, env.born !== false) });
        J.note(env, 'drop', 'space', p.kind, p.path, i.bytes, 'ok');
        done.push({ path: p.path, bytes: i.bytes, rest: !all });
      } catch (e) { skipped.push([p.path, e.message]); }
    }
  } finally { lock.release(); }
  return { done, skipped, bytes: J.sumBytes(done) };
}
