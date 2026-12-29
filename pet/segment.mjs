// A small model (U2-Netp, 4.6 MB) says where the main figure of a photo is. It runs on this computer, costs nothing and is loaded only when a
// photo is cut out; the photo stays here. cut.mjs then finds the exact border, and works without this file too when the model cannot run.
const SIDE = 320, MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

/** The picture squashed to 320 x 320, as the model wants it: three layers of numbers. */
export function layers({ w, h, px }) {
  const out = new Float32Array(3 * SIDE * SIDE);
  let top = 1;
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const x0 = Math.min(w - 1, Math.floor((x * w) / SIDE)), x1 = Math.min(w, Math.max(x0 + 1, Math.floor(((x + 1) * w) / SIDE))), y0 = Math.min(h - 1, Math.floor((y * h) / SIDE)), y1 = Math.min(h, Math.max(y0 + 1, Math.floor(((y + 1) * h) / SIDE)));
    const t = [0, 0, 0];
    let n = 0;
    // What is see-through counts as white.
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const i = (v * w + u) * 4, a = px[i + 3] / 255; for (let c = 0; c < 3; c++) t[c] += px[i + c] * a + 255 * (1 - a); n++; }
    for (let c = 0; c < 3; c++) { const v = t[c] / n; if (v > top) top = v; out[c * SIDE * SIDE + y * SIDE + x] = v; }
  }
  for (let c = 0; c < 3; c++) for (let i = c * SIDE * SIDE, end = i + SIDE * SIDE; i < end; i++) out[i] = (out[i] / top - MEAN[c]) / STD[c];
  return out;
}

/** The model's answer (320 x 320) at the size of the picture, 0..1; null when it saw no figure, so nobody trusts a guess. */
export function spread(map, w, h) {
  let hi = 0, sum = 0;
  for (const v of map) { if (v > hi) hi = v; if (v > 0.5) sum++; }
  if (!(hi > 0.6) || sum < map.length * 0.004 || sum > map.length * 0.97) return null;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = Math.max(0, Math.min(SIDE - 1.001, ((x + 0.5) * SIDE) / w - 0.5)), v = Math.max(0, Math.min(SIDE - 1.001, ((y + 0.5) * SIDE) / h - 0.5)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * SIDE + i;
    out[y * w + x] = Math.min(1, ((map[o] * (1 - a) + map[o + 1] * a) * (1 - b) + (map[o + SIDE] * (1 - a) + map[o + SIDE + 1] * a) * b) / hi);
  }
  return out;
}

/**
 * Loads the model once. ort: the module of onnxruntime-web, model: the bytes of the file, wasm: the bytes of its program (only needed outside a browser).
 * Returns see(img, small) -> a mask for findFigure's `prior`, or null. small(box): called when the figure is a small part of the picture; when it
 * returns true, nothing more is looked at, because a closer picture will come.
 */
export async function eye(ort, model, wasm) {
  ort.env.wasm.numThreads = 1; // with more, it never came back from inside the page's worker (tried 2026-12-26)
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  if (wasm) ort.env.wasm.wasmBinary = wasm;
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  const look = async (img) => {
    const input = new ort.Tensor('float32', layers(img), [1, 3, SIDE, SIDE]), said = await session.run({ [session.inputNames[0]]: input }, [session.outputNames[0]]);
    return spread(said[session.outputNames[0]].data, img.w, img.h);
  };
  return async (img, small) => {
    const far = await look(img), box = far && around(far, img);
    if (!box || small?.(box)) return far;
    // A second, closer look: a small figure gets more of the model's 320 points.
    const near = await look(cropped(img, box));
    if (!near) return far;
    const [x, y, w, h] = box, out = new Float32Array(far.length);
    for (let i = 0; i < far.length; i++) out[i] = far[i] / 2;
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) out[(v + y) * img.w + u + x] += near[v * w + u] / 2;
    return out;
  };
}

/** Where the figure is with some room around it, [x, y, w, h]; null when that is nearly the whole picture. Crumbs the model saw elsewhere do not count. */
export function around(mask, { w, h }) {
  const done = new Uint8Array(w * h), q = new Int32Array(w * h), pieces = [];
  for (let i = 0; i < done.length; i++) {
    if (done[i] || !(mask[i] > 0.5)) continue;
    const p = { n: 1, x0: w, x1: 0, y0: h, y1: 0 }, add = (j) => { if (!done[j] && mask[j] > 0.5) { done[j] = 1; q[p.n++] = j; } };
    q[0] = i; done[i] = 1;
    for (let a = 0; a < p.n; a++) { const x = q[a] % w, y = (q[a] - x) / w; if (x < p.x0) p.x0 = x; if (x > p.x1) p.x1 = x; if (y < p.y0) p.y0 = y; if (y > p.y1) p.y1 = y; if (x) add(q[a] - 1); if (x < w - 1) add(q[a] + 1); if (y) add(q[a] - w); if (y < h - 1) add(q[a] + w); }
    pieces.push(p);
  }
  if (!pieces.length) return null;
  const most = Math.max(...pieces.map((p) => p.n)), big = pieces.filter((p) => p.n >= most * 0.25);
  let x0 = Math.min(...big.map((p) => p.x0)), x1 = Math.max(...big.map((p) => p.x1)), y0 = Math.min(...big.map((p) => p.y0)), y1 = Math.max(...big.map((p) => p.y1));
  const mx = Math.round((x1 - x0) * 0.2 + w * 0.02), my = Math.round((y1 - y0) * 0.2 + h * 0.02);
  x0 = Math.max(0, x0 - mx); y0 = Math.max(0, y0 - my); x1 = Math.min(w - 1, x1 + mx); y1 = Math.min(h - 1, y1 + my);
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  return W < 40 || H < 40 || W * H > w * h * 0.9 ? null : [x0, y0, W, H];
}
function cropped({ w, px }, [x, y, W, H]) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let v = 0; v < H; v++) out.set(px.subarray(((v + y) * w + x) * 4, ((v + y) * w + x + W) * 4), v * W * 4);
  return { w: W, h: H, px: out };
}
