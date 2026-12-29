// How round the pet is, worked out from the cleaning log, what is worth telling the user, and what it says.
// Only what really moved into the stomach counts; putting it back makes it slim again.
import path from 'node:path';
import * as J from '../lib.mjs';
import { tr, english } from '../lang.mjs';
import { LINES as ENGLISH } from '../words.en.mjs';

const HOUR = 3_600_000, MB = 1024 * 1024;
export const HALF_LIFE_HOURS = 48;
const MAX = 100;
const SAME_MEAL = 10_000;
// Weight points at which the body becomes one step wider (steps 1..9).
export const STEP_AT = [3, 8, 14, 21, 29, 38, 49, 62, 78];
export const stepOf = (w) => STEP_AT.filter((x) => w >= x).length;

/** Every meal shows: small ones a little, big ones a lot. Automatic crumbs alone must not make it fat. */
export function gain(bytes, items, source) {
  return Math.min(34, (source === 'auto' ? 0.5 : 4) + 4.2 * Math.log2(1 + bytes / MB / 6) + 0.8 * Math.log2(Math.max(1, items)));
}

/** Entries written close together with the same action and source are one meal. */
export function meals(entries) {
  const out = [];
  for (const e of entries) {
    const at = Date.parse(e.time), last = out.at(-1);
    if (e.result !== 'ok' || Number.isNaN(at)) continue;
    if (last && last.action === e.action && last.source === e.source && Math.abs(at - last.at) <= SAME_MEAL) {
      last.bytes += e.bytes; last.items += 1; last.at = at;
    } else out.push({ at, action: e.action, source: e.source, bytes: e.bytes, items: 1 });
  }
  return out;
}

const wear = (w, ms) => (ms > 0 ? w * 0.5 ** (ms / HOUR / HALF_LIFE_HOURS) : w);
const dayOf = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

export function status(entries, now = Date.now()) {
  let w = 0, at = null, eaten = 0, today = 0, digested = 0;
  for (const m of meals(entries)) {
    if (at !== null) w = wear(w, m.at - at);
    at = m.at;
    if (m.action === 'eat') {
      w = Math.min(MAX, w + gain(m.bytes, m.items, m.source)); eaten += m.bytes;
      if (dayOf(m.at) === dayOf(now)) today += m.bytes;
    } else if (m.action === 'restore') {
      w = Math.max(0, w - gain(m.bytes, m.items, m.source)); eaten = Math.max(0, eaten - m.bytes);
      if (dayOf(m.at) === dayOf(now)) today = Math.max(0, today - m.bytes);
    } else if (['digest', 'drop'].includes(m.action)) digested += m.bytes;   // gone for good, one way or the other
  }
  if (at !== null) w = wear(w, now - at);
  return { weight: w, step: stepOf(w), eaten, today, digested };
}

// ---------- advice ----------
const GB = 1024 ** 3;
/** What can be made again or fetched again without losing anything of the user's. */
const AGAIN = ['build', 'deps', 'python', 'packages'];
/**
 * One sentence worth interrupting for, or null. disk = { drive, free, total }, ticked = bytes the list would take, press = what squeezing would win
 * everywhere, grew = { kind: bytes }, map = the look at who takes up the space, move = { bytes, to } = caches that could go to a bigger drive.
 * Plain counting on this computer, no AI. What loses nothing comes first.
 */
export function advice({ disk, ticked, map, grew = {}, move = null, press = 0 }) {
  const kind = (id) => map?.kinds.find((k) => k.id === id), low = disk && (disk.free < 20 * GB || disk.free / disk.total < 0.1);
  if (low) {
    const here = AGAIN.map((id) => { const l = (kind(id)?.items ?? []).filter((i) => i.path.slice(0, 2).toUpperCase() === disk.drive.toUpperCase()); return { name: kind(id)?.name, bytes: J.sumBytes(l) }; }).sort((a, b) => b.bytes - a.bytes)[0];
    const flat = (map?.flat ?? []).filter((f) => f.path.slice(0, 2).toUpperCase() === disk.drive.toUpperCase()).reduce((n, f) => n + f.saves, 0);
    const parts = [flat >= 200 * MB && tr`不删东西，光压扁就能腾出约 ${J.human(flat)}`, move?.to && move.bytes >= 500 * MB && tr`有 ${J.human(move.bytes)} 缓存能搬到 ${move.to[0]} 盘，软件照常用`, ticked >= 200 * MB && tr`旧垃圾能清 ${J.human(ticked)}`, here.bytes >= GB && tr`「${here.name}」占了 ${J.human(here.bytes)}`].filter(Boolean).slice(0, 3);
    return tr`${disk.drive[0]} 盘只剩 ${J.human(disk.free)} 了。${parts.length ? tr`\n${parts.join(tr`，`)}。` : ''}`;
  }
  if (press >= 2 * GB) return tr`我看了一圈：一个文件都不删，把好久没动的压扁，就能腾出约 ${J.human(press)}。`;
  const most = Object.entries(grew).filter(([id, b]) => id !== 'tools' && b >= 5 * GB).sort((a, b) => b[1] - a[1])[0];
  if (most) return tr`「${kind(most[0]).name}」比上次多了 ${J.human(most[1])}，现在一共 ${J.human(kind(most[0]).bytes)}。`;
  return ticked >= GB ? tr`我看了一圈，有 ${J.human(ticked)} 旧垃圾可以清。` : null;
}

