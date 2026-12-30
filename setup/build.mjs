// Makes the package for other people:   node setup\build.mjs <folder>
// Inside: a start file, a short text, and files\ (the program, the Node it runs on, the installer). Nothing is downloaded.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { png, unpng } from '../pet/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
export const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

/** The program's own files, as [where it is, where it goes]. Tests and drawing tools stay at home. */
export function program() {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name), rel = path.relative(ROOT, p).replaceAll('\\', '/');
    if (e.isDirectory()) { if (rel === 'pet' || rel.startsWith('pet/')) walk(p); }
    else if (!/(^|\.)test\.mjs$|^pet\/look\.mjs$|\.md$|^package\.json$|^\./.test(rel)) out.push([p, 'jaja-node/' + rel]);
  } };
  walk(ROOT);
  return out;
}

/** A Windows icon out of the 32 x 32 picture: whole steps only, so every pixel stays square. */
export function ico(file) {
  const src = unpng(file), sizes = [16, 32, 48, 64, 256];
  const pics = sizes.map((s) => {
    const px = Buffer.alloc(s * s * 4), k = s < 32 ? 0.5 : Math.floor(s / 32), off = Math.floor((s - 32 * k) / 2);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const u = Math.floor((x - off) / k), v = Math.floor((y - off) / k);
      if (u >= 0 && v >= 0 && u < 32 && v < 32) src.px.copy(px, (y * s + x) * 4, (v * 32 + u) * 4, (v * 32 + u) * 4 + 4);
    }
    return png(s, s, px, 9);
  });
  const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  pics.forEach((p, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = sizes[i] & 255; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(p.length, o + 8); head.writeUInt32LE(at, o + 12); at += p.length; });
  return Buffer.concat([head, ...pics]);
}

/** A zip file out of [name, bytes]. Names are marked as UTF-8, so Chinese names survive on every Windows. */
export function zip(entries, when = new Date()) {
  const time = when.getHours() << 11 | when.getMinutes() << 5 | when.getSeconds() >> 1, date = when.getFullYear() - 1980 << 9 | when.getMonth() + 1 << 5 | when.getDate();
  const body = [], index = []; let at = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name), packed = zlib.deflateRawSync(data, { level: 9 }), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(zlib.crc32(data), 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    body.push(h, n, packed); index.push(c, n); at += h.length + n.length + packed.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}

// Only plain ASCII inside: a .cmd file is read in the language of the computer. The words of the box are written as \u codes.
const words = (s) => s.replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const start = (run) => ['@echo off', 'title JaJa',
  'if exist "%~dp0files\\node\\node.exe" if exist "%~dp0files\\setup.mjs" goto go',
  `powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.MessageBox]::Show([regex]::Unescape('${words('请先把整个压缩包解压出来，再双击这个文件。\\n\\nPlease unpack the whole zip first, then double-click this file.')}'), 'JaJa')"`,
  'exit /b 1', ':go', `"%~dp0files\\node\\node.exe" "%~dp0files\\${run}`, 'if not errorlevel 1 exit /b 0', 'pause', 'exit /b 1', ''].join('\r\n');
