#!/usr/bin/env node
// JaJa command line. `node jaja.mjs` opens a small menu; see HELP for commands.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import * as J from './lib.mjs';
import * as S from './space.mjs';
import * as M from './move.mjs';
import * as D from './drop.mjs';
import * as Q from './squeeze.mjs';
import * as P from './plan.mjs';
import { tr, setLang, english } from './lang.mjs';

const env = process.env.JAJA_SANDBOX ? J.sandboxEnv(process.env.JAJA_SANDBOX) : J.systemEnv();
setLang(J.chooseLang(env));

const HELP = english() ? `JaJa: clears away what AI tools leave behind. What it takes is kept for 7 days and can be put back any time.

  need <GB> [drive]      say how much room you need, e.g. need 20 C: a plan that loses nothing first and touches as few folders as possible (asks first)
  page                   only the page, without the pet: when you close it, nothing stays in the background
  install                put the pet and two Start menu entries on this computer (no administrator rights; remove it under Settings, Apps)
  scan [--detail]        see how much could go (touches nothing)
  auto [--dry-run]       only the temporary files and caches that AI tools make while they run
  deep [--pick 1,3]      a full list first, then you choose; session history and your own files are never ticked
  squeeze                see what could be squeezed: nothing is deleted, old files just take up less room (looks, about a minute)
  squeeze <folder> [--yes]        squeeze this folder; squeeze --all does everything on the list
  squeeze <folder> --back         back to the size it had; squeeze --all --back does everything that was squeezed
  space                  see what takes up the space (only looks, about a minute)
  drop <folder> [--yes]  really delete one build output or node_modules folder (not kept, asks first)
  move                   which caches could go to another drive, and which already did
  move <name> [drive]    move it: copy, compare every byte, then switch; the old copy stays for now
  move <name> --done     all is well: delete the old copy
  move <name> --back     move it back (add --lost when that drive is gone)
  stomach                what is still kept
  restore <batch|last> [number]   put it back where it was
  digest [--yes]         really delete what has been kept for 7 days (asks first)
  digest --fed [--yes]   the same for files you fed to the pet yourself (lists the names first)
  log [count]            the latest entries

The language follows the pet's menu, or Windows. For one time only: set JAJA_LANG to en or zh.`
: `JaJa 小垃圾桶（Node 版）：清理 AI 工具留下的垃圾，清掉的东西先放 7 天，随时能恢复。

  need <GB> [盘符]       说要多少地方，例如 need 20 C：先用不丢东西的办法，再尽量少动文件夹（会先问）
  page                   只开页面，不养宠物；关掉页面，后台什么都不留
  install                把小宠物和两个「开始」菜单入口装到这台电脑（不要管理员权限；在 设置 → 应用 里卸载）
  scan [--detail]        看看能清多少（不动任何文件）
  auto [--dry-run]       自动清理：只清 AI 运行时产生的临时文件和缓存
  deep [--pick 1,3]      彻底清理：先列清单，选好再清；会话记录和你自己的文件默认不选
  squeeze                看看哪些能压扁：什么都不删，旧文件占得更小（只看，约一分钟）
  squeeze <文件夹> [--yes]        压扁这个文件夹；squeeze --all 是把清单上的全压了
  squeeze <文件夹> --back         变回原来的大小；squeeze --all --back 是全部变回去
  space                  看看谁在占地方（只看不删，约一分钟）
  drop <文件夹> [--yes]  真正删除一个编译产物或 node_modules 文件夹（不进肚子，会先问）
  move                   看看哪些缓存能搬到别的硬盘，哪些已经搬了
  move <名字> [盘符]     搬过去：复制、逐个比对、再切换；旧的先留着
  move <名字> --done     用着没问题了，删掉旧的那份
  move <名字> --back     搬回来（硬盘已经没了就加 --lost）
  stomach                看清掉的东西还留着哪些
  restore <批次|last> [编号]   恢复到原来的位置
  digest [--yes]         真正删除 7 天前清掉的垃圾（会先问）
  digest --fed [--yes]   真正删除 7 天前你拖给桌宠的文件（先列名字再问）
  log [条数]             看最近的记录

语言跟着桌宠菜单里的设置，没设过就跟着 Windows。只想换一次：把环境变量 JAJA_LANG 设成 zh 或 en。`;
const MENU = english() ? '\n===== JaJa =====\n 1 See how much could go (touches nothing)\n 2 Clean by itself\n 3 Thorough clean (a list first, then you choose)\n 4 What is still kept\n 5 Put the last batch back\n 6 Really delete what has been kept for 7 days\n 7 Really delete files I fed it, kept for 7 days\n 8 Squeeze old files (deletes nothing, a list first)\n 0 Leave' : '\n===== JaJa 小垃圾桶 =====\n 1 看看能清多少（不动文件）\n 2 自动清理\n 3 彻底清理（先列清单再选）\n 4 看清掉的东西还留着哪些\n 5 恢复最近一批\n 6 真正删除放满 7 天的垃圾\n 7 真正删除放满 7 天的、我拖进来的文件\n 8 压扁旧文件（什么都不删，先列清单）\n 0 退出';

