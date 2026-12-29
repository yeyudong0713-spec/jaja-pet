// Two languages, one program. The sentences stand in the code in Chinese; words.en.mjs holds the English one for each of them.
//   tr`有 ${n} 项没吃`  a sentence with values in it        tr(NAMES[i])  a word out of a table, translated where it is shown
// No Node in here: the page in the browser uses the same file. What the user chose is read by chooseLang() in lib.mjs.
import { WORDS } from './words.en.mjs';

export const LANGS = ['zh', 'en'];
// Helpers in processes of their own (chores, drawing) get it through the environment.
let lang = globalThis.process?.env?.JAJA_LANG === 'en' ? 'en' : 'zh';
export const setLang = (l) => { lang = l === 'en' ? 'en' : 'zh'; };
export const english = () => lang === 'en';

/** The key of a sentence is itself, with {0}, {1} ... where the values stand. */
export function tr(s, ...v) {
  const plain = typeof s === 'string', key = plain ? s : s.reduce((a, x, i) => `${a}{${i - 1}}${x}`), e = lang === 'en' ? WORDS[key] : undefined;
  if (e === undefined) return plain ? s : s.reduce((a, x, i) => a + v[i - 1] + x);
  return typeof e === 'function' ? e(...v) : e.replace(/\{(\d)\}/g, (_, i) => v[i]);
}