// ---------- feeding ----------
/** Folders that hold the user's life: never swallowed whole, whatever is dropped. */
function wholeFolder(env, p) {
  const named = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'OneDrive', 'AppData', 'AppData\\Roaming'].map((d) => path.join(env.home, d));
  if (named.some((d) => J.isWithin(d, p))) return true;
  return /^(desktop|documents|downloads|pictures|桌面|文档|下载|图片)$/i.test(path.basename(p)) && J.isWithin(p, path.join(env.home, 'OneDrive'));
}

/** What of the dropped paths may be eaten: { items, refused: [[name, why]], bytes, files, big }. */
export function checkFood(env, paths, appDir = null) {
  const items = [], refused = [];
  const unique = [...new Map(paths.map((p) => [J.norm(p), p])).values()].filter((p, _, all) => !all.some((q) => q !== p && J.isWithin(p, q)));
  for (const p of unique) {
    const name = path.basename(p) || p;
    if (wholeFolder(env, p)) { refused.push([name, tr`这是整个常用文件夹`]); continue; }
    if (appDir && (J.isWithin(p, appDir) || J.isWithin(appDir, p))) { refused.push([name, tr`这是我自己的家`]); continue; }
    const s = J.survey(env, p);
    if (s.blocked) refused.push([name, s.blocked[1]]);
    else if (s.newest === null) refused.push([name, tr`找不到了`]);
    else items.push({ rule: 'feed', path: p, bytes: s.bytes, files: s.files });
  }
  const bytes = J.sumBytes(items), files = items.reduce((n, i) => n + i.files, 0);
  return { items, refused, bytes, files, big: bytes > J.AUTO_MAX_BYTES || files > J.AUTO_MAX_FILES };
}

// ---------- words ----------
// Every kind of line is a shuffled deck: nothing is said twice before the whole deck has been said once.
const decks = new Map();
/** After a change of language the cards still in the decks are in the old one. */
export const newDecks = () => decks.clear();
export function draw(kind, list) {
  let deck = decks.get(kind);
  if (!deck?.left.length) {
    const left = [...list];
    for (let i = left.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [left[i], left[j]] = [left[j], left[i]]; }
    if (deck && left.length > 1 && left.at(-1) === deck.last) left.unshift(left.pop());
    decks.set(kind, deck = { left, last: null });
  }
  deck.last = deck.left.pop();
  return deck.last;
}
export const LINES = {
  pressed: ['压好啦！东西一样没少，就是变扁了。', '我跳上去踩了好几下，扁了。', '都还在原来的地方，打开照样用。'],
  moved: ['搬好啦！东西都在，一样没少。', '搬家完成，我一件一件数过了。'],
  ate: ['啊呜，好吃！', '嗯，这口有嚼劲。', '谢谢投喂，我最喜欢你了。', '再来一口也行的。', '脆脆的，是旧文件的味道。', '一口闷！', '这个我收下啦，肚子里给它留了位置。'],
  ateBig: ['嗝……这顿好丰盛！', '哇，大餐！肚子圆起来了。', '吃得好满足，抱抱我的肚子。', '慢点慢点，我嘴巴就这么大。', '这顿够我睡一整天了。'],
  clean: ['AI 忙完了，桌子我来擦。', '把 AI 掉的渣渣都捡干净了。', '你专心忙，打扫交给我。', '地上有点碎屑，我顺手吃掉啦。'],
  crumbs: ['% 掉的渣，我吃掉啦。', '% 干完活，桌子我来擦。', '% 掉渣，我扫地，分工明确。', '一看就是 % 留下的，啊呜。', '% 忙完就跑，剩下的归我。'],
  heap: ['这堆有点大，我不自己做主。', '哇，这堆好大，先问问你。', '这么一大堆，你点头我才吃。'],
  nothing: ['我找了一圈，现在很干净。', '没有垃圾可吃，那我陪你坐会儿。', '干干净净，一粒渣都没有。'],
  spit: ['吐出来了，都放回原来的地方啦。', '还给你，一点都没嚼。'],
  refuse: ['这个我不敢吃，怕吃坏你的东西。', '这个很重要吧？我不吃。'],
  stroke: ['好舒服……别停。', '呼噜呼噜。', '再往左边一点，对，就是那里。', '你的手好暖。', '这样我会睡着的。', '今天最喜欢的时刻就是现在。'],
  odd: ['刚才什么都没发生。', '不用在意，正常现象。', '我是一只很稳重的宠物。', '你看到了吗？没看到就好。', '别问，问就是开心。', '刚才那个不是我。', '我平时不这样的。', '这个动作我练了三年。', '好了，继续忙吧。'],
  wake: ['唔……我醒啦。', '嗯？我没睡，我在想事情。', '梦到一个好大的文件夹，还没吃到就醒了。', '早……现在是早上吗？'],
  drop: ['落地！', '呼，飞起来的感觉。', '这里风景不错。', '搬新家啦。'],
  day: ['见到你真好。', '今天也请多关照。', '我准备好啦。'],
  pet: ['嘿嘿，再摸摸。', '有你在真好。', '我在呢。', '嗯！', '摸摸就不累了。', '你忙你的，硬盘我看着。', '偷偷告诉你，你皱眉的时候我也会跟着皱。', '卡住也没关系，歇一下再回来。', '你今天已经很努力了。', '圆圆的才好抱。'],
  done: ['干完啦！', '搞定，来看看吧。', '收工！', '好了好了，可以验收啦。', '它说做完了，我替它举个手。'],
  call: ['在等你回话呢。', '有个问题要问你，去看一眼吧。', '卡在你这儿啦，回它一句就行。'],
};
export const line = (kind) => draw(kind, words()[kind]);
/** Written anew for each language, not translated: a joke seldom survives that. */
const words = () => (english() ? ENGLISH : LINES);