export const START = start('setup.mjs" install'), ONCE_START = start('jaja-node\\jaja.mjs" page');
export const INSTALL = '安装小宠物 Install JaJa.cmd', ONCE = '不安装，直接用 Run without installing.cmd';
export const README = `JaJa 小宠物 ${VERSION}

不想安装，只想先腾地方
  解压以后双击「不安装，直接用 Run without installing.cmd」，浏览器里会打开一个页面。写上要多少地方，它先给你看方案，你点了才动。
  关掉页面就全部结束：没有后台程序，不开机启动，也没有宠物。

怎么装
  1. 把整个压缩包解压出来（右键 → 全部解压缩）。
  2. 双击「安装小宠物 Install JaJa.cmd」。几秒后，小宠物就会出现在屏幕上。
  不用另外装软件，也不需要管理员权限。需要 64 位的 Windows 10 或 11。

Windows 拦住了怎么办
  这个版本还没有数字签名，Windows 不认识它，可能会提醒你。
  · 提示「Windows 已保护你的电脑」：确定是从我们这里拿到的，再点「更多信息」→「仍要运行」。
  · 提示被「智能应用控制」拦住：请不要为了它关掉这层保护，等我们签过名的版本。

怎么用
  · 右键 →「要多少地方？说个数」：比如 20，它会先用不丢东西的办法凑，给你看过再做。
  · 单击它 = 摸摸；按住拖 = 换位置；右键 = 菜单。
  · 右键 →「用照片做一个宠物」：放一张自己的照片，它就变成你的宠物。
  · 把不要的文件拖给它 = 喂食。东西先放在它肚子里，随时可以放回去；真正删除之前会先问你（除非你自己打开了自动删除）。

隐私
  照片、文件和记录都只留在你的电脑上。它不联网，也不调用任何 AI。

怎么卸载
  设置 → 应用 → 已安装的应用 → JaJa 小宠物 → 卸载。
  它的记录和肚子里还没放回去的东西会留着，不会跟着删掉。
  压扁过的文件夹没有它也照常用；想变回原来的大小，卸载前在「腾地方」里点「全部变回原样」。

许可
  JaJa 自己：GPL-3.0，全文在 files\\jaja-node\\LICENSE
用到的开源软件
  files\\node\\LICENSE.txt（Node.js）
  files\\jaja-node\\pet\\model\\LICENSES.txt（抠图用的小模型）


--------------------------------  English  --------------------------------

JaJa ${VERSION}, a desktop pet that eats what your AI leaves behind

Without installing, just to make room
  Unpack the zip and double-click "不安装，直接用 Run without installing.cmd". A page opens in your browser. Say how much room you
  need; it shows a plan first and does nothing until you say yes. Close the page and everything has ended: no background
  program, nothing that starts with Windows, no pet.

Install
  1. Unpack the whole zip (right-click, Extract All).
  2. Double-click "安装小宠物 Install JaJa.cmd". A few seconds later the pet is on your screen.
  Nothing else is needed, no administrator rights either. Windows 10 or 11, 64 bit.

If Windows stops it
  This version is not signed yet, so Windows does not know it.
  - "Windows protected your PC": if you are sure the file comes from us, choose More info, then Run anyway.
  - Blocked by Smart App Control: please leave that protection on and wait for a signed version.

Use
  - Right-click, "How much room do you need?": say 20, for example. What loses nothing comes first, and you see the plan before.
  - Click = pet it. Hold and drag = carry it. Right-click = menu, with the language in it.
  - Right-click, "Make a pet from a photo": your own picture becomes your pet.
  - Drop files you do not need on it = feed it. They stay in its stomach and can be put back at any time. It asks
    before anything is deleted for good (unless you switch on automatic deletion yourself).

Privacy
  Pictures, files and records stay on your computer. It does not use the network and calls no AI.

Remove
  Settings, Apps, Installed apps, JaJa, Uninstall. Its records and what is still in its stomach stay.
  Squeezed folders work without JaJa, too. To bring them back to normal size, use "Bring everything back" on the page before.

Licences
  JaJa itself: GPL-3.0, files\\jaja-node\\LICENSE
  files\\node\\LICENSE.txt (Node.js), files\\jaja-node\\pet\\model\\LICENSES.txt (the small model that cuts out pictures)
`.replaceAll('\n', '\r\n');

/** Write the package folder and, unless zipped is false, the zip next to it. */
export function build(to, { node = process.execPath, zipped = true } = {}) {
  const sign = spawnSync('powershell', ['-NoProfile', '-Command', `$s = Get-AuthenticodeSignature -LiteralPath '${node.replaceAll("'", "''")}'; "$($s.Status) $($s.SignerCertificate.Subject)"`], { encoding: 'utf8', windowsHide: true, env: { ...process.env, PSModulePath: undefined } }).stdout;
  if (!/^Valid .*OpenJS Foundation/.test(sign)) throw new Error(`this node.exe is not the signed original from nodejs.org: ${sign.trim()}`);
  const v = spawnSync(node, ['-p', 'process.version'], { encoding: 'utf8' }).stdout.trim();
  // Node's licence must travel with it. The text of another version is good enough to try things out, not to give away.
  const texts = path.join(HERE, 'node-license'), right = fs.existsSync(path.join(texts, `${v}.txt`));
  const licence = right ? `${v}.txt` : fs.readdirSync(texts)[0];
  const parts = [...program().map(([from, p]) => [p, fs.readFileSync(from)]), ['jaja-node/pet/jaja.ico', ico(fs.readFileSync(path.join(ROOT, 'pet', 'icon.png')))],
    ['node/node.exe', fs.readFileSync(node)], ['node/LICENSE.txt', fs.readFileSync(path.join(texts, licence))],
    ['setup.mjs', fs.readFileSync(path.join(HERE, 'setup.mjs'))], ['setup.ps1', fs.readFileSync(path.join(HERE, 'setup.ps1'))]];
  const list = { version: VERSION, node: v, files: parts.map(([p, d]) => ({ p, size: d.length, sha: crypto.createHash('sha256').update(d).digest('hex') })) };
  const all = [[INSTALL, Buffer.from(START, 'latin1')], [ONCE, Buffer.from(ONCE_START, 'latin1')], ['先看我 Read me.txt', Buffer.from('\ufeff' + README)], ['files/files.json', Buffer.from(JSON.stringify(list, null, 1))], ...parts.map(([p, d]) => ['files/' + p, d])];
  const name = `JaJa-${VERSION}${right ? '' : '-test'}`;   // GitHub throws away everything but plain letters in the names of files
  fs.mkdirSync(to, { recursive: true });
  if (zipped) { const file = path.join(to, name + '.zip'); fs.writeFileSync(file, zip(all)); return { file, right, node: v, files: all.length }; }
  for (const [p, d] of all) { const f = path.join(to, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, d); }
  return { file: to, right, node: v, files: all.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) { console.log('node setup\\build.mjs <folder>'); process.exit(1); }
  const r = build(path.resolve(process.argv[2]));
  console.log(`${r.file}  ${(fs.statSync(r.file).size / 1024 ** 2).toFixed(1)} MB, ${r.files} files, Node ${r.node}${r.right ? '' : '  TEST ONLY: licence text of this Node version is missing in setup\\node-license'}`);
}