const TIER = { auto: tr`自动`, deep: tr`彻底`, ask: tr`你的文件`, session: tr`会话` };
const interactive = process.stdin.isTTY && process.stdout.isTTY;
const say = (...a) => console.log(...a);
const hasLive = (b) => b.m.items.some((i) => !i.restored);

async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

function printGroups(groups, ticks = null) {
  groups.forEach((g, i) => {
    const ok = J.edible(g);
    const held = g.items.length - ok.length, left = ok.filter((i) => i.note);
    const mark = ticks ? `[${ticks.includes(i + 1) ? 'x' : ' '}] ${String(i + 1).padStart(2)}. ` : '';
    say(tr`${mark}【${TIER[g.rule.tier]}】${g.rule.label}：${J.human(J.sumBytes(ok))}（${ok.length} 项${held ? tr`，${held} 项暂不清` : ''}）`);
    for (const i of left.slice(0, 5)) say(tr`        ${i.path}：${i.note}`);
  });
}

function printReport(r) {
  say(tr`清掉 ${r.eaten.length} 项，共 ${J.human(J.sumBytes(r.eaten))}。先留 7 天，想恢复用 restore last。`);
  if (r.skipped.length) say(tr`没清 ${r.skipped.length} 项：`);
  for (const [p, why] of r.skipped.slice(0, 10)) say(tr`  - ${p}（${why}）`);
}

function remindOld() {
  const old = J.expired(env).filter((b) => !J.isFed(b) && hasLive(b));
  if (old.length) say(tr`\n有 ${old.length} 批已经放满 7 天（${J.human(old.reduce((n, b) => n + J.batchBytes(b.m), 0))}），要真正删除的话用 digest。`);
}

function scan(detail) {
  const groups = J.deepGroups(env, J.runningNow());
  const sum = (t) => J.human(J.sumBytes(groups.filter((g) => g.rule.tier === t).flatMap(J.edible)));
  say(tr`自动清理能清 ${sum('auto')}，彻底清理还能多清 ${sum('deep')}；会话记录 ${sum('session')}、你自己的文件 ${sum('ask')}（这两样默认不动）。\n`);
  printGroups(groups);
  if (detail) {
    for (const g of groups) {
      const held = g.items.filter((i) => i.held).sort((a, b) => b.bytes - a.bytes);
      if (held.length) say(tr`\n${g.rule.label} 暂不清的（最大的 5 项）：`);
      for (const i of held.slice(0, 5)) say(`  - ${J.human(i.bytes)}  ${i.path}  ${i.held}`);
    }
  }
  say(tr`\n已清掉、还留着的有 ${J.human(J.usedBytes(env))}（上限 5 GB）。`);
  remindOld();
}

function auto(opts) {
  const r = J.auto(env, J.runningNow(), opts);
  if (r.kind === 'nothing') say(tr`现在没有可以自动清的垃圾。`);
  else if (r.kind === 'dry') {
    say(tr`演练（不动文件），自动清理会清这些：`);
    printGroups(r.groups);
  } else if (r.kind === 'ate') printReport(r.report);
  if (r.big.length) say(tr`有 ${r.big.length} 个大的（${J.human(J.sumBytes(r.big))}、${r.big.reduce((n, i) => n + i.files, 0)} 个文件）超过自动清理的上限（2 GB 或 5000 个文件），先不动。确认要清：auto --big-ok`);
  remindOld();
  return r.kind;
}

function parsePicks(text, max) {
  const picks = text.split(/[,，\s]+/).filter(Boolean).map(Number);
  return picks.length && picks.every((n) => Number.isInteger(n) && n >= 1 && n <= max) ? [...new Set(picks)] : null;
}