/** What it answers when petted: a kind word, or what it did for the user. name = its own, room = bytes it made free (squeezed and deleted). */
export function petLine(s, { name = '', room = 0 } = {}) {
  const list = [...words().pet];
  if (name) list.push(tr`${name}在！`);
  if (s.today > 0) list.push(tr`今天帮你收走了 ${J.human(s.today)}。`);
  if (room > 0) list.push(tr`到现在一共帮你腾出 ${J.human(room)}，厉害吧。`);
  if (s.step >= 8) list.push(tr`太撑啦，低头看不到脚了。`); else if (s.step >= 5) list.push(tr`我没有胖，是毛蓬松。`);
  return draw('pet', list);
}

export function span(ms) {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 60 ? tr`${min} 分钟` : tr`${Math.floor(min / 60)} 小时${min % 60 ? tr` ${min % 60} 分` : ''}`;
}

// ---------- the calendar: on a festival it wears the hat for it and says one sentence, that is all ----------
const two = (n) => String(n).padStart(2, '0');
export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' });
// Checked for 2026-2035: the built-in calendar misses two new moons that fall within minutes of midnight in Beijing.
const OFF = [['2027-02-06', '2027-03-08', 1], ['2030-02-02', '2030-03-04', -1]].map(([from, to, days]) => [Date.parse(from + 'T00:00:00'), Date.parse(to + 'T00:00:00'), days]);
function lunarOf(t) {
  for (const [from, to, days] of OFF) if (t >= from && t < to) { t += days * J.DAY; break; }
  const p = Object.fromEntries(lunar.formatToParts(t).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day}`;
}
/** The festival of a day: { hat, line } or null. hat = null: it keeps its own. */
export function festival(t) {
  const d = new Date(t), m = d.getMonth() + 1, day = d.getDate(), l = lunarOf(t), tomorrow = lunarOf(t + J.DAY);
  if (tomorrow === '1/1') return { hat: 'lion', line: tr`除夕快乐！今年辛苦啦，一起守岁吧。` };
  if (/^1\/[1-7]$/.test(l)) return { hat: 'lion', line: tr`新年好！祝你平平安安，想做的事都做成。` };
  if (l === '1/15') return { hat: 'lion', line: tr`元宵节快乐，记得吃碗汤圆。` };
  if (l === '5/5') return { hat: null, line: tr`端午安康，粽子你吃甜的还是咸的？` };
  if (l === '8/15') return { hat: null, line: tr`中秋快乐，今晚记得抬头看看月亮。` };
  if (m === 12 && day >= 20 && day <= 26) return { hat: 'santa', line: day === 24 ? tr`平安夜快乐，今天早点收工吧。` : day === 25 ? tr`圣诞快乐！帽子好看吗？` : null };
  if (m === 12 && day === 31) return { hat: 'party', line: tr`今年最后一天啦，谢谢你带着我。` };
  if (m === 1 && day === 1) return { hat: 'party', line: tr`新年快乐！新的一年也请多多关照。` };
  if (m === 2 && day === 14) return { hat: 'bow', line: tr`情人节快乐，我最喜欢你了。` };
  if (m === 10 && day === 31) return { hat: 'wizard', line: tr`不给糖就捣蛋！给个文件也行。` };
  return null;
}