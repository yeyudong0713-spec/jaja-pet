// A reporter for node --test: puts every failed test on the page of the run, where it can be read without signing in.
import path from 'node:path';

const safe = (s) => String(s).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
export default async function* failures(events) {
  for await (const { type, data } of events) {
    if (type !== 'test:fail') continue;
    const e = data.details?.error, why = e?.cause ?? e;
    if (e?.failureType === 'subtestsFailed') continue;
    const file = data.file ? path.relative(process.cwd(), data.file).replaceAll('\\', '/') : '', text = `${why?.message ?? why}\n${String(why?.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 8).join('\n')}`;
    yield `\n::error file=${file},line=${data.line ?? 1},title=${safe(data.name).replaceAll(':', '%3A').replaceAll(',', '%2C')}::${safe(text.slice(0, 3000))}\n`;
  }
}
