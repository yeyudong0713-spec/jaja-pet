// Tests only: does one thing in a process of its own and dies in the middle of it, as if the power went.
//   node setup\die.mjs <sandbox> move|back|finish|drop <id or path> <step to die at, or none>
import * as J from '../lib.mjs';
import * as M from '../move.mjs';
import * as D from '../drop.mjs';
import * as S from '../space.mjs';

const [root, what, id, step] = process.argv.slice(2), env = J.sandboxEnv(root), o = { running: [], at: (s) => { if (s === step) process.exit(9); } };
try {
  if (what === 'drop') console.log(JSON.stringify(await D.drop(env, [{ path: id, kind: 'build' }], S.space(env, [env.home], { least: 0, vars: {} }), o)));
  else console.log(JSON.stringify(await (what === 'move' ? M.move(env, id, 'Z:', o) : M[what](env, id, o))));
} catch (e) { console.log(e.message); }
