// Deleting a whole folder for good, all or nothing: first it gets another name in one step (Windows refuses that while anybody uses something
// in it, and then nothing has happened), then it is emptied. If the power goes meanwhile, the rest goes at the next start.
import fs from 'node:fs';
import path from 'node:path';
import { tr } from './lang.mjs';

const book = (env) => path.join(env.jaja, 'gone.json');
const NAME = /\.jaja-gone(-\d+)?$/;   // nothing without this ending is ever deleted from the list
const there = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
/** Which folder it is, whatever its name: another one that gets the same name later is not it. */
export const idOf = (p) => { try { const s = fs.lstatSync(p, { bigint: true }); return `${s.dev}:${s.ino}`; } catch { return null; } };
/** [{ path, id, back }]: back = the name it had, as long as it is not certain that it may go. */
function read(env) { try { const l = JSON.parse(fs.readFileSync(book(env), 'utf8')); return Array.isArray(l) ? l.filter((e) => typeof e?.path === 'string' && typeof e.id === 'string' && path.isAbsolute(e.path) && NAME.test(e.path)) : []; } catch { return []; } }
function write(env, list) {
  if (!list.length) return fs.rmSync(book(env), { force: true });
  fs.mkdirSync(env.jaja, { recursive: true });
  fs.writeFileSync(book(env) + '.new', JSON.stringify(list, null, 2));
  fs.renameSync(book(env) + '.new', book(env));
}
const forget = (env, name) => write(env, read(env).filter((x) => x.path !== name));
/** Links in it are cut, never followed. */
async function empty(p, touch) {
  const alive = setInterval(touch, 5000);
  try { await fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); } finally { clearInterval(alive); }
}

/**
 * True when all of it is gone; false when a rest is left for the next start. Throws when it is in use: then it is all still there.
 * check(name) looks once more after nobody can reach it under its old name; if it says no, everything is put back (error code CHANGED).
 */
export async function gone(env, p, { at = () => {}, touch = () => {}, check = null } = {}) {
  let name = p;
  if (!NAME.test(p)) {
    for (let i = 1; there(name = `${p}.jaja-gone${i === 1 ? '' : `-${i}`}`); i++);
    const e = { path: name, id: idOf(p), back: check ? p : null };
    write(env, [...read(env), e]);
    try { fs.renameSync(p, name); } catch (x) {
      forget(env, name);
      throw ['EBUSY', 'EPERM', 'EACCES'].includes(x.code) ? new Error(tr`正在被占用`) : x;
    }
    at('hidden');
    if (check) {
      let ok = false;
      try { ok = check(name); } catch { /* cannot be read: it stays */ }
      if (!ok) { fs.renameSync(name, p); forget(env, name); throw Object.assign(new Error(tr`刚才又有了变化，所以没有删`), { code: 'CHANGED' }); }
      write(env, read(env).map((x) => (x.path === name ? { ...x, back: null } : x)));
    }
  } else write(env, [...read(env).filter((x) => x.path !== name), { path: name, id: idOf(name), back: null }]);
  at('going');
  try { await empty(name, touch); } catch { return false; }
  forget(env, name);
  return true;
}

/** What an earlier run could not finish. */
export async function sweep(env) {
  const left = [];
  for (const e of read(env)) {
    if (idOf(e.path) !== e.id) continue;   // gone already; or another folder has that name now
    try { if (!e.back) await empty(e.path, () => {}); else if (there(e.back)) left.push(e); else fs.renameSync(e.path, e.back); } catch { left.push(e); }
  }
  write(env, left);
}
