# A repo's check: local servers and a browser

*[Workers](WORKERS.md) is the reference; this page is one part of it.*

A job on a Mac cannot listen on a port, so it cannot start a server and look at what it built. A repo can name one command that does, beside `setup` or on its own: `{"check": {"run": "node test/e2e.mjs", "timeout": "5m"}}` (one line; 5 minutes by default, 15 at most). The job's agent then has one more tool, `check`: the worker runs the command and the agent gets the end of its output and its files. The tool is there only when all of these hold: the job has `--repo` and `--needs browser`; it runs on a Mac the owner marked trusted, and not on outside input; it is a Claude Code or Ollama job, not an instance; and the file named the command when the job started. Otherwise the job log says why. (A worker on an older release refuses a `job.json` with a `check` in it, and the job fails: update the workers first.)

## A worked example

`.seeyourai/job.json`, committed and pushed on the ref the job starts on (on a trusted computer the owner has nothing to allow):

```json
{"check": {"run": "node your-check.mjs"}}
```

`your-check.mjs`, at the root of the repo. It serves the folder `public/`, opens each page listed in `check-pages.json` and saves a picture of it. It needs the `playwright` package in the repo's `node_modules`.

```js
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { chromium } from 'playwright'

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const base = `http://127.0.0.1:${process.env.PORT}`
const server = createServer(async (req, res) => {
  const path = new URL(req.url, base).pathname
  const file = join('public', path.endsWith('/') ? `${path}index.html` : path)
  try { res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file)) } catch { res.writeHead(404).end() }
}).listen(Number(process.env.PORT), '127.0.0.1')
const browser = await chromium.launch({ executablePath: process.env.CHECK_BROWSER })
const page = await browser.newPage()
for (const [i, path] of JSON.parse(await readFile('check-pages.json', 'utf8')).entries()) {
  await page.goto(base + path)
  await page.screenshot({ path: join(process.env.CHECK_FILES, `page-${i + 1}.png`) })
}
await browser.close()
server.close()
```

The command is the one `job.json` named when the job started, but the check runs in a copy of the job's folder with its uncommitted files. So a job tells a fixed command what to look at by writing a file, here `check-pages.json`, before it calls `check`:

```json
["/", "/settings.html"]
```

## The rules

- **Where:** a throwaway copy of the job's folder as it is at that moment, uncommitted files and `node_modules` included, `.git` left out. What the command changes there is thrown away.
- **What it is given:** `PORT` and `CHECK_PORTS` (four ports to name), `CHECK_BROWSER` (the browser's executable; `PLAYWRIGHT_BROWSERS_PATH` is set too when it is Playwright's) and `CHECK_FILES` (the folder for what it gives back). Its other twelve ports are for tools that ask for "any free port": Node programs, and the `workerd` that wrangler starts, get one of them by themselves. Bun and other programs do not, so give them a port from `CHECK_PORTS`. Launch the browser with `--no-sandbox` (Playwright's default), as one sandbox cannot start inside another. Use `chrome-headless-shell`, which Playwright picks for headless runs; a full Chromium wants a Unix socket, which is closed.
- **What comes back:** pictures, short videos and text (`.png .jpg .jpeg .webp .gif .webm .mp4 .txt .log .json`), at most 20 files, 10 MB each and 30 MB in all, with the whole output in `check.log` (its last 2 MB or 100,000 lines, long lines cut), in `.seeyourai-check/` in the job's folder (git-ignored, replaced by each check).
- **Network:** listen on and connect to its own 16 ports (from 41000 to 41127, a block for each running check on the computer), and nothing else: no internet, no proxy, no dashboard, no other local service, no Unix socket.
- **The rest is setup's sandbox:** the same closed files, plus the one browser it may read; a fresh `HOME`, none of the worker's environment; writes in its copy only; the same process limit; and at its end, at its time limit or when the job ends, everything it started is killed. It cannot move, remove or mount over the folders the worker reads afterwards, and its results are gathered in a folder it never could write. If the worker itself is killed, a small guard process ends the check's process group at once; what had left that group is killed when the worker next starts. One check at a time in a job, 40 in all.
- **Listen on 127.0.0.1 only. This is a watch, not a wall.** macOS's sandbox cannot keep a server to this computer: one bound to `0.0.0.0` is reachable from your network and your tailnet. So the worker looks several times a second at what listens on the check's ports, and anything on another address than `127.0.0.1` or `::1` ends the check at once, with the reason. Until it is seen, for a moment, another computer could reach it and read what the check can read. A Node server started with no address is put on `127.0.0.1`; other programs must be told. If the worker itself is killed, the check ends with it, except a process that left the check's group: that one runs on, and may listen on the network, until the worker starts again and ends it.
- **Never open a check's port in your own browser.** A browser sends the dashboard's cookie to every port of `localhost` ([SECURITY.md](SECURITY.md)). The dashboard never links to one; look at the pictures the job brings back.
