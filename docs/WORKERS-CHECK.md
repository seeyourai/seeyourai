# Look at what a job built: local servers and a browser

*[Workers](WORKERS.md) is the reference; this page is one part of it.*

**Nothing to set up.** Every repo job of a Claude Code or Ollama agent on a Mac you marked trusted can open what it built in a real headless browser, where the Mac has one (`bunx playwright install chromium-headless-shell`). The repo declares nothing and you have nothing to allow. The agent has one more tool, `check`, and is told to use it before it says it is done. It is not there for a job on outside input, on a computer you did not mark trusted, for an instance, or on Linux (there a job with `--needs browser` runs its servers and the browser in one script).

A job on a Mac cannot listen on a port or start a browser itself. So the worker runs the check for it, in a sandbox of its own, and the agent gets the end of its output and its files.

`--needs browser` is not needed for this. It places a job on a computer that has a browser, and it is a promise: when the job cannot have one after all, it ends with the reason before the agent starts.

## Look at pages

```json
{"look": {"serve": "dist", "pages": [
  {"path": "/"},
  {"path": "/play", "name": "phone", "touch": true, "storage": {"level": "3"},
   "steps": [{"click": "Start"}, {"wait": "Your turn"}, {"shot": "start"}, {"drag": [[80, 400], [300, 400]], "hold": 200}, {"shot": "moved"}]}
]}}
```

That gives `home.png`, `phone-start.png` and `phone-moved.png`, and for each page its title, console errors, failed requests and whether anything is wider than the page. The report is the end of the output, and is kept in `check.log`. The repo needs no package for it.

- **`serve`**: a folder of the job's working folder with a built site (`/about` finds `about.html` or `about/index.html`), or a one-line command that starts a server on `127.0.0.1` and `$PORT`, such as `npm run dev -- --port $PORT`. It has 90 seconds to answer.
- **`pages`**: up to 20, each opened once, with nothing kept from the page before.

| Of a page | |
|---|---|
| `path` | Starts with `/` |
| `width`, `height` | 1280 by 800, or 390 by 844 with `touch`. The picture is this big |
| `touch` | `true`: a mobile page, and every click, tap, drag and hold is a real touch, never a mouse |
| `name` | What its pictures are called |
| `storage` | `localStorage` values, set before its first load |
| `wait` | As the step, before the steps |
| `limit` | Milliseconds for the whole page: 120000, at most 600000 |
| `steps` | Up to 60, in order |

| Step | |
|---|---|
| `{"click": TARGET}` | Waits until the target shows and nothing covers it |
| `{"type": [TARGET, "text"]}` | Clicks it, then types at the end of what it holds |
| `{"wait": TARGET}` | Until it shows. Better than a time |
| `{"wait": 500}` | Milliseconds |
| `{"press": "Enter"}` | A key: a name (`ArrowLeft`, `Escape`), a place (`KeyW`, `Space`) or a character |
| `{"tap": [x, y]}` | A point of the page: for a canvas, which has nothing to click on |
| `{"drag": [[x, y], [x, y]], "hold": 200}` | `hold`: milliseconds at its end, before it lets go |
| `{"hold": "KeyW", "ms": 800}` | A key or a point `[x, y]`, held down |
| `{"shot": "name"}` | A picture now. A page with none gets one at its end. At most 20 in a check |

A TARGET is a CSS selector, or else words that show on the page or an `aria-label`: exactly these first, then one that holds them. A word that is also a tag needs a capital or `text=` (`"text=menu"`). `click`, `type` and `wait` take a `limit` in milliseconds (30000).

A wrong step or value is refused before anything runs, naming the page and the step. A step that fails is named in the report, with a picture of that moment, and the other pages go on; the check then has not passed. Console errors and failed requests are reported and do not fail it.

The built-in check may take 10 minutes in all. WebGL uses the Mac's graphics chip on Apple silicon. On an Intel Mac, or when the browser cannot start its graphics, it is drawn in software, which is slow: a 3D page can take most of a minute.

## Your own command

`{"run": "node test/e2e.mjs"}` runs one line of the job's choosing, for at most 5 minutes, with the same sandbox and the same rules. It starts its own servers and browser.

A repo that wants a fixed check of its own names it in `.seeyourai/job.json`, beside `setup` or alone: `{"check": {"run": "node test/e2e.mjs", "timeout": "5m"}}` (one line; 5 minutes by default, 15 at most). `check` with no arguments runs it. The command is the one in the file when the job started. (A worker on an older release refuses a `job.json` with a `check` in it: update the workers first.)