async function deep(pick, dryRun) {
  const groups = J.deepGroups(env, J.runningNow());
  const ticks = J.defaultPicks(groups);
  say(tr`彻底清理清单（打勾的是默认要清的；会话记录默认不清）：\n`);
  printGroups(groups, ticks);
  let chosen;
  if (pick !== null) chosen = parsePicks(pick, groups.length);
  else if (dryRun || !interactive) return say(tr`\n只列清单，没有清。`);
  else {
    const line = await ask(tr`\n输入 y = 清打勾的；输入编号（如 1,3）= 只清这些；直接回车 = 不清：`);
    if (!line) return say(tr`好，不清了。`);
    chosen = line.toLowerCase() === 'y' ? ticks : parsePicks(line, groups.length);
  }
  if (!chosen) return say(tr`\n编号不对，这次不清。`);
  // A group ticked beforehand gives only what was ticked in it; a number typed by the user means all of it.
  const items = chosen.flatMap((n) => (chosen === ticks ? J.ticked : J.edible)(groups[n - 1]));
  if (dryRun) return say(tr`\n演练：会清第 ${chosen.join(tr`、`)} 项，共 ${J.human(J.sumBytes(items))}。`);
  say();
  printReport(J.eat(env, items, 'deep'));
}

function stomach() {
  const all = J.batches(env).filter(hasLive);
  if (!all.length) return say(tr`没有留着的东西。`);
  for (const { m } of all) {
    const left = Math.max(0, Math.ceil(J.KEEP_DAYS - (Date.now() - Date.parse(m.created)) / J.DAY));
    say(tr`${m.batch}：${m.items.filter((i) => !i.restored).length} 项，${J.human(J.batchBytes(m))}，${left ? tr`还留 ${left} 天` : tr`已满 7 天`}${m.source === 'feed' ? tr`，你拖进来的文件` : ''}`);
  }
  say(tr`\n合计 ${J.human(J.usedBytes(env))}（上限 5 GB）。恢复：restore <批次> 或 restore last`);
}

function restore(batch = 'last', n) {
  if (batch === 'last') batch = J.batches(env).findLast((b) => b.m.items.some((i) => !i.restored))?.m.batch;
  if (!batch) return say(tr`没有可以恢复的东西。`);
  const only = n === undefined ? null : Number(n);
  if (only !== null && !Number.isInteger(only)) return say(tr`编号不对，没有恢复。`);
  const { done, problems } = J.restore(env, batch, only);
  say(tr`恢复了 ${done.length} 项。`);
  for (const p of done.slice(0, 20)) say(`  - ${p}`);
  for (const p of problems) say(tr`  没恢复：${p}`);
}

async function digest(fed, yes) {
  const old = J.expired(env).filter((b) => J.isFed(b) === fed && hasLive(b));
  if (!old.length) return say(fed ? tr`没有放满 7 天的、你拖进来的文件。` : tr`还没有放满 7 天的垃圾。`);
  say(fed ? tr`这些是你自己拖给桌宠的文件，删除后不能再恢复：` : tr`这些已经放满 7 天，删除后不能再恢复：`);
  for (const { m } of old) {
    const live = m.items.filter((i) => !i.restored);
    say(tr`  ${m.batch}：${live.length} 项，${J.human(J.batchBytes(m))}`);
    if (fed) for (const i of live) say(`      ${J.human(i.bytes).padStart(9)}  ${i.original}`);
  }
  if (!yes) {
    if (!interactive) return say(tr`\n没有删除。确认要删就再加 --yes`);
    if ((await ask(tr`\n输入 y 真正删除，直接回车 = 不删：`)).toLowerCase() !== 'y') return say(tr`好，没删。`);
  }
  // Exactly the batches listed above, also when another one has become old enough meanwhile.
  const done = J.digest(env, { only: old.map((b) => b.m.batch) });
  say(tr`删除了 ${done.length} 批，共 ${J.human(J.sumBytes(done))}。`);
}

