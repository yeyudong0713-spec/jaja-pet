// The page of the pet: making room (four ways, the one that loses nothing first), the stomach, and pets from a photo.
// Everything about a photo happens here in the page; only the finished cut-out is saved, on this computer.
import { resize, ownMask, lift, closer } from './cut.mjs';
import { findJoints } from './find.mjs';
import { prepare, drawRig, smoothMove, HATS } from './rig.mjs';
import { tr, setLang, english } from './lang.mjs';

setLang(document.documentElement.lang);   // before any of the words below are made

const $ = (id) => document.getElementById(id), all = (q, at = document) => [...at.querySelectorAll(q)];
const hash = new URLSearchParams(location.hash.slice(1)), KEY = hash.get('k') ?? '';
/** An element: el('li', { class: 'x', onclick: f }, child, 'text'). Text is always text, never markup. */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('on')) e[k] = v; else if (k.startsWith('aria-')) e.setAttribute(k, String(v)); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
  e.append(...kids.flat().filter((k) => k != null));
  return e;
}
/** Two digits more, so that a small gain can be seen on a big drive. */
const fine = (b) => `${(b / 2 ** 30).toFixed(2)} GB`;
const human = (b) => { let u = 0; while (b >= 1024 && u < 4) { b /= 1024; u++; } return `${u ? b.toFixed(b < 10 ? 1 : 0) : b} ${['B', 'KB', 'MB', 'GB', 'TB'][u]}`; };
const when = (t) => new Date(t).toLocaleString(english() ? undefined : 'zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

let misses = 0;
async function api(name, body = {}) {
  let r;
  try { r = await fetch('/api/' + name, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jaja': KEY }, body: JSON.stringify(body) }); } catch { misses += 1; $('lost').hidden = misses < 2 && name === 'ping'; throw new Error(tr`连不上小宠物`); }
  misses = 0; $('lost').hidden = true;
  const o = await r.json();
  if (o.error) throw new Error(o.error);
  return o.ok;
}
setInterval(() => api('ping').catch(() => {}), 45_000);

function sure(text, yes = tr`删除`, safe = false) {
  $('asktext').textContent = text; $('askyes').textContent = yes; $('askyes').className = safe ? 'go' : 'bad'; $('ask').returnValue = 'no'; $('ask').showModal();
  return new Promise((ok) => { $('ask').onclose = () => ok($('ask').returnValue === 'yes'); });
}

// ---------- tabs ----------
let state = null;
function tab(name) {
  for (const b of all('nav button')) b.setAttribute('aria-selected', b.dataset.tab === name);
  for (const m of all('main')) m.hidden = m.id !== name;
  refresh().then(() => { if (name === 'clean') openClean(); });
}
for (const b of all('nav button')) b.onclick = () => tab(b.dataset.tab);
addEventListener('focus', () => refresh());
async function refresh() {
  try { state = await api('state'); } catch { return; }
  // The language was changed in the pet's menu: the page comes again in the new one, but not over a picture somebody is working on.
  if ((state.lang === 'en') !== english() && !W.img) return location.reload();
  $('petname').textContent = state.pet.name;
  $('petline').textContent = tr`先不删，先压扁`;
  document.body.classList.toggle('alone', state.page);   // the page without a pet
  showMine(); showDrives(); showFlat(); showBelly(); showLog();
}
addEventListener('pagehide', () => { fetch('/api/bye', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', 'x-jaja': KEY }, body: '{}' }).catch(() => {}); });

// ---------- making a pet ----------
const W = { img: null, mask: null, cut: null, rig: null, model: null, strokes: [], moved: {}, off: new Set(), mode: 'move', id: null, ownAlpha: false, photo: 0, way: 0, full: null, faceAt: null };
const look = { move: 'idle', auto: true, step: 0, hat: 'none', size: 3 };
const cutter = new Worker('cutter.mjs', { type: 'module' });
let asked = 0;
cutter.onmessage = ({ data }) => { if (data.n !== asked) return; if (data.box) return comeCloser(data.box); $('busy').hidden = true; if (data.error) return tip(tr(data.error)); W.mask = data.mask; $('way').hidden = data.ways < 2; measureUp(); };

const tip = (t) => { $('tip').textContent = t; };
const TIPS = { face: tr`点一下它的脸正中间，眼睛、耳朵和嘴会围着那里重新找。`, move: tr`圆点是它的关节，位置不对就拖一下，右边会马上跟着变。`, keep: tr`在漏掉的部位上涂几笔，松手后会重新抠图。`, drop: tr`在多出来的背景上涂几笔，松手后会重新抠图。` };

async function take(file) {
  if (!file) return;
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { alertDrop(tr`这张图片打不开，换一张 JPG 或 PNG 试试。`); return; }
  const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * s)), Math.max(1, Math.round(bmp.height * s))), x = c.getContext('2d');
  x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  const d = x.getImageData(0, 0, c.width, c.height), img = resize({ w: d.width, h: d.height, px: d.data }, 640);
  if (Math.min(img.w, img.h) < 40) { alertDrop(tr`这张图片太小了，换一张大一点的。`); return; }
  Object.assign(W, { img: { w: img.w, h: img.h, px: img.px }, mask: null, cut: null, rig: null, model: null, strokes: [], moved: {}, off: new Set(), id: null, ownAlpha: ownMask(img), photo: W.photo + 1, way: 0, faceAt: null, full: d.width > img.w * 1.2 ? { w: d.width, h: d.height, px: d.data } : null }); $('way').hidden = true;
  $('name').value = ''; $('saved').textContent = ''; $('fatstep').value = look.step = 0;
  $('drop').hidden = true; $('work').hidden = false; mode('move'); paintBase(); recut();
}
/** The figure is small in the photo: go on with only that part of it, taken from the big picture. */
function comeCloser(box) {
  const near = W.full && !W.strokes.length && closer(W.full, W.img, box);
  W.full = null;
  if (near) { W.img = near; W.photo += 1; paintBase(); }
  recut();
}
function alertDrop(t) { all('strong', $('drop'))[0].textContent = t; }

function recut() {
  $('undo').disabled = !W.strokes.length;
  if (W.ownAlpha && !W.strokes.length) { W.mask = Float32Array.from({ length: W.img.w * W.img.h }, (_, i) => W.img.px[i * 4 + 3] / 255); return measureUp(); }
  $('busy').hidden = false;
  const pick = (k) => W.strokes.filter((s) => s.kind === k).flatMap((s) => s.points);
  cutter.postMessage({ n: ++asked, id: W.photo, img: W.img, own: W.ownAlpha, way: W.way, zoom: !!W.full && !W.strokes.length, strokes: { keep: pick('keep'), drop: pick('drop') } });
}
/** From the mask to a puppet: cut out, find the joints (what the user dragged stays), show it. */
function measureUp() {
  W.cut = lift(W.img, W.mask); W.rig = W.model = null;
  if (!W.cut) { paint(); return tip(tr`没有找到主角。选「涂回来」，在它身上涂几笔。`); }
  const to = (p) => [(p[0] - W.cut.x) / W.cut.s, (p[1] - W.cut.y) / W.cut.s];
  try {
    const old = W.rig0 ?? {}, f = findJoints(W.cut, Object.fromEntries(Object.entries({ ...W.moved, ...(W.faceAt && { face: W.faceAt }) }).map(([n, p]) => [n, to(p)])));
    W.rig = { v: 1, style: old.style ?? 'photo', fat: old.fat ?? true, name: $('name').value, ...f, kind: W.kind ?? f.kind, w: W.cut.w, h: W.cut.h };
    for (const n of W.off) delete W.rig.joints[n];
    const unsure = f.sure < 0.7 && !W.faceAt && !W.moved.head;
    $('face').classList.toggle('hot', unsure);
    tip(W.mode !== 'move' ? TIPS[W.mode] : Math.max(W.cut.w, W.cut.h) * W.cut.s < 110 ? tr`主角在照片里太小，做出来会糊。换一张离它近一点的照片会好很多。` : unsure ? tr`我不太确定它的脸在哪。眼睛的位置不对的话，点「头认错了？」，再点一下它的脸。` : TIPS.move);
  } catch (e) { paint(); return tip(e.message); }
  rebuild();
}
function rebuild() {
  try { W.model = prepare(W.rig, W.cut); } catch (e) { return tip(e.message); }
  $('side').hidden = false; controls(); paint();
}

// The picture with what is background darkened, and the joints on top.
const photo = $('photo'), pen = photo.getContext('2d');
let base = null, hold = null, view = 1;
function paintBase() {
  const { w, h, px } = W.img;
  view = Math.min(2.2, Math.max(480, $('work').clientWidth - 4) / w, 560 / h) * 1;
  photo.width = Math.round(w * view); photo.height = Math.round(h * view);
  base = new OffscreenCanvas(w, h); base.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  paint();
}
const NAMES = { crown: tr`头顶`, head: tr`头`, neck: tr`脖子`, body: tr`身体`, foot: tr`脚底`, mouth: tr`嘴`, eyeL: tr`左眼`, eyeR: tr`右眼`, earL: tr`左耳尖`, earLRoot: tr`左耳根`, earR: tr`右耳尖`, earRRoot: tr`右耳根`, tail: tr`尾巴尖`, tailRoot: tr`尾巴根`, pawL: tr`左脚`, pawR: tr`右脚` };
const BONES = [['crown', 'head'], ['head', 'neck'], ['neck', 'body'], ['body', 'foot'], ['earL', 'earLRoot'], ['earR', 'earRRoot'], ['tail', 'tailRoot'], ['tailRoot', 'body'], ['earLRoot', 'head'], ['earRRoot', 'head'], ['pawL', 'body'], ['pawR', 'body']];
const HUE = (n) => (n.startsWith('eye') ? '#ff6f61' : n.startsWith('ear') ? '#e58cff' : n.startsWith('tail') ? '#7be08b' : n.startsWith('paw') || n === 'foot' ? '#6cb8ff' : '#ffd75e');
const spot = (n) => { const p = W.rig.joints[n]; return p && [(p[0] * W.cut.s + W.cut.x) * view, (p[1] * W.cut.s + W.cut.y) * view]; };
let shade = null, shadeOf = null;
function paint() {
  if (!base) return;
  pen.imageSmoothingQuality = 'high'; pen.clearRect(0, 0, photo.width, photo.height); pen.drawImage(base, 0, 0, photo.width, photo.height);
  if (W.mask) {
    if (shadeOf !== W.mask) {
      const { w, h } = W.img, d = new ImageData(w, h);
      for (let i = 0; i < w * h; i++) { d.data[i * 4] = 43; d.data[i * 4 + 1] = 28; d.data[i * 4 + 2] = 40; d.data[i * 4 + 3] = (1 - W.mask[i]) * 205; }
      shade = new OffscreenCanvas(w, h); shade.getContext('2d').putImageData(d, 0, 0); shadeOf = W.mask;
    }
    pen.drawImage(shade, 0, 0, photo.width, photo.height);
  }
  if (W.stroke) { pen.fillStyle = W.mode === 'keep' ? 'rgb(143 224 189 / .55)' : 'rgb(255 143 138 / .55)'; for (const [x, y, r] of W.stroke.points) { pen.beginPath(); pen.arc(x * view, y * view, r * view, 0, 7); pen.fill(); } }
  if (!W.rig || W.mode !== 'move') return;
  pen.lineWidth = 2; pen.strokeStyle = 'rgb(255 255 255 / .75)';
  for (const [a, b] of BONES) { const p = spot(a), q = spot(b); if (p && q) { pen.beginPath(); pen.moveTo(...p); pen.lineTo(...q); pen.stroke(); } }
  for (const n of Object.keys(W.rig.joints)) { const p = spot(n); pen.beginPath(); pen.arc(...p, n === hold || n === near ? 8 : 6, 0, 7); pen.fillStyle = HUE(n); pen.fill(); pen.lineWidth = 2; pen.strokeStyle = '#2b1c28'; pen.stroke(); }
  const n = hold ?? near;
  if (n && W.rig.joints[n]) { const p = spot(n); pen.font = '600 13px "Microsoft YaHei UI"'; const wide = pen.measureText(NAMES[n]).width + 12, x = Math.min(p[0] + 12, photo.width - wide - 4), y = Math.max(p[1] - 12, 14); pen.fillStyle = '#2b1c28'; pen.fillRect(x, y - 13, wide, 22); pen.fillStyle = '#fffdf7'; pen.fillText(NAMES[n], x + 6, y + 3); }
}
let near = null;
const where = (e) => { const r = photo.getBoundingClientRect(), k = photo.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; };
const closest = ([x, y]) => { if (!W.rig) return null; const l = Object.keys(W.rig.joints).map((n) => { const p = spot(n); return [Math.hypot(p[0] - x, p[1] - y), n]; }).sort((a, b) => a[0] - b[0])[0]; return l && l[0] < 18 ? l[1] : null; };
const dab = ([x, y]) => W.stroke.points.push([x / view, y / view, $('brush').value / view]);
photo.onpointerdown = (e) => {
  photo.setPointerCapture(e.pointerId); const p = where(e);
  if (W.mode === 'face') { if (!W.cut) return; W.faceAt = [p[0] / view, p[1] / view]; W.moved = {}; W.kind = null; W.mode = 'move'; measureUp(); return mode('move'); }
  if (W.mode === 'move') hold = closest(p); else { W.stroke = { kind: W.mode, points: [] }; dab(p); }
  paint();
};
photo.onpointermove = (e) => {
  const p = where(e);
  if (hold) {
    W.moved[hold] = [p[0] / view, p[1] / view];
    W.rig.joints[hold] = [(p[0] / view - W.cut.x) / W.cut.s, (p[1] / view - W.cut.y) / W.cut.s];
    if (!W.soon) W.soon = setTimeout(() => { W.soon = null; if (W.rig) rebuild(); }, 60);
    paint();
  } else if (W.stroke) { // A fast hand leaves no gaps.
    const q = W.stroke.points.at(-1), a = [q[0] * view, q[1] * view], far = Math.hypot(a[0] - p[0], a[1] - p[1]), n = Math.floor(far / Math.max(4, $('brush').value / 2)); for (let i = 1; i <= n; i++) dab([a[0] + ((p[0] - a[0]) * i) / n, a[1] + ((p[1] - a[1]) * i) / n]); if (n) paint(); } else if (W.mode === 'move') { const n = closest(p); if (n !== near) { near = n; photo.style.cursor = n ? 'grab' : 'default'; paint(); } }
};
photo.onpointerup = photo.onpointercancel = () => {
  if (hold) { hold = null; if (W.rig) rebuild(); }
  if (W.stroke) { W.strokes.push(W.stroke); W.stroke = null; paint(); recut(); }
};
function mode(m) {
  W.mode = m; near = null;
  for (const b of all('[data-mode]')) b.setAttribute('aria-checked', b.dataset.mode === m);
  $('face').setAttribute('aria-pressed', m === 'face');
  photo.style.cursor = m === 'move' ? 'default' : 'crosshair'; tip(TIPS[m]); paint();
}
for (const b of all('[data-mode]')) b.onclick = () => mode(b.dataset.mode);
$('face').onclick = () => mode(W.mode === 'face' ? 'move' : 'face');
$('undo').onclick = () => { W.strokes.pop(); recut(); };
$('again').onclick = () => { W.strokes = []; W.moved = {}; W.off.clear(); W.kind = null; W.way = 0; W.faceAt = null; recut(); };
$('way').onclick = () => { W.way += 1; W.moved = {}; recut(); };
$('other').onclick = () => { closeWork(); $('file').click(); };
function closeWork() { Object.assign(W, { img: null, rig: null, model: null, rig0: null, kind: null }); base = null; $('work').hidden = $('side').hidden = true; $('drop').hidden = false; alertDrop(tr`把照片拖到这里`); }

// Which parts move, by their joints; a part that is missing gets a sensible place to start from.
const PARTS = { 眼睛: ['eyeL', 'eyeR'], 嘴: ['mouth'], 耳朵: ['earL', 'earLRoot', 'earR', 'earRRoot'], 尾巴: ['tail', 'tailRoot'], 脚: ['pawL', 'pawR'] };
function guess(n) {
  const { joints: J, headR: r, h } = W.rig, side = Math.sign(J.body[0] - J.head[0]) || 1, [x, y] = J.head;
  return { eyeL: [x - r * 0.4, y], eyeR: [x + r * 0.4, y], mouth: [x, y + r * 0.45], earL: [x - r * 0.75, y - r * 1.2], earLRoot: [x - r * 0.55, y - r * 0.6], earR: [x + r * 0.75, y - r * 1.2], earRRoot: [x + r * 0.55, y - r * 0.6],
    tail: [J.body[0] + side * r * 1.8, J.body[1] - r * 0.3], tailRoot: [J.body[0] + side * r, J.body[1] + r * 0.2], pawL: [J.foot[0] - r * 0.5, h * 0.96], pawR: [J.foot[0] + r * 0.5, h * 0.96] }[n];
}
function controls() {
  const J = W.rig.joints;
  $('parts').replaceChildren(...Object.entries(PARTS).map(([label, names]) => {
    const on = names.some((n) => J[n]);
    return el('button', { 'aria-pressed': on, onclick: () => { for (const n of names) { if (on) { delete J[n]; W.off.add(n); delete W.moved[n]; } else { J[n] = guess(n); W.off.delete(n); W.moved[n] = [J[n][0] * W.cut.s + W.cut.x, J[n][1] * W.cut.s + W.cut.y]; } } if (!on && label === '眼睛') W.rig.eye ||= W.rig.headR * 0.12; rebuild(); } }, tr`${tr(label)}会动`);
  }));
  for (const b of all('[data-style]')) { b.setAttribute('aria-checked', b.dataset.style === W.rig.style); b.onclick = () => { W.rig.style = b.dataset.style; W.rig0 = W.rig; rebuild(); }; }
  for (const b of all('[data-kind]')) { b.setAttribute('aria-checked', b.dataset.kind === W.rig.kind); b.onclick = () => { W.kind = W.rig.kind = b.dataset.kind; rebuild(); }; }
  $('fat').checked = W.rig.fat; $('fatstep').disabled = !W.rig.fat;
}
$('fat').onchange = () => { W.rig.fat = $('fat').checked; W.rig0 = W.rig; if (!W.rig.fat) $('fatstep').value = look.step = 0; rebuild(); };
$('fatstep').oninput = () => { look.step = +$('fatstep').value; };
$('hat').append(el('option', { value: 'none' }, tr`不戴`), ...Object.entries(HATS).map(([k, h]) => el('option', { value: k }, tr(h.name))));
$('hat').onchange = () => { look.hat = $('hat').value; };
const TRY = [['idle', tr`发呆`], ['pat', tr`摸摸头`], ['jump', tr`蹦高高`], ['dance', tr`跳舞`], ['eat', tr`吃东西`], ['work', tr`陪你干活`], ['wave', tr`打招呼`], ['walk', tr`走路`], ['shy', tr`害羞`], ['sleep', tr`睡觉`],
  ['spin', tr`转圈圈`], ['tube', tr`充气人`], ['melt', tr`摊成饼`], ['glitch', tr`卡住了`], ['clones', tr`分身`], ['stare', tr`凑近看你`], ['upside', tr`倒立`], ['mosaic', tr`打码`]];
$('moves').append(...TRY.map(([n, label]) => el('button', { 'aria-pressed': 'false', 'data-move': n, onclick: () => play(n, false) }, label)));
let film = null, at = 0, frameAt = 0, rounds = 0;
function play(n, auto) { look.move = n; look.auto = auto; film = smoothMove(n); at = 0; rounds = 0; frameAt = 0; for (const b of all('[data-move]')) b.setAttribute('aria-pressed', b.dataset.move === n); }
play('idle', true);
/** Draw one frame with exactly the code that later draws the pet on the desktop. */
function put(canvas, per, zoom) {
  const d = drawRig(W.model, { hat: look.hat }, look.step, film.frames[at][0], per), dpr = devicePixelRatio;
  if (canvas.width !== d.w || canvas.height !== d.h) { canvas.width = d.w; canvas.height = d.h; }
  canvas.style.width = `${(d.w * zoom) / dpr}px`; canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d.px.buffer, d.px.byteOffset, d.w * d.h * 4), d.w, d.h), 0, 0);
}
function loop(t) {
  requestAnimationFrame(loop);
  if (!W.model || $('make').hidden || t < frameAt) return;
  const pixel = W.rig.style === 'pixel', dpr = devicePixelRatio, big = Math.max(3, Math.round(3.2 * dpr)), real = state?.pet.size ?? 3;
  put($('big'), pixel ? 1 : big, pixel ? big : 1); put($('real'), pixel ? 1 : real, pixel ? real : 1);
  frameAt = t + film.frames[at][1] - 6;
  if (++at < film.frames.length) return;
  at = 0; rounds += 1;
  // Until the user picks a move, it shows them all by itself.
  if (look.auto && rounds >= (film.loop && look.move !== 'idle' ? 2 : 1)) { const i = TRY.findIndex(([n]) => n === look.move); play(TRY[(i + 1) % TRY.length][0], true); }
}
requestAnimationFrame(loop);

$('save').onclick = async () => {
  if (!W.model) return;
  $('save').disabled = true; $('saved').textContent = tr`正在保存……`;
  try {
    const c = new OffscreenCanvas(W.cut.w, W.cut.h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(W.cut.px), W.cut.w, W.cut.h), 0, 0);
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const { kind, style, fat, eye, headR, joints } = W.rig;
    W.id = (await api('savepet', { id: W.id, rig: { name: $('name').value, kind, style, fat, eye, headR, joints }, picture: btoa(text) })).id;
    $('saved').textContent = tr`好了，去桌面右下角看看它吧。它的动作还在画，几秒后就全齐了。`;
    refresh();
  } catch (e) { $('saved').textContent = tr`没存上：${e.message}`; }
  $('save').disabled = false;
};

// Pets made before.
const pictures = new Map();
async function pictureOf(m) { const key = m.id + m.made; if (!pictures.has(key)) pictures.set(key, api('loadpet', { id: m.id })); return pictures.get(key); }
let mineShown = '';
function showMine() {
  const key = JSON.stringify([state.mine, state.pet.animal]);
  $('minetitle').hidden = !state.mine.length;
  if (key === mineShown) return;
  mineShown = key; pictures.clear();
  $('mine').replaceChildren(...state.mine.map((m) => {
    const on = state.pet.animal === 'my-' + m.id, img = el('img', { alt: m.name });
    pictureOf(m).then((p) => { img.src = 'data:image/png;base64,' + p.picture; }).catch(() => {});
    return el('li', { class: on ? 'on' : null }, img, el('span', {}, m.name), el('div', {},
      el('button', { disabled: on, onclick: async () => { await api('set', { key: 'animal', value: 'my-' + m.id }); refresh(); } }, on ? tr`正在桌面` : tr`用它`),
      el('button', { onclick: () => edit(m) }, tr`修改`),
      el('button', { 'aria-label': tr`删除${m.name}`, onclick: async () => { if (await sure(tr`删掉「${m.name}」这个形象？\n只删抠出来的小图，你原来的照片不受影响。`)) { await api('removepet', { id: m.id }); refresh(); } } }, tr`删`)));
  }));
}
async function edit(m) {
  const p = await pictureOf(m), bytes = Uint8Array.from(atob(p.picture), (c) => c.charCodeAt(0));
  await take(new Blob([bytes], { type: 'image/png' }));
  if (!W.cut) return;
  // The saved joints are in pixels of the saved cut-out, which is the picture now shown.
  W.id = m.id; W.kind = p.rig.kind; W.moved = {}; W.rig0 = p.rig; $('name').value = p.rig.name;
  const all = new Set(Object.values(PARTS).flat()); W.off = new Set([...all].filter((n) => !p.rig.joints[n]));
  for (const [n, q] of Object.entries(p.rig.joints)) W.moved[n] = q;
  measureUp(); W.rig.eye = p.rig.eye / W.cut.s; W.rig.headR = p.rig.headR / W.cut.s; rebuild(); scrollTo({ top: 0, behavior: 'smooth' });
}