An example, for a repo with the `playwright` package:

```js
import { chromium } from 'playwright'
import { join } from 'node:path'
import { startServer } from './server.mjs' // yours: listens on 127.0.0.1 and the port it is given

const server = await startServer(Number(process.env.PORT))
const metal = process.env.CHECK_GPU ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : []
const browser = await chromium.launch({ executablePath: process.env.CHECK_BROWSER, args: [...metal, '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${process.env.PORT}/`)
await page.screenshot({ path: join(process.env.CHECK_FILES, 'home.png') })
await browser.close()
server.close()
```

## The rules, for all three

- **Where:** a throwaway copy of the job's folder as it is at that moment, uncommitted files and `node_modules` included, `.git` left out. What the command changes there is thrown away.
- **What a command is given** (inside the check only; the job's own shell has none of these): `PORT` and `CHECK_PORTS` (four ports to name), `CHECK_BROWSER` (the browser's executable; `PLAYWRIGHT_BROWSERS_PATH` is set too when it is Playwright's), `CHECK_FILES` (the folder for what it gives back) and, on Apple silicon, `CHECK_GPU=1` (the graphics chip is open to it). Its other twelve ports are for tools that ask for "any free port": Node programs, and the `workerd` that wrangler starts, get one of them by themselves. Bun and other programs do not, so give them a port from `CHECK_PORTS`. Launch the browser with `--no-sandbox` (Playwright's default), as one sandbox cannot start inside another. Use `chrome-headless-shell`, which Playwright picks for headless runs; a full Chromium wants a Unix socket, which is closed.
- **What comes back:** pictures, short videos and text (`.png .jpg .jpeg .webp .gif .webm .mp4 .txt .log .json`), at most 20 files, 10 MB each and 30 MB in all, with the whole output in `check.log` (its last 2 MB or 100,000 lines, long lines cut), in `.seeyourai-check/` in the job's folder (git-ignored, replaced by each check).
- **Network:** listen on and connect to its own 16 ports (from 41000 to 41127, a block for each running check on the computer), and nothing else: no internet, no proxy, no dashboard, no other local service, no Unix socket.
- **The graphics chip:** on Apple silicon a check may use it, with nothing to ask for. Its sandbox opens two things more for that: the graphics driver, and the system's service that compiles shaders. The cost: code in the check can call the graphics driver in the kernel, so a flaw in that driver, or in that service, is within its reach. Setup and the job's own session get neither. The shaders its browsers compile are kept in a folder of the job's own, so a browser started later in the job, also in a later check, need not compile them again. It is removed when the job ends (or, if the worker was killed, when it next starts). A check's sandbox opens no other job's folder. A check can write only the part of it that holds the shaders: the system's own compiler service writes in the rest, and would follow a link put there. For your own browser, pass the flags in the example above; `--enable-unsafe-swiftshader` lets it draw in software when the chip does not start.
- **The rest is setup's sandbox:** the same closed files, plus the one browser it may read; a fresh `HOME`, none of the worker's environment; writes in its copy only (and in the job's shader folder, above); the same process limit; and at its end, at its time limit or when the job ends, everything it started is killed. It cannot move, remove or mount over the folders the worker reads afterwards, and its results are gathered in a folder it never could write. If the worker itself is killed, a small guard process ends the check's process group at once; what had left that group is killed when the worker next starts. One check at a time in a job, 40 in all.
- **Listen on 127.0.0.1 only. This is a watch, not a wall.** macOS's sandbox cannot keep a server to this computer: one bound to `0.0.0.0` is reachable from your network and your tailnet. So the worker looks several times a second at what listens on the check's ports, and anything on another address than `127.0.0.1` or `::1` ends the check at once, with the reason. Until it is seen, for a moment, another computer could reach it and read what the check can read. A Node server started with no address is put on `127.0.0.1`; other programs must be told. If the worker itself is killed, the check ends with it, except a process that left the check's group: that one runs on, and may listen on the network, until the worker starts again and ends it.
- **Never open a check's port in your own browser.** A browser sends the dashboard's cookie to every port of `localhost` ([SECURITY.md](SECURITY.md)). The dashboard never links to one; look at the pictures the job brings back.