async function space() {
  say(tr`正在看谁在占地方，约一分钟（只看不动）……\n`);
  const r = await S.look(env, S.roots(env));
  for (const k of r.kinds) {
    say(tr`${k.name}：${J.human(k.bytes)}\n  ${k.back}`);
    for (const i of k.items.slice(0, 8)) say(`  - ${J.human(i.bytes).padStart(9)}  ${i.idle === null ? '' : tr`${i.idle} 天没变过  `}${i.path}${i.same ? tr`（其中 ${J.human(i.same.bytes)} 和 ${i.same.path} 里的重复）` : ''}`);
    say();
  }
  if (!r.done) say(tr`时间到了，还没看完。`);
}

/** "I need 20 GB more on C": the plan, a yes, and what really came out of it. */
async function need(words) {
  const d = words.find((x) => /^[a-z]:?$/i.test(x)), w = P.wish(words.filter((x) => x !== d).join(' ')), drive = d ? d[0].toUpperCase() + ':' : w?.drive ?? path.parse(env.home).root.slice(0, 2).toUpperCase();
  if (!w) return say(tr`要多少？写个数，比如 20。`);
  say(tr`正在看 ${drive[0]} 盘怎么能多出 ${J.human(w.bytes)}，约一分钟（只看不动）……\n`);
  const near = (p) => P.letterOf(env, p) === drive, map = D.judge(env, await S.look(env, S.roots(env), { caches: M.stores(env), near }), J.runningNow()), places = await M.overview(env), p = P.plan(env, drive, w.bytes, { map, places });
  const steps = p.picks.map((x) => { const t = p.things.find((y) => y.id === x.id); return { id: t.id, how: x.how, path: t.path, label: t.label ?? tr`满 7 天的垃圾`, kind: t.kind, ...t.ways[x.how] }; });
  const HOW = { squeeze: tr`压扁`, finish: tr`删掉旧的那份`, move: tr`搬走`, digest: tr`真正删除`, drop: tr`删掉` };
  for (const s of steps) say(`  ${J.human(s.frees).padStart(9)}  ${HOW[s.how]}  ${s.label}${s.path ? `  ${s.path}` : ''}`);
  const gone = steps.filter((s) => ['digest', 'drop'].includes(s.how)).length;
  if (p.short) say(tr`\n能动的全用上也只有约 ${J.human(p.all)}，凑不够 ${J.human(p.want)}。`);
  if (!steps.length) return;
  say(tr`\n一共约 ${J.human(p.sum)}。` + (gone ? tr`其中 ${gone} 处是删掉，不能恢复。` : steps.some((s) => s.how === 'finish') ? tr`只删搬走以后留下的旧文件。` : tr`一个文件都不删。`));
  if (!flag('--yes') && (!interactive || (await ask(tr`输入 y 就这么办，直接回车 = 不动：`)).toLowerCase() !== 'y')) return say(interactive ? tr`好，没动。` : tr`没有动。确认要做就再加 --yes`);
  const r = await P.carry(env, { drive, want: p.want, steps, map }, { tell: line });
  say(tr`\n${drive[0]} 盘剩余：${J.human(r.before)} → ${J.human(r.after)}，用了 ${r.seconds} 秒。我腾出的是 ${J.human(r.won)}。`);
  if (r.waits) say(tr`还有 ${J.human(r.waits)} 是搬走的，确认工具都正常以后用 move <名字> --done 删掉旧的，才真正腾出来。`);
  for (const [l, why] of r.skipped) say(tr`  - ${l}（${why}）`);
}
/** The page without the pet. It ends when the page is closed; nothing stays behind. */
async function page() {
  say(tr`页面马上打开。用完关掉它，我就跟着结束，后台什么都不留。`);
  await import('./pet/serve.mjs');   // sees the word "page" itself, and ends this program when the page is closed
}
/** From the source or from npx: makes the package in a temporary folder and runs its installer, so there is only one way to install. */
async function install() {
  const maker = new URL('./setup/build.mjs', import.meta.url);
  if (!fs.existsSync(maker)) return say(tr`这一份就是装好的。`);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jaja-'));
  try {
    (await import(maker)).build(d, { zipped: false });
    process.exitCode = spawnSync(process.execPath, [path.join(d, 'files', 'setup.mjs'), 'install'], { stdio: 'inherit' }).status ?? 1;
  } finally { fs.rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); }
}

