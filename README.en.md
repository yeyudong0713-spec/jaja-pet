# JaJa — a desktop pet that makes room on your drive

[中文](README.md) · English

![Three small animals jump on heaps of paper until they are flat](docs/press.png)

**Drive full? Squeeze first, delete last.**

Coding with AI fills a drive quickly: packages, build output, models, caches. JaJa is a small pet on the Windows desktop with one job, making room.
It squeezes old things first, and not one file goes missing. Only what is really of no use gets eaten, and if it ate the wrong thing, it gives it back.

It speaks English and Simplified Chinese. It follows the language of your Windows; right-click the pet to change it.

![Say how much, get a plan (sample data)](docs/room.en.jpg)

## Try it without installing

With [Node.js](https://nodejs.org) 24 or newer, type in a terminal:

```powershell
npx.cmd https://github.com/yeyudong0713-spec/jaja-pet/releases/download/v0.13.0/jaja-pet-0.13.0.tgz page
```

A page opens in your browser. Say how much room you need and look at the plan. **Nothing is touched until you say yes, and when you close the page everything has ended**: nothing starts with Windows, nothing stays in the background. About 8 MB, no other dependencies.

## Just say how much

"I need 20 GB more on C." Type the number and you get a plan: what loses nothing comes first, and as few folders as possible are touched. Every line says how much it frees,
whether it can be undone, and whether something has to be built again. If it isn't enough, it says how much is missing instead of talking you into deleting things.

Nothing happens until you have seen it and said yes, and it stops as soon as there is enough. Then it tells you what the drive really gained, next to what it had promised.

Don't want a pet? **Open only the page. Close it, and nothing stays in the background.**

## The four ways

The safest first; on the page you can also choose for yourself:

1. **Squeeze.** Nothing is deleted. Name, place and content stay the same and everything opens as before; it only takes up less room. This uses the compression built into Windows, and compares every file afterwards. One folder or all of them can be brought back, once there is room for their normal size. If a folder soon grows back, it remembers and no longer picks it for you.
2. **Move to a bigger drive.** Caches of npm, pip, uv, Playwright, Go, Rust, .NET, Hugging Face, Ollama and others go to your second drive while the tools keep working. It copies, compares every byte, then switches; the old copy stays until you say all is well.
3. **Take old leftovers away.** They stay in its stomach for 7 days and can be put back one by one. They are deleted for good only when you say so.
4. **Delete what can be made again.** Build output and `node_modules` that nobody touched for 7 days. This is permanent, never ticked beforehand, and always asks first.

You can also drop any folder on the pet: still needed, it squeezes it; no longer needed, it eats it.

## What it does by itself

- **It calls you when a drive fills up fast.** If minutes are left, it says how many, and which file is growing. An AI tool that runs wild and writes hundreds of GB of logs no longer goes unnoticed until the drive is full.
- **It sweeps up after your AI.** When the tool has finished, JaJa walks to a small heap, eats it, and says who left it and how much. Only old leftovers from a fixed list.
- **It squeezes old files while you are away**, if you switch that on: only after some minutes, not on battery, and it stops when you are back.
- **It calls you when your AI is done or waits for an answer.**

![JaJa notices a small heap of leftovers, walks over and eats it](docs/eat.png)

It is a helper, not a game: nothing to raise, nothing to feed, no levels, no nagging. Three animals, a dozen hats, or **make your own from a picture**: it finds eyes, ears and paws by itself. The picture never leaves your computer.

![Animals, hats and moves](docs/looks.png)

## What it never does

- It does not call any AI and does not use the network.
- It never touches credentials and keys, settings, databases, `.git`, the memory of your AI tools, or sessions that are running.
- Documents, photos and projects that look like your own work are shown apart and never ticked beforehand.
- It does not know which keys you press, only that you are typing. You can switch that off.

The rules are in [`lib.mjs`](lib.mjs) and [`squeeze.mjs`](squeeze.mjs), in plain text, with tests beside them.

## Squeezing, honestly

- It works on NTFS drives only (the default on Windows).
- Videos, photos and archives are compressed already; it skips them.
- You will hardly notice a difference when you open a squeezed file. A file that is written to again goes back to its normal size, so it squeezes only what nobody touched for 7 days.
- Measured once, on copies of 11 folders of one developer's computer (Rust build output, Python environments, `node_modules`, download caches, two programs; 25.5 GB): 15.96 GB freed in 117 seconds. The estimate was off by 1.8 % in all and by 7 % at most for a single folder. After squeezing, and again after undoing it, all 157,000 files were the same as the originals, byte for byte. Killed 20 times in the middle, its records were right every time. An incremental Rust build got about a tenth slower. Not measured on other computers yet, and a power cut has not been tried.
- How much you win depends on what you have. The "about" on the page is an estimate from samples; afterwards it tells you what was really freed.

## Install

Windows 10 or 11, 64 bit, no administrator rights.

**With Node.js:** the command above, with `install` instead of `page` at the end. It puts the pet and two Start menu entries on your computer. (It says `npx.cmd`, not `npx`, because Windows does not let PowerShell run the latter by default.)

**Without Node.js:**

1. Download `JaJa-….zip` from [Releases](https://github.com/yeyudong0713-spec/jaja-pet/releases) and unpack all of it.
2. Just to make room once: double-click `不安装，直接用 Run without installing.cmd`. A page opens; close it and everything has ended.
3. To keep the pet: double-click `安装小宠物 Install JaJa.cmd`.

**This zip is not signed yet, so Windows does not know it.** You may see "Windows protected your PC": go on only if the file comes from this page and the SHA256
in the release notes matches (`Get-FileHash <file>`). If *Smart App Control* blocks it, please leave that protection on and wait for a signed version, or use the way with Node.js.

To remove it: Settings → Apps → JaJa. What is still in its stomach stays on your disk, and the uninstaller tells you how much that is. Squeezed files open as before, also without JaJa; to bring them back to normal size first, the page has "Bring everything back".

**From source:** install [Node.js](https://nodejs.org) 24 or newer, then

```powershell
git clone https://github.com/yeyudong0713-spec/jaja-pet JaJa
cd JaJa
powershell -STA -ExecutionPolicy RemoteSigned -File pet\host.ps1
```

Only the page, no pet: `node jaja.mjs page`. Only the command line: `node jaja.mjs need 20 C` shows a plan and does it when you type y.

`node jaja.mjs help` shows every command, `node --test` runs the tests. They work in throw-away folders and touch none of your files.

## How it is made

Plain JavaScript on Node without a single npm package, a window of about 500 lines of C# that Windows' own PowerShell compiles in memory, and a page
served to your own browser only. Every animal, hat and movement is drawn by code. Details (in Chinese): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

[GPL-3.0](LICENSE). Parts by others are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

It deletes files, so please read what it asks before you say yes. It comes without any warranty. If something is wrong, open an issue, but leave names, paths and logs with private content out of it.