$('drop').onclick = () => $('file').click();
$('drop').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } };
$('file').onchange = () => { take($('file').files[0]); $('file').value = ''; };
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('over'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('over'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('over'); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/')); if (f) { tab('make'); W.rig0 = W.kind = null; take(f); } });
addEventListener('paste', (e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { tab('make'); W.rig0 = W.kind = null; take(f); } });

// ---------- "I need so much more room" ----------
let plan = null, chosen = new Map(), edited = false;   // chosen: id -> way
const WAY = { squeeze: tr`压扁`, finish: tr`删掉旧的那份`, move: tr`搬走`, digest: tr`真正删除`, drop: tr`删掉` }, FINAL = ['digest', 'drop'];
const COST = {
  squeeze: (t) => (t.kind === 'build' ? tr`一样不少，照样打开。下次编译可能慢一点。` : t.kind === 'apps' ? tr`一样不少，照样打开。软件更新后会自己变回去。` : tr`一样不少，照样打开。`) + tr`想变回来，要空出 ${human(t.ways.squeeze.frees)}`,
  finish: () => tr`搬家时留下的旧文件。先确认用它的工具都正常`, move: (t) => tr`软件照常用，放到 ${t.ways.move.to[0]} 盘，占那边 ${human(t.ways.move.bytes)}，那个盘要一直在。等你确认没问题，这边才真正腾出来`,
  digest: () => tr`在肚子里放满 7 天了。删了不能恢复`, drop: (t) => (t.kind === 'build' ? tr`删了不能恢复，下次要重新编译` : tr`删了不能恢复，下次要重新安装（要联网）`) + (t.programs ? tr`。里面编译好的程序也会一起删` : ''),
};
const freesOf = (t) => (chosen.has(t.id) ? t.ways[chosen.get(t.id)].frees : 0), nameOf = (t) => t.label ?? tr`满 7 天的垃圾`;
const fill = (box, ...kids) => box.replaceChildren(...kids.filter(Boolean));
function showWish() {
  const was = $('plandrive').value || (hash.get('drive') ? hash.get('drive')[0].toUpperCase() + ':' : state.home);
  $('plandrive').replaceChildren(...state.drives.map((d) => el('option', { value: d.drive }, tr`${d.drive[0]} 盘`))); $('plandrive').value = state.drives.some((d) => d.drive === was) ? was : state.drives[0]?.drive;
}
$('planform').onsubmit = async (e) => {
  e.preventDefault();
  const gb = Number.parseFloat($('planwant').value.replace(',', '.'));
  if (!(gb > 0)) { $('planline').textContent = tr`要多少？写个数，比如 20。`; return; }
  $('planbtn').disabled = true; $('planline').textContent = map?.flat ? tr`正在想……` : tr`要先看一遍硬盘，要一两分钟，只看不动……`;
  try {
    if (!map?.flat) { await looking(); if (!map?.flat) throw new Error($('lookline').textContent); }
    plan = await api('plan', { drive: $('plandrive').value, want: gb * 2 ** 30 }); chosen = new Map(plan.picks.map((p) => [p.id, p.how])); edited = false; moreOpen = false;
    $('planline').textContent = ''; showPlan(); $('wish').scrollIntoView({ block: 'nearest' });
  } catch (x) { $('planline').textContent = x.message; }
  $('planbtn').disabled = false;
};
let moreOpen = false;
function showPlan() {
  if (!plan) return;
  const used = plan.things.filter((t) => chosen.has(t.id)), rest = plan.things.filter((t) => !chosen.has(t.id)), sum = used.reduce((n, t) => n + freesOf(t), 0), enough = sum >= plan.want, final = used.filter((t) => FINAL.includes(chosen.get(t.id))), late = used.filter((t) => chosen.get(t.id) === 'move').reduce((n, t) => n + freesOf(t), 0);
  const change = (f) => { f(); edited = true; showPlan(); };
  const row = (t) => {
    const on = chosen.has(t.id), how = chosen.get(t.id) ?? Object.keys(t.ways)[0], box = el('input', { type: 'checkbox', 'aria-label': nameOf(t), onchange: () => change(() => { if (box.checked) chosen.set(t.id, how); else chosen.delete(t.id); }) });
    box.checked = on;
    const ways = Object.entries(t.ways).sort(([a], [b]) => FINAL.includes(a) - FINAL.includes(b));
    return el('li', { class: on ? null : 'off' }, box, el('div', { class: 'what' }, nameOf(t), t.path ? small(t.path) : null, t.tired ? small(tr`上次压完又涨回 ${human(t.tired)}，不划算，所以没替你选`, 'note') : null),
      el('div', { class: 'how' }, el('div', { class: 'seg', role: 'radiogroup', 'aria-label': tr`怎么腾` }, ways.map(([w, v]) => el('button', { type: 'button', role: 'radio', 'aria-checked': on && w === how, class: FINAL.includes(w) ? 'final' : null, onclick: () => change(() => chosen.set(t.id, w)) }, `${WAY[w]} ${human(v.frees)}`))), small(COST[how](t), FINAL.includes(how) ? 'gone' : null)));
  };
  const old = used.some((t) => chosen.get(t.id) === 'finish'), safe = final.length ? tr`其中 ${final.length} 处是删掉，不能恢复。` : old ? tr`只删搬走以后留下的旧文件。` : tr`一个文件都不删。`;
  const head = !used.length ? tr`还没有选。` : [enough ? tr`动 ${used.length} 处就够了。` : tr`还不够。`, safe].join(english() ? ' ' : '');
  const cell = (label, value, kind = null) => el('div', { class: kind }, el('dt', {}, label), el('dd', {}, value));
  const short = plan.short > 0 ? tr`能动的全用上也只有约 ${human(plan.all)}，凑不够 ${human(plan.want)}。` + (plan.all - sum > 2 ** 24 ? tr`删东西也补不齐，所以要删的没替你选。` : '') : '';
  const go = el('button', { class: 'go', type: 'button', disabled: !used.length || busy, onclick: carry }, tr`就这么办`);
  $('plan').hidden = false;
  fill($('plan'), el('p', { class: 'verdict' }, head), el('dl', { class: 'sums' }, cell(tr`你要`, human(plan.want)), cell(tr`这样能腾出约`, human(sum)), cell(tr`还差`, enough ? tr`不差` : human(plan.want - sum), enough ? 'fine' : 'lacks')), short ? el('p', { class: 'short' }, short) : null, el('div', { class: 'meter', 'aria-hidden': 'true' }, el('i', { class: enough ? null : 'pick', style: `width:${Math.min(100, (sum / plan.want) * 100)}%` })),
    used.length ? el('ul', { class: 'steps' }, used.map(row)) : null,
    rest.length ? el('button', { class: 'more', type: 'button', 'aria-expanded': moreOpen, onclick: () => { moreOpen = !moreOpen; showPlan(); } }, moreOpen ? tr`收起` : tr`另外 ${rest.length} 处也能动，看看`) : null, rest.length && moreOpen ? el('ul', { class: 'steps' }, rest.map(row)) : null,
    plan.short > 0 && plan.yours.length ? el('div', { class: 'yours' }, el('p', {}, tr`剩下的大块得你自己拿主意：`), el('ul', {}, plan.yours.map((y) => el('li', {}, el('span', {}, y.label, small(y.path)), el('b', {}, human(y.bytes)), el('button', { type: 'button', onclick: () => api('reveal', { path: y.path }).catch((x) => { $('planline').textContent = x.message; }) }, tr`打开位置`))))) : null,
    el('div', { class: 'bar' }, go, el('span', { class: 'quiet' }, [late ? tr`其中 ${human(late)} 要等你确认搬家没问题才腾出来。` : '', tr`数字是抽样估的，做完告诉你真正多出多少。`].filter(Boolean).join(english() ? ' ' : ''))));
}
async function carry() {
  const used = plan.things.filter((t) => chosen.has(t.id)), final = used.filter((t) => FINAL.includes(chosen.get(t.id)));
  if (final.length && !await sure(tr`其中 ${final.length} 处会真正删除，不能恢复：\n${final.map((t) => `· ${tr`${nameOf(t)}（${human(freesOf(t))}）`}`).join('\n')}\n\n其他的都不会丢东西。`, tr`就这么办`)) return;
  await act('carry', { picks: used.map((t) => ({ id: t.id, how: chosen.get(t.id) })), enough: !edited }, 'planline');
}
/** What came out of it: the drive's own numbers, and every step beside what was expected. */
function showDone(r) {
  plan = null;
  const more = r.after - r.before, squeezed = r.done.filter((d) => d.how === 'squeeze'), gone = r.done.filter((d) => FINAL.includes(d.how) || d.how === 'finish'), guess = r.done.filter((d) => d.how !== 'move').reduce((n, d) => n + d.guess, 0);
  const facts = [squeezed.length ? tr`压扁 ${squeezed.length} 处，${r.files} 个文件逐个比对过，内容都没变。` : '', gone.length ? tr`删掉 ${gone.length} 处。` : squeezed.length ? tr`什么都没删。` : '', r.stopped ? tr`你让我停下，剩下的没有动。` : r.left.length ? tr`已经够了，剩下 ${r.left.length} 处没有动。` : ''].filter(Boolean).join(english() ? ' ' : '');
  const card = receipt(r, squeezed.length, gone.filter((d) => d.how !== 'finish').length), line = $('planline');
  $('plan').hidden = false;
  // Only our own part is praised, even when somebody else freed something meanwhile.
  fill($('plan'), el('p', { class: 'verdict' }, more >= r.asked ? tr`够了！${r.drive[0]} 盘多出 ${human(r.won >= r.asked ? Math.min(more, r.won) : more)}。` : r.waits && !r.won ? tr`搬好了，确认没问题再删掉旧的那份。` : tr`腾出了 ${human(r.won)}，离 ${human(r.asked)} 还差 ${human(Math.max(0, r.asked - Math.max(more, 0)))}。`),
    el('p', {}, tr`${r.drive[0]} 盘剩余：${fine(r.before)} → ${fine(r.after)}，用了 ${r.seconds} 秒。预计 ${human(guess)}，实际 ${human(r.won)}。`), facts ? el('p', {}, facts) : null,
    Math.abs(more - r.won) > Math.max(2 ** 28, r.won / 10) ? el('p', { class: 'quiet' }, tr`这段时间别的程序也在写或删文件，所以两个数字对不上。`) : null, r.waits ? el('p', { class: 'short' }, tr`还有 ${human(r.waits)} 是搬走的：先用几天，没问题再到下面「搬到大盘」里删掉旧的那份。`) : null,
    r.skipped.length ? el('ul', { class: 'steps' }, r.skipped.map(([p, why]) => el('li', { class: 'off' }, el('div', { class: 'what' }, p, small(tr`没动：${why}`))))) : null,
    r.won ? el('div', { class: 'receipt' }, card.canvas, el('div', { class: 'bar' }, el('button', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(card.text); line.textContent = tr`复制好了，里面没有文件名和路径。`; } catch { line.textContent = card.text; } } }, tr`复制战报`), el('button', { type: 'button', onclick: () => card.canvas.toBlob((b) => { const a = el('a', { href: URL.createObjectURL(b), download: 'JaJa.png' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }) }, tr`存成图片`))) : null,
    el('div', { class: 'bar' }, more < r.asked && !r.stopped ? el('button', { type: 'button', onclick: () => $('planform').requestSubmit() }, tr`再想个办法`) : null, el('button', { type: 'button', onclick: () => { $('plan').hidden = true; line.textContent = ''; } }, tr`好`)));
}
const SORT = { build: tr`编译产物`, deps: tr`依赖包`, python: tr`Python 环境`, caches: tr`下载缓存`, copies: tr`项目副本`, apps: tr`软件的程序文件`, talks: tr`会话记录` };
/** Where it came from, the biggest three sorts: "build output 10.7 GB". */
function sorts(r) {
  const by = new Map(); for (const d of r.done) if (d.got > 0) { const k = SORT[d.kind] ?? tr`其他`; by.set(k, (by.get(k) ?? 0) + d.got); }
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${human(v)}`).join(' · ');
}
/** A small picture to show around: numbers only, no names, no paths. Made here, sent nowhere. */
function receipt(r, squeezed, gone) {
  const c = el('canvas', { width: 720, height: 300, role: 'img' }), x = c.getContext('2d'), face = '"Microsoft YaHei UI", system-ui, sans-serif', big = human(r.won), lines = [sorts(r), squeezed ? tr`压扁 ${squeezed} 个文件夹，${r.files} 个文件` : '', gone ? tr`删掉 ${gone} 处能重做的` : tr`一个文件都没删，内容逐个比对过`, tr`用了 ${r.seconds} 秒，没有联网`].filter(Boolean);
  const text = tr`JaJa 给我的 ${r.drive[0]} 盘腾出了 ${big}：${lines.join(tr`；`)}。`;
  c.setAttribute('aria-label', text);
  x.fillStyle = '#dfeae5'; x.fillRect(0, 0, 720, 300); x.fillStyle = '#fffdf7'; x.strokeStyle = '#3a2a33'; x.lineWidth = 3; x.beginPath(); x.roundRect(16, 16, 688, 268, 14); x.fill(); x.stroke();
  x.fillStyle = '#75636c'; x.font = `20px ${face}`; x.fillText(tr`${r.drive[0]} 盘腾出了`, 48, 60); x.fillStyle = '#2f8f6b'; x.font = `700 64px ${face}`; x.fillText(big, 46, 126);
  x.fillStyle = '#3a2a33'; x.font = `19px ${face}`; lines.forEach((l, i) => x.fillText(l, 48, 164 + i * 27)); x.fillStyle = '#75636c'; x.font = `15px ${face}`; x.fillText('JaJa', 48, 271);
  const img = new Image(); img.onload = () => { x.imageSmoothingEnabled = false; x.drawImage(img, 512, 46, 144, 144); }; img.src = 'icon.png';
  return { canvas: c, text };
}

// ---------- making room ----------
const sum = (l, k = 'bytes') => l.reduce((n, i) => n + i[k], 0), driveOf = (p) => p.slice(0, 2).toUpperCase();
let opened = false;
/** Everything on this page looks by itself the first time it is opened; none of it changes anything. */
async function openClean() {
  if (opened) return;
  opened = true;
  showWish(); if (hash.get('want')) $('planwant').value = hash.get('want');
  const p = await api('progress').catch(() => null);
  if (p && !p.over) follow();
  $('scan').click(); loadPlaces();
  map ??= await api('space').catch(() => null);
  untick(); showSpace(); showFlat();
  if (hash.get('want')) $('planform').requestSubmit();
  // A look of before squeezing was known, or an old one: once more.
  else if (!map?.flat || Date.now() - map.at > 3 * 864e5) $('look').click();
}
/** Where most of it came back the other time, nothing is ticked beforehand. */
const untick = () => { for (const f of map?.flat ?? []) if (f.tired) off.add(f.path); };
/** Taken away is not the same as freed: what is told here is only what really made room. */
function showDrives() {
  const { pet, used, room, inside, drives } = state;
  $('drives').replaceChildren(...drives.map((d) => el('div', {}, el('p', {}, tr`${d.drive[0]} 盘还剩 ${human(d.free)}，一共 ${human(d.total)}`), el('div', { class: 'meter' }, el('i', { class: d.free / d.total < 0.15 ? 'full' : null, style: `width:${(1 - d.free / d.total) * 100}%` })))));
  const freed = room + pet.digested, left = used - inside;
  $('sumline').textContent = [freed ? tr`到现在一共帮你腾出 ${human(freed)}${room && pet.digested ? tr`（压扁 ${human(room)}，真正删掉 ${human(pet.digested)}）` : ''}。` : '', used > 0 ? tr`肚子里还占着 ${human(Math.max(0, left))}。` : ''].filter(Boolean).join(english() ? ' ' : '');
  $('sumline').hidden = !$('sumline').textContent;
}

const off = new Set(), openDrives = new Set();   // off = what the user does not want squeezed
function showFlat() {
  if (!state) return;
  const l = (map?.flat ?? []).filter((f) => f.saves > 0), on = l.filter((f) => !off.has(f.path)), all = [...new Set(l.map((f) => driveOf(f.path)))].sort();
  $('press').disabled = !on.length || busy; $('press').textContent = on.length ? tr`压扁，腾出约 ${human(sum(on, 'saves'))}` : tr`压扁`;
  $('flatsum').textContent = l.length ? tr`约 ${human(sum(l, 'saves'))}` : ''; $('squash').checked = state.squash;
  const fold = (id, title, note, box, bytes, rows) => { const open = openDrives.has(id); return el('section', { class: 'group' }, el('div', {}, box, el('div', { class: 'what' }, title, small(note)), el('button', { class: 'more', 'aria-expanded': open, onclick: () => { if (open) openDrives.delete(id); else openDrives.add(id); showFlat(); } }, open ? tr`收起` : tr`看看有什么`), el('b', {}, bytes)), open ? el('ul', {}, rows()) : null); };
  const where = (path) => el('button', { 'aria-label': tr`打开 ${path} 所在的文件夹`, onclick: async () => { try { await api('reveal', { path }); } catch (e) { $('lookline').textContent = e.message; } } }, tr`打开位置`);
  const tick = (label, on, some, change) => { const b = el('input', { type: 'checkbox', 'aria-label': label, onchange: () => { change(b.checked); showFlat(); } }); b.checked = on; b.indeterminate = some; return b; };
  $('flats').replaceChildren(...all.map((d) => {
    const mine = l.filter((f) => driveOf(f.path) === d), yes = mine.filter((f) => !off.has(f.path)), names = [...new Set(mine.map((f) => f.label))];
    return fold(d, tr`${d[0]} 盘`, names.slice(0, 3).join(tr`、`) + (names.length > 3 ? tr` 等 ${names.length} 处` : ''), tick(tr`全选：${tr`${d[0]} 盘`}`, yes.length === mine.length, yes.length > 0 && yes.length < mine.length, (v) => { for (const f of mine) if (v) off.delete(f.path); else off.add(f.path); }), tr`约 ${human(sum(mine, 'saves'))}`,
      () => mine.map((f) => el('li', {}, tick(f.path, !off.has(f.path), false, (v) => { if (v) off.delete(f.path); else off.add(f.path); }), el('span', {}, f.label, small(f.path), f.back ? small(tr`上次压完又涨回 ${human(f.back)}，净省 ${human(f.net)}` + (f.tired ? tr`，不划算，没替你勾` : ''), 'note') : null), el('span', {}, tr`${human(f.bytes)}，能省约 ${human(f.saves)}`), where(f.path))));
  }), ...(state.pressed.length ? [fold('done', tr`已经压扁的`, tr`${state.pressed.length} 处，空出这些地方就能变回原样`, null, tr`省了 ${human(sum(state.pressed, 'saved'))}`, () => state.pressed.map((f) => el('li', {}, el('span', {}, f.label, small(f.path), f.back ? small(tr`压完又涨回 ${human(f.back)}`, 'note') : null), el('span', {}, f.back ? tr`净省 ${human(f.saved)}` : tr`省了 ${human(f.saved)}`),
    el('button', { onclick: async () => { if (await sure(tr`把「${f.label}」变回原来的大小？\n会重新占用约 ${human(f.saved)}。`, tr`变回原样`, true)) act('loosen', { path: f.path }, 'lookline'); } }, tr`变回原样`), where(f.path))).concat(state.pressed.length > 1 ? [el('li', { class: 'allback' }, el('span', {}), el('button', { onclick: async () => { if (await sure(tr`把 ${state.pressed.length} 处全部变回原来的大小？\n会重新占用约 ${human(sum(state.pressed, 'saved'))}。放不下的话一处都不会动，我会告诉你差多少。`, tr`全部变回原样`, true)) act('loosen', { all: true }, 'lookline'); } }, tr`全部变回原样`))] : []))] : []));
}
$('press').onclick = () => act('squeeze', { paths: map.flat.filter((f) => f.saves > 0 && !off.has(f.path)).map((f) => f.path) }, 'lookline');
$('squash').onchange = async () => { try { await api('set', { key: 'squash', value: $('squash').checked }); } catch { /* shown above */ } refresh(); };

const TIER = { auto: [tr`自动`, ''], deep: [tr`旧垃圾`, ''], ask: [tr`你的文件`, 'ask'], session: [tr`会话记录`, 'session'] };
let groups = [], picks = new Set();
$('scan').onclick = async () => {
  $('scan').disabled = true; $('scansum').textContent = ''; $('scanline').textContent = tr`正在看哪些能清，一般要几秒到半分钟……`; $('takebar').hidden = true; $('groups').replaceChildren();
  try {
    groups = await api('scan'); picks = new Set(groups.flatMap((g) => g.items.filter((i) => i.tick).map((i) => i.path)));
    const n = groups.reduce((s, g) => s + g.items.filter((i) => !i.held).reduce((a, i) => a + i.bytes, 0), 0);
    $('scanline').textContent = n ? tr`你自己的文件、会话记录和还在用的缓存没有替你勾，看过再决定。` : tr`很干净，没有能清的。`; $('scansum').textContent = n ? human(n) : '';
    showGroups();
  } catch (e) { $('scanline').textContent = e.message; }
  $('scan').disabled = false;
};
const openGroups = new Set();
function showGroups() {
  $('groups').replaceChildren(...groups.map((g) => {
    const ok = g.items.filter((i) => !i.held).sort((a, b) => b.bytes - a.bytes), held = g.items.filter((i) => i.held).sort((a, b) => b.bytes - a.bytes), on = ok.filter((i) => picks.has(i.path));
    const box = el('input', { type: 'checkbox', 'aria-label': tr`全选：${g.label}`, disabled: !ok.length, onchange: () => { for (const i of ok) if (box.checked) picks.add(i.path); else picks.delete(i.path); showGroups(); } });
    box.checked = ok.length > 0 && on.length === ok.length; box.indeterminate = on.length > 0 && on.length < ok.length;
    const open = openGroups.has(g.id), line = (i) => { const b = el('input', { type: 'checkbox', 'aria-label': i.path, disabled: !!i.held, onchange: () => { if (b.checked) picks.add(i.path); else picks.delete(i.path); showGroups(); } }); b.checked = picks.has(i.path); return el('li', {}, b, el('span', {}, i.path, i.held || i.note ? el('small', {}, i.held ?? i.note) : null), el('span', {}, (i.least ? tr`至少 ` : '') + human(i.bytes))); };
    return el('section', { class: 'group' }, el('div', {}, box, el('span', { class: `tag ${TIER[g.tier][1]}` }, TIER[g.tier][0]), el('div', { class: 'what' }, g.label, el('small', {}, tr`${ok.length} 项能清${held.length ? tr`，${held.length} 项先不动` : ''}`)),
      el('button', { class: 'more', 'aria-expanded': open, onclick: () => { if (open) openGroups.delete(g.id); else openGroups.add(g.id); showGroups(); } }, open ? tr`收起` : tr`看看有什么`), el('b', {}, human(ok.reduce((s, i) => s + i.bytes, 0)))),
    open ? el('ul', {}, [...ok.slice(0, 200), ...held.slice(0, 40)].map(line), ok.length > 200 ? el('li', {}, tr`还有 ${ok.length - 200} 个更小的没有列出来`) : null) : null);
  }));
  const chosen = groups.flatMap((g) => g.items).filter((i) => picks.has(i.path) && !i.held);
  $('takebar').hidden = !groups.length; $('take').disabled = !chosen.length;
  $('picked').textContent = chosen.length ? tr`选了 ${chosen.length} 项，共 ${human(chosen.reduce((s, i) => s + i.bytes, 0))}` : tr`还没有选`;
}
$('take').onclick = async () => {
  const paths = [...picks]; $('take').disabled = true; $('scanline').textContent = tr`小宠物正在吃……`;
  try {
    const r = await api('take', { paths });
    groups = []; picks.clear(); $('groups').replaceChildren(); $('takebar').hidden = true;
    $('groups').append(el('section', { class: 'card' }, el('h2', {}, tr`吃掉了 ${r.eaten} 项，共 ${human(r.bytes)}`), el('p', {}, tr`它们先放在肚子里 7 天，随时能放回。我会把它们也压扁，先腾出一部分；想全部腾出来，可以到「肚子」里真正删除。`),
      r.skipped.length ? el('p', { class: 'quiet' }, tr`有 ${r.skipped.length} 项没动：${r.skipped.slice(0, 3).map(([p, w]) => tr`${p.split('\\').at(-1)}（${w}）`).join(tr`、`)}`) : null, el('p', {}, el('button', { onclick: () => tab('belly') }, tr`去肚子看看`))));
    $('scanline').textContent = ''; refresh();
  } catch (e) { $('scanline').textContent = e.message; $('take').disabled = false; }
};

// ---------- who takes up the space ----------
const openKinds = new Set(), drops = new Map();   // path -> { kind, bytes }: what the user ticked to be removed for good
let map = null;
function showSpace() {
  if (!map) return;
  $('lookline').textContent = tr`${when(map.at)} 看的${map.done ? '' : tr`。时间到了，还没有看完`}`;
  $('dropline').textContent = map.kinds.length ? tr`我认得的这些一共占 ${human(sum(map.kinds))}。` : tr`没有特别占地方的。`;
  const can = (k, i) => ['build', 'deps'].includes(k.id) && i.keep === null, free = map.kinds.flatMap((k) => k.items.filter((i) => can(k, i)));
  $('dropsum').textContent = free.length ? human(sum(free)) : '';
  for (const p of [...drops.keys()]) if (!map.kinds.some((k) => k.items.some((i) => i.path === p && can(k, i)))) drops.delete(p);
  const box = (k, i) => { const b = el('input', { type: 'checkbox', 'aria-label': tr`删除 ${i.path}`, disabled: !can(k, i), onchange: () => { if (b.checked) drops.set(i.path, { kind: k.id, bytes: i.bytes }); else drops.delete(i.path); showDrop(); } }); b.checked = drops.has(i.path); return b; };
  $('kinds').replaceChildren(...map.kinds.map((k) => {
    const mayGo = ['build', 'deps'].includes(k.id), open = openKinds.has(k.id), more = map.grew[k.id] ?? 0, line = (i) => el('li', {}, mayGo ? box(k, i) : null, el('span', {}, i.path, el('small', {}, [i.idle === null ? '' : i.idle ? tr`${i.idle} 天没变过` : tr`今天还在变`, mayGo && i.keep ? tr`先不能删：${i.keep}` : ''].filter(Boolean).join(tr`，`)), i.programs?.length && can(k, i) ? el('small', { class: 'note' }, tr`里面编译好的程序也会一起删：${i.programs.slice(0, 3).join(tr`、`)}${i.programs.length > 3 ? tr` 等` : ''}`) : null, i.same ? el('small', { class: 'twin' }, tr`其中 ${human(i.same.bytes)} 看起来和「${i.same.path}」里的一样，可能有一份多余`) : null), el('span', {}, human(i.bytes)),
      el('button', { 'aria-label': tr`打开 ${i.path} 所在的文件夹`, onclick: async () => { try { await api('reveal', { path: i.path }); } catch (e) { $('dropline').textContent = e.message; } } }, tr`打开位置`));
    return el('section', { class: 'group' }, el('div', {}, el('div', { class: 'what' }, k.name, Math.abs(more) >= 2 ** 28 ? el('em', {}, tr`比${when(map.since)}${more > 0 ? tr`多了` : tr`少了`} ${human(Math.abs(more))}`) : null, el('small', {}, k.back)),
      el('button', { class: 'more', 'aria-expanded': open, onclick: () => { if (open) openKinds.delete(k.id); else openKinds.add(k.id); showSpace(); } }, open ? tr`收起` : tr`看看有什么`), el('b', {}, human(k.bytes))),
    open ? el('ul', {}, k.items.map(line), k.more > 0 ? el('li', {}, tr`还有 ${k.more} 个比较小的没有列出来`) : null) : null);
  }));
  showDrop();
}
function showDrop() {
  const l = [...drops.values()];
  $('dropbar').hidden = !l.length; $('dropped').textContent = tr`选了 ${l.length} 项，共 ${human(l.reduce((s, i) => s + i.bytes, 0))}`;
}
$('drop2').onclick = async () => {
  const l = [...drops].map(([path, d]) => ({ path, kind: d.kind }));
  if (!await sure(tr`真正删除这 ${l.length} 项，共 ${human([...drops.values()].reduce((s, i) => s + i.bytes, 0))}？\n它们太大，不进肚子，删掉就不能恢复。\n下次要用时得重新编译或重新安装（要联网）。`)) return;
  $('drop2').disabled = true;
  await act('drop', { picks: l }, 'dropline');
  $('drop2').disabled = false;
};
/** Until the big thing that is going on is over. */
async function waitFor(show) { for (;;) { const p = await api('progress'); if (!p || p.over) return p ?? { error: tr`中断了` }; show(p); await new Promise((ok) => setTimeout(ok, 600)); } }

// ---------- moving to a bigger drive ----------
let places = null;
async function loadPlaces(say = '') {
  $('places').disabled = true; $('placesline').textContent = say || tr`正在看哪些能搬……`;
  try { places = await api('places'); showPlaces(); $('placesline').textContent = say; } catch (e) { $('placesline').textContent = e.message; }
  $('places').disabled = false;
}
$('places').onclick = () => loadPlaces();
function showPlaces() {
  const { drives, here, best, items } = places, to = drives.filter((d) => d.inside && d.letter !== here), was = $('to').value, able = best ? items.filter((i) => i.state === 'here' && !i.held && !i.away) : [];
  $('movesum').textContent = able.length ? human(sum(able)) : '';
  $('to').replaceChildren(...to.map((d) => el('option', { value: d.letter }, tr`${d.letter}（还剩 ${human(d.free)}）`))); $('to').value = to.some((d) => d.letter === was) ? was : best ?? ''; $('towrap').hidden = to.length < 2;
  const far = items.filter((i) => i.away), row = (i) => (i.state === 'moved' ? movedRow(i) : hereRow(i)), near = items.filter((i) => !far.includes(i));
  $('movables').replaceChildren(...(!best && !near.some((i) => i.state === 'moved') ? [el('p', { class: 'empty' }, tr`这台电脑里面只有一个硬盘（分区）能用，搬家帮不上忙。${drives.filter((d) => d.why).map((d) => tr`${d.letter}：${d.why}。`).join('')}`)]
    : near.length ? near.map(row) : [el('p', { class: 'empty' }, tr`没有值得搬的，大块的缓存都不在这个盘上。`)]));
  $('elsewhere').textContent = far.length ? tr`早就不在 ${(here ?? 'C')[0]} 盘的：${far.map((i) => i.name).join(tr`、`)}。` : '';
}
function hereRow(i) {
  return el('section', { class: 'group' }, el('div', {}, el('div', { class: 'what' }, i.name, small(i.path), i.held ? small(tr`先不能搬：${i.held}`, 'note') : null, i.twins > i.bytes / 10 ? small(tr`其中 ${human(i.twins)} 和别的文件夹共用，搬走也腾不出来`, 'note') : null), el('b', {}, human(i.bytes)),
    el('button', { disabled: !!i.held || !places.best, onclick: async () => {
      const to = $('to').value;
      if (await sure(tr`把「${i.name}」搬到 ${to[0]} 盘？共 ${human(i.bytes)}。\n\n会先复制，再逐个比对内容，都一样才切换：\n${i.how.map((h) => `· ${h}`).join('\n')}\n\n旧的那份先留着，等你确认没问题再删。随时能搬回来。`, tr`开始搬`, true)) act('move', { id: i.id, drive: to });
    } }, tr`搬走`)));
}
function movedRow(i) {
  const back = () => el('button', { disabled: !!i.held, onclick: async () => { if (await sure(tr`把「${i.name}」搬回原来的位置？\n设置会改回原样，新位置的那份会删掉。`, tr`搬回来`, true)) act('back', { id: i.id }); } }, tr`搬回来`);
  const buttons = i.lost ? [el('button', { onclick: async () => { if (await sure(tr`找不到 ${i.to}。\n如果只是硬盘没接好，先接好再来。\n确定那个硬盘不要了，就恢复成没搬过的样子：${i.oldBytes ? tr`用原来留着的那份。` : tr`工具会重新下载要用的东西。`}`, tr`恢复`)) act('back', { id: i.id, lost: true }); } }, tr`恢复成没搬过`)]
    : [i.oldBytes ? el('button', { class: 'go', disabled: !!i.held, onclick: async () => { if (await sure(tr`工具用着都正常吧？\n会再比对一遍，然后真正删除旧的那份，腾出 ${human(i.oldBytes)}。`, tr`删掉旧的`)) act('finish', { id: i.id }); } }, tr`没问题，删掉旧的`) : null, back()];
  return el('section', { class: 'group' }, el('div', {}, el('span', { class: 'tag' }, tr`已搬走`), el('div', { class: 'what' }, i.name, small(i.lost ? tr`找不到新位置了：${i.to}` : tr`现在在 ${i.to}`, i.lost ? 'note' : null), i.oldBytes ? small(tr`旧的那份还占 ${human(i.oldBytes)}，用几天没问题就可以删`) : null, i.held ? small(tr`先不能动：${i.held}`, 'note') : null), el('b', {}, human(i.bytes)), ...buttons));
}
// ---------- one big thing at a time: the bar at the top of the page says how far it is ----------
let busy = false;
const small = (t, c = null) => el('small', { class: c }, t);
const DOES = { carry: tr`正在腾地方`, squeeze: tr`正在压扁`, loosen: tr`正在变回原样`, move: tr`正在搬家`, back: tr`正在搬回来`, finish: tr`正在删掉旧的`, drop: tr`正在删……` };
const STEPS = { look: tr`先看看有多少……`, press: tr`已经看过`, loosen: tr`已经看过`, copy: tr`复制`, compare: tr`逐个比对内容`, flush: tr`确认都写进硬盘` };
const missed = (r) => (r.skipped?.length ? tr`有 ${r.skipped.length} 处没动：${r.skipped[0][1]}` : '');
const TOLD = {
  squeeze: (r) => [r.stopped ? tr`停下来了。` : '', r.files ? tr`腾出 ${human(r.saved)}，${r.files} 个文件变小了，一个都没少。` : tr`没有能再压小的了。`, r.small ? tr`硬盘太满，有 ${r.small} 个大文件这次没压，再来一次就好。` : '', missed(r)],
  carry: (r) => { showDone(r); return ['']; },
  loosen: (r) => [r.stopped ? tr`停下来了。` : '', tr`变回原来的样子了，又占了 ${human(r.bytes)}。`, r.small ? tr`硬盘太满，有 ${r.small} 个大文件还没变回来。` : ''], move: () => [tr`搬好了。旧的那份先留着，用几天没问题再删。`], back: () => [tr`搬回来了，和原来一样。`], finish: (r) => [tr`旧的删掉了，腾出 ${human(r.bytes)}。`],
  drop: (r) => [tr`删掉了 ${r.done.length} 项，共 ${human(r.bytes)}。`, r.skipped.length ? tr`有 ${r.skipped.length} 项没删：${r.skipped[0][1]}` : ''],
};
const LINE = { carry: 'planline', squeeze: 'lookline', loosen: 'lookline', drop: 'dropline' };
/** Say so in the line beside the button that started it. */
async function act(what, body, line = 'placesline') { try { await api(what, body); await follow(); } catch (e) { $(line).textContent = e.message; } }
$('movestop').onclick = () => { $('movestop').disabled = true; api('stop').catch(() => {}); };
async function follow() {
  if (busy) return;
  busy = true; $('moving').hidden = false; $('movables').hidden = true; $('movestop').disabled = false; showFlat(); showPlan();
  let say = '', what = 'move';
  try {
    const r = await waitFor((p) => {
      const part = p.of ? p.done / p.of : 0, whole = ['squeeze', 'loosen', 'finish', 'drop'].includes(p.does ?? p.what);
      $('movingwhat').textContent = p.does ? tr`${DOES[p.does] ?? tr`正在忙`}：${p.name}（第 ${p.part} 处，共 ${p.parts} 处）` : DOES[p.what] ?? tr`正在忙`; $('movestop').hidden = !['copy', 'compare', 'press', 'loosen'].includes(p.step);
      $('movingline').textContent = `${STEPS[p.step] ?? ''}${p.of ? ` ${human(p.done)} / ${human(p.of)}` : ''}${p.room > 0 ? tr`，腾出 ${human(p.room)}` : ''}`;
      $('movingbar').style.width = `${Math.max(2, whole ? part * 100 : (p.step === 'copy' ? 0 : p.of ? 50 : 0) + part * 50)}%`;
    });
    what = r.what ?? what;
    say = r.error ?? [...TOLD[r.what](r.result), r.result.again, r.result.say].filter(Boolean).join(english() ? ' ' : '');
  } catch (e) { say = e.message; }
  busy = false; $('moving').hidden = true; $('movables').hidden = false; drops.clear(); showPlan();
  if (LINE[what]) { map = await api('space').catch(() => map); await refresh(); showSpace(); $(LINE[what]).textContent = say; if (what === 'carry') loadPlaces(); } else { await loadPlaces(say); refresh(); }
}
$('look').onclick = () => looking();
async function looking() {
  $('look').disabled = true; $('lookline').textContent = tr`正在看每个硬盘，要一两分钟，只看不动。你可以先做别的……`;
  try { map = await api('look'); untick(); showSpace(); showFlat(); if (!(map.flat ?? []).some((f) => f.saves > 0)) $('lookline').textContent = tr`看过了，没有值得压的。`; } catch (e) { $('lookline').textContent = e.message; }
  $('look').disabled = false;
}

// ---------- the stomach ----------
const openBatches = new Set();
function showBelly() {
  const { belly, used, cap, inside } = state;
  $('bellyline').textContent = used ? tr`肚子里有 ${human(used)}，最多放 ${human(cap)}` + (inside > 2 ** 20 ? tr`。压扁以后只占 ${human(Math.max(0, used - inside))}` : '') : tr`肚子是空的`;
  $('bellymeter').replaceChildren(el('i', { class: used / cap > 0.85 ? 'full' : null, style: `width:${Math.min(100, (used / cap) * 100)}%` }));
  $('autodigest').checked = state.digest;
  const act = (f) => async (e) => { e.target.disabled = true; try { await f(); } catch (x) { await sure(x.message, tr`知道了`); } refresh(); };
  $('batches').replaceChildren(...(belly.length ? belly.map((b) => {
    const open = openBatches.has(b.id);
    return el('section', { class: 'group' }, el('div', {}, el('span', { class: `tag ${b.fed ? 'ask' : ''}` }, b.from), el('div', { class: 'what' }, tr`${when(b.at)}，${b.count} 项`, el('small', {}, b.old ? tr`已经放满 7 天` : tr`再过 ${Math.max(1, Math.ceil(7 - (Date.now() - b.at) / 864e5))} 天满 7 天`)), el('b', {}, human(b.bytes)),
      el('button', { class: 'more', 'aria-expanded': open, onclick: () => { if (open) openBatches.delete(b.id); else openBatches.add(b.id); showBelly(); } }, open ? tr`收起` : tr`看看有什么`),
      el('button', { onclick: act(() => api('restore', { batch: b.id })) }, tr`全部放回`),
      el('button', { class: 'bad', onclick: act(async () => { if (await sure(tr`真正删除这 ${b.count} 项，共 ${human(b.bytes)}？${b.fed ? tr`\n这是你亲手喂的文件。` : ''}\n删掉以后不能恢复。`)) await api('digest', { batches: [b.id] }); }) }, tr`真正删除`)),
    open ? el('ul', {}, b.items.map((i) => el('li', {}, el('span', {}, i.path), el('span', {}, human(i.bytes)), el('button', { onclick: act(() => api('restore', { batch: b.id, n: i.n, path: i.path })) }, tr`放回`))), b.count > b.items.length ? el('li', {}, tr`还有 ${b.count - b.items.length} 个更小的没有列出来`) : null) : null);
  }) : [el('p', { class: 'empty' }, tr`还没有吃过东西。把不要的文件拖给小宠物，或者去「腾地方」里看看。`)]));
}
$('autodigest').onchange = async () => { try { await api('set', { key: 'digest', value: $('autodigest').checked }); } catch { /* shown above */ } refresh(); };

const DID = { squeeze: tr`压扁`, loosen: tr`变回原样`, eat: tr`收走`, restore: tr`放回`, digest: tr`真正删除`, drop: tr`直接删除`, move: tr`搬到别的盘`, back: tr`搬回来` };
function showLog() { $('loglist').replaceChildren(...(state.log.length ? state.log.map((l) => el('li', {}, el('time', {}, when(l.at)), el('span', {}, ['squeeze', 'loosen'].includes(l.what) ? tr`${DID[l.what]} ${l.count} 处，${l.what === 'squeeze' ? tr`腾出` : tr`又占了`} ${human(l.bytes)}` : tr`${DID[l.what] ?? l.what} ${l.count} 项，${human(l.bytes)}`), el('span', { class: 'quiet' }, ['squeeze', 'loosen'].includes(l.what) ? '' : l.from))) : [el('li', {}, tr`还没有记录`)])); }

tab(['make', 'clean', 'belly'].includes(hash.get('tab')) ? hash.get('tab') : 'clean');