const line = (p) => { if (process.stdout.isTTY) process.stdout.write(`\r  ${{ look: tr`先看看`, copy: tr`复制`, compare: tr`比对`, flush: tr`写稳`, press: tr`压扁`, loosen: tr`变回原样` }[p.step] ?? ''} ${p.of ? `${J.human(p.done)} / ${J.human(p.of)}` : ''}`.padEnd(60)); };
async function move(id, letter) {
  for (const s of await M.recover(env)) say(s);
  if (!id) {
    const o = await M.overview(env);
    for (const d of o.drives) say(tr`${d.letter} 还剩 ${J.human(d.free)}${d.why ? tr`（不能搬过去：${d.why}）` : ''}`);
    say(o.best ? '' : tr`\n里面只有一个硬盘能用，搬家帮不上忙。`);
    for (const i of o.items) say(`${i.id.padEnd(12)} ${J.human(i.bytes).padStart(9)}  ${i.name}  ${i.state === 'moved' ? tr`已搬到 ${i.to}${i.oldBytes ? tr`，旧的还占 ${J.human(i.oldBytes)}` : ''}` : i.held ?? i.path}`);
    return;
  }
  const o = { tell: line };
  if (flag('--done')) { const r = await M.finish(env, id, o); return say(tr`\n旧的删掉了，腾出 ${J.human(r.bytes)}。`); }
  if (flag('--back')) { const r = await M.back(env, id, { ...o, lost: flag('--lost') }); return say(tr`\n搬回来了：${r.from}${r.say ? `\n${r.say}` : ''}`); }
  const all = await M.overview(env), i = all.items.find((x) => x.id === id && x.state === 'here'), to = letter ? `${letter[0].toUpperCase()}:` : all.best;
  if (!i || i.held || !to) return say(i?.held ?? (i ? tr`没有别的硬盘可以搬。` : tr`没有找到要搬的东西，或者已经搬过了。`));
  say(tr`${i.name}：${J.human(i.bytes)}，从 ${i.path} 搬到 ${to[0]} 盘。\n${i.how.map((h) => `  - ${h}`).join('\n')}\n旧的先留着，用 move ${id} --done 删掉。`);
  if (!flag('--yes') && (!interactive || (await ask(tr`输入 y 开始搬，直接回车 = 不搬：`)).toLowerCase() !== 'y')) return say(interactive ? tr`好，没搬。` : tr`没有搬。确认要搬就再加 --yes`);
  const r = await M.move(env, id, to, o);
  say(tr`\n搬好了：${r.to}${r.again ? `\n${r.again}` : ''}`);
}

async function squeeze(folder, everything = flag('--all')) {
  if (flag('--back')) {
    if (!folder && !everything) return say(tr`要写上文件夹，例如：squeeze D:\\项目\\target --back`);
    const r = await Q.loosen(env, folder ? J.long(path.resolve(folder)) : null, { tell: line });
    return say(tr`\n变回原来的样子了，又占了 ${J.human(r.bytes)}。`);
  }
  let picks;
  if (folder) {
    const p = J.long(path.resolve(folder)), no = Q.whyNot(env, p), g = no ? null : Q.weigh(p, { born: env.born !== false }).guess();
    if (!g?.saves) return say(no ? tr`不能压：${no}` : tr`没有能再压小的了。`);
    picks = [{ path: p, kind: 'own', label: path.basename(p) }];
    say(tr`${p}：${J.human(g.bytes)} 的旧文件，大约能腾出 ${J.human(g.saves)}。`);
  } else {
    say(tr`正在看哪些能压扁，约一分钟（只看不动）……\n`);
    const l = (await S.look(env, S.roots(env), { caches: M.stores(env) })).flat.filter((f) => f.saves);
    for (const f of l) say(tr`  ${J.human(f.saves).padStart(9)}  ${f.label}  ${f.path}`);
    if (!l.length) return say(tr`没有值得压的。`);
    say(tr`\n一共大约能腾出 ${J.human(l.reduce((n, f) => n + f.saves, 0))}，什么都不删。`);
    if (!everything) return say(tr`压一个：squeeze <文件夹>；全压：squeeze --all`);
    picks = l;
  }
  if (!flag('--yes') && (!interactive || (await ask(tr`输入 y 开始压，直接回车 = 不压：`)).toLowerCase() !== 'y')) return say(interactive ? tr`好，没压。` : tr`没有压。确认要压就再加 --yes`);
  const r = await Q.squeeze(env, picks, { tell: line });
  say(r.files ? tr`\n腾出 ${J.human(r.saved)}，${r.files} 个文件变小了，一个都没少。` : tr`\n没有能再压小的了。`);
  for (const [p, why] of r.skipped.slice(0, 10)) say(tr`  - ${p}（${why}）`);
}

