// Finds the figure in a photo beside the page, so the page stays smooth meanwhile.
import { findFigure, ownFigure } from './cut.mjs';
import { eye } from './segment.mjs';

/** The model is fetched (from this computer) with the first photo. Without it the cut still works, only less well. */
let model = null;
const load = async () => eye(await import('./model/ort.wasm.min.mjs'), new Uint8Array(await (await fetch('./model/u2netp.onnx')).arrayBuffer()));
// Three ways to weigh what the model saw against the colours of the picture, for "换一种抠法". On real photos the model alone is the better second try.
const WAYS = [{ share: 0.5 }, { share: 1 }, { plain: true }];
let photo = -1, prior = null, latest = 0, line = Promise.resolve();

async function cut({ n, id, img, own, way, strokes, zoom }) {
  if (n < latest) return; // something newer waits already
  try {
    // A picture that brings its own transparency says itself where the figure is.
    if (own) { const mask = ownFigure(img, strokes); return self.postMessage({ n, mask, ways: 1 }, [mask.buffer]); }
    let box = null;
    if (photo !== id) {
      photo = id; prior = null;
      try { prior = await (await (model ??= load()))(img, (b) => { if (!zoom || Math.max(b[2] / img.w, b[3] / img.h) > 0.5) return false; box = b; return true; }); } catch (e) { console.warn('the model does not run:', e.message); }
    }
    if (box) { photo = -1; return self.postMessage({ n, box }); }
    const w = WAYS[way % WAYS.length], mask = findFigure(img, { ...strokes, prior: w.plain ? null : prior, share: w.share });
    self.postMessage({ n, mask, ways: prior ? WAYS.length : 1 }, [mask.buffer]);
  } catch (e) { self.postMessage({ n, error: e.message }); }
}
// One after the other: the model can only look at one picture at a time.
self.onmessage = ({ data }) => { latest = data.n; line = line.then(() => cut(data)); };
