// Worker capability and job startup use the same browser discovery. The wire report is a boolean;
// the executable and read exception are resolved again on the computer that will run the job.

import { constants } from 'node:fs'
import { access, readdir, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, normalize, resolve, sep } from 'node:path'
import { absolutePath } from './job-command.ts'

export function playwrightBrowserDirs(o: { env: Record<string, string | undefined>; userHome: string; platform: string }): string[] {
  const set = o.env.PLAYWRIGHT_BROWSERS_PATH?.trim()
  if (set && set !== '0') return [set]
  if (o.platform === 'darwin') return [join(o.userHome, 'Library', 'Caches', 'ms-playwright')]
  if (o.platform === 'win32') return [join(o.env.LOCALAPPDATA || join(o.userHome, 'AppData', 'Local'), 'ms-playwright')]
  return [join(o.env.XDG_CACHE_HOME || join(o.userHome, '.cache'), 'ms-playwright')]
}

export const isPlaywrightChromium = (name: string): boolean => /^chromium(_headless_shell)?-\d+$/.test(name)

export interface JobBrowser {
  executable: string
  /** One Playwright revision (including its resources), or the executable for a PATH browser. */
  readPath: string
  mediaChrome?: string
}

interface BrowserCheck {
  env: Record<string, string | undefined>
  userHome: string
  platform: string
  arch?: string
  list?: (dir: string) => Promise<string[]>
  which?: (bin: string) => string | null
  resolvePath?: (path: string) => Promise<string>
  canExecute?: (file: string) => Promise<boolean>
}

/** Sandbox paths support globs. Only use absolute paths that name a literal file or directory. */
const literalBrowserPath = (p: string): boolean =>
  isAbsolute(p) && p !== sep && normalize(p) === p && !p.endsWith(sep) && !/[*?\[\]{}\x00-\x1f]/.test(p)

function chromiumExecutables(platform: string, arch: string, shell: boolean): string[] {
  const cpu = arch === 'arm64' ? 'arm64' : 'x64'
  if (platform === 'darwin') return shell
    ? [`chrome-headless-shell-mac-${cpu}/chrome-headless-shell`]
    : [`chrome-mac-${cpu}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`, 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']
  if (platform === 'win32') return shell ? ['chrome-headless-shell-win64/chrome-headless-shell.exe'] : ['chrome-win64/chrome.exe']
  return shell
    ? [`chrome-headless-shell-linux${cpu === 'arm64' ? '-arm64' : '64'}/chrome-headless-shell`, 'chrome-linux/chrome-headless-shell']
    : [`chrome-linux${cpu === 'arm64' ? '-arm64' : '64'}/chrome`, 'chrome-linux/chrome']
}

export async function findJobBrowser(o: BrowserCheck): Promise<JobBrowser | null> {
  const list = o.list ?? readdir
  const resolvePath = o.resolvePath ?? realpath
  const canExecute = o.canExecute ?? (async file => (await stat(file)).isFile() && await access(file, constants.X_OK).then(() => true))
  const canonical = (p: string) => resolvePath(resolve(p)).then(r => literalBrowserPath(r) ? r : null).catch(() => null)
  const executableAt = async (p: string | null | undefined) => {
    const r = p && await canonical(p)
    return r && await canExecute(r).catch(() => false) ? r : null
  }
  const mediaChrome = await executableAt(o.env.SEEYOURAI_MEDIA_CHROME)
  const found = (executable: string, readPath: string): JobBrowser => ({ executable, readPath, ...(mediaChrome ? { mediaChrome } : {}) })
  for (const dir of playwrightBrowserDirs(o)) {
    const cache = await canonical(dir)
    if (!cache) continue
    const names = (await list(cache).catch(() => [])).filter(isPlaywrightChromium)
    for (const shell of [true, false]) {
      const prefix = shell ? 'chromium_headless_shell-' : 'chromium-'
      const builds = names.filter(n => n.startsWith(prefix)).sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)))
      for (const build of builds) {
        const folder = join(cache, build)
        if (await canonical(folder) !== folder) continue
        for (const sub of chromiumExecutables(o.platform, o.arch ?? process.arch, shell)) {
          const executable = await executableAt(join(folder, sub))
          if (executable?.startsWith(folder + sep)) return found(executable, folder)
        }
      }
    }
  }
  const path = absolutePath(o.env.PATH ?? '')
  const executable = await executableAt(o.which ? o.which('chrome-headless-shell') : path ? Bun.which('chrome-headless-shell', { PATH: path }) : null)
  return executable ? found(executable, executable) : null
}

/** Can it start in a check's sandbox? On a Mac a full Chromium wants a Unix socket, which is closed there; one rule for both systems. */
export const isHeadlessShell = (b: JobBrowser): boolean => /^chrome-headless-shell(\.exe)?$/.test(basename(b.executable))

/**
 * Can a check on this computer use it? On Linux its sandbox holds only what is mounted: Playwright's whole folder, or one from PATH that
 * stands in a folder that is there anyway (`mounted`). Of any other only the program itself would be there, without the files it needs.
 */
export const startsInCheck = (b: JobBrowser, platform: string, mounted: string[]): boolean =>
  isHeadlessShell(b) && (platform !== 'linux' || b.readPath !== b.executable || ['/usr', ...mounted].some(d => b.executable.startsWith(`${d}/`)))

export async function hasUsableBrowser(o: BrowserCheck): Promise<boolean> {
  return (await findJobBrowser(o)) !== null
}

/** The browser paragraph a job gets in its instructions; undefined when the job has no browser. */
export function browserJobNote(o: { browser: JobBrowser | null | undefined; trusted: boolean; platform: string; /** Its own commands may start the browser too: always on a job with one, but where the check tool found it. */ own?: boolean; /** The job has the check tool (check-phase.ts): `run` is the repo's own check. */ check?: { run?: string } }): string | undefined {
  const browser = o.browser
  if (!browser) return undefined
  const media = o.trusted && browser.mediaChrome ? ` For media commands, SEEYOURAI_MEDIA_CHROME can be set to ${JSON.stringify(browser.mediaChrome)}.` : ''
  if (o.check) {
    const yourself = o.platform === 'linux'
      ? o.own ? ` Your own commands may start it too (${JSON.stringify(browser.executable)}), with its servers in the same command, on 127.0.0.1.` : ' Your own commands have no browser here.'
      : ' Your own commands cannot start a browser or listen on a port here (EPERM, which Bun reports as EADDRINUSE).'
    return 'Look at what you changed on a page before you call done: the mcp__job__check tool opens it in a real headless browser and gives you pictures, console errors and failed requests, for example {"look": {"serve": "dist", "pages": [{"path": "/"}]}}.' +
      (o.check.run ? ` With no arguments it runs the repo's own check (${JSON.stringify(o.check.run.slice(0, 200))}).` : '') +
      yourself + media
  }
  const canBind = o.trusted && o.platform === 'linux'
  return `Use ${JSON.stringify(browser.executable)} as the headless browser executable (Playwright's executablePath).` +
    (canBind
      ? ' Bind test servers to 127.0.0.1.'
      : ' This job cannot start a local server (no port binding here; trying fails with EPERM, which Bun reports as EADDRINUSE), so never start a dev or preview server; launch the browser with its debugging pipe, not a port.' +
        ' To look at a UI build, build it to static files, then in Playwright intercept a made-up origin: page.route(\'http://preview.invalid/**\', route => route.fulfill({ path: <the file under the build folder for that URL path, index.html for /> })), then page.goto(\'http://preview.invalid/\') and take a screenshot.') +
    media
}