async function drop(folder) {
  if (!folder) return say(tr`要写上文件夹，例如：drop D:\\项目\\target`);
  const p = J.long(path.resolve(folder)), running = J.runningNow().filter((l) => !/jaja\.mjs"? +drop/.test(l)), map = D.judge(env, S.space(env, [path.dirname(p)], { least: 0 }), running), k = map.kinds.find((x) => x.items.some((i) => J.norm(i.path) === J.norm(p))), i = k?.items.find((x) => J.norm(x.path) === J.norm(p));
  if (!i) return say(tr`这不是它认得的编译产物或 node_modules。`);
  if (i.keep) return say(tr`先不能删：${i.keep}`);
  say(tr`${k.name}：${i.path}，${J.human(i.bytes)}，${i.idle} 天没变过。${i.programs.length ? tr`\n里面编译好的程序也会一起删：${i.programs.join(tr`、`)}` : ''}\n不进肚子，删掉不能恢复。`);
  if (!flag('--yes') && (!interactive || (await ask(tr`输入 y 真正删除，直接回车 = 不删：`)).toLowerCase() !== 'y')) return say(interactive ? tr`好，没删。` : tr`没有删除。确认要删就再加 --yes`);
  const r = await D.drop(env, [{ kind: k.id, path: i.path }], map, { running });
  say(r.done.length ? tr`删掉了，腾出 ${J.human(r.bytes)}。` : tr`没删：${r.skipped[0][1]}`);
}

function log(count = 20) {
  const rows = J.readLog(env).slice(-count);
  if (!rows.length) return say(tr`还没有记录。`);
  for (const e of rows) say(`${e.time.slice(0, 19)}  ${e.action.padEnd(7)} ${e.rule.padEnd(14)} ${J.human(e.bytes).padStart(9)}  ${e.result}  ${e.path}`);
}

async function menu() {
  for (;;) {
    say(MENU);
    const pick = await ask(tr`选一个：`);
    try {
      if (pick === '1') scan(false);
      else if (pick === '2') {
        if (auto({}) === 'big' && (await ask(tr`输入 y 确认清掉，直接回车 = 不清：`)).toLowerCase() === 'y') auto({ bigOk: true });
      } else if (pick === '3') await deep(null, false);
      else if (pick === '4') stomach();
      else if (pick === '5') restore();
      else if (pick === '6') await digest(false, false);
      else if (pick === '7') await digest(true, false);
      else if (pick === '8') await squeeze(undefined, true);
      else if (pick === '0' || pick === '') return;
    } catch (e) {
      say(tr`出错了：${e.message}`);
    }
  }
}

const [cmd, ...rest] = process.argv.slice(2);
const flag = (f) => rest.includes(f);
const pickAt = rest.indexOf('--pick');
try {
  if (cmd === undefined) await (interactive ? menu() : say(HELP));
  else if (cmd === 'scan') scan(flag('--detail'));
  else if (cmd === 'auto') auto({ dryRun: flag('--dry-run'), bigOk: flag('--big-ok') });
  else if (cmd === 'deep') await deep(pickAt < 0 ? null : rest[pickAt + 1] ?? '', flag('--dry-run'));
  else if (cmd === 'need') await need(rest.filter((a) => !a.startsWith('--')));
  else if (cmd === 'page') await page();
  else if (cmd === 'install') await install();
  else if (cmd === 'space') await space();
  else if (cmd === 'squeeze') await squeeze(rest.find((a) => !a.startsWith('--')));
  else if (cmd === 'move') await move(...rest.filter((a) => !a.startsWith('--')));
  else if (cmd === 'drop') await drop(rest.find((a) => !a.startsWith('--')));
  else if (cmd === 'stomach') stomach();
  else if (cmd === 'restore') restore(...rest);
  else if (cmd === 'digest') await digest(flag('--fed'), flag('--yes'));
  else if (cmd === 'log') log(Number(rest[0]) || 20);
  else {
    say(HELP);
    if (!['help', '-h', '--help'].includes(cmd)) process.exitCode = 2;
  }
} catch (e) {
  console.error(tr`出错了：${e.message}`);
  process.exitCode = 1;
}
