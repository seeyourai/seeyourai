// Does this computer have a browser a job could drive? What a worker reports in its info (`browser`), and what
// `job run --needs browser` is placed by (lib/jobs/placement.ts). A usable browser is a headless Chromium that Playwright
// installed (its browsers folder holds a `chromium-*` or `chromium_headless_shell-*` folder) or a `chrome-headless-shell`
// program on the PATH. A signed-in browser (the owner's own Chrome and its logins) is another thing, and is not this.

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

/** Where Playwright keeps its browsers: PLAYWRIGHT_BROWSERS_PATH when set (not "0", which means inside node_modules), else its cache per system. */
export function playwrightBrowserDirs(o: { env: Record<string, string | undefined>; userHome: string; platform: string }): string[] {
  const set = o.env.PLAYWRIGHT_BROWSERS_PATH?.trim()
  if (set && set !== '0') return [set]
  if (o.platform === 'darwin') return [join(o.userHome, 'Library', 'Caches', 'ms-playwright')]
  if (o.platform === 'win32') return [join(o.env.LOCALAPPDATA || join(o.userHome, 'AppData', 'Local'), 'ms-playwright')]
  return [join(o.env.XDG_CACHE_HOME || join(o.userHome, '.cache'), 'ms-playwright')]
}

/** A folder name of Playwright's that is a Chromium build (the full browser or the headless shell). */
export const isPlaywrightChromium = (name: string): boolean => /^chromium(_headless_shell)?-\d+$/.test(name)

/** True when a usable headless browser is on this computer. Never throws: a folder that cannot be read counts as none. */
export async function hasUsableBrowser(o: {
  env: Record<string, string | undefined>
  userHome: string
  platform: string
  /** Tests: stands in for reading a folder. */
  list?: (dir: string) => Promise<string[]>
  /** Tests: stands in for finding a program on the PATH. */
  which?: (bin: string) => string | null
}): Promise<boolean> {
  const list = o.list ?? (dir => readdir(dir))
  for (const dir of playwrightBrowserDirs(o)) {
    const names = await list(dir).catch(() => [] as string[])
    if (names.some(isPlaywrightChromium)) return true
  }
  const which = o.which ?? (bin => Bun.which(bin, { PATH: o.env.PATH ?? '' }))
  return !!which('chrome-headless-shell')
}
