// Starts one example machine's dashboard (stage-server.ts) in a process of its own, with an
// environment built from nothing, and waits until it answers. Each stage gets a fresh folder
// under SEEYOURAI_MEDIA_DIR (default /tmp/seeyourai-media), made by this run and deleted by the
// next; a folder this tool did not make is never touched.

import { existsSync, mkdirSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { STAGES, type StageDef, type StageName } from '../stages.ts'
import { TZ } from './clock.ts'

export const MEDIA_DIR = process.env.SEEYOURAI_MEDIA_DIR || '/tmp/seeyourai-media'
const MARKER = '.seeyourai-media'

export interface Stage {
  name: StageName
  url: string
  port: number
  root: string
  isHomePath: (path: string) => boolean
  stop: () => Promise<void>
}

/** Recognize existing home-relative paths in the stage even when its HOME is a subfolder. */
export function stageHomePaths(root: string, home: string): (path: string) => boolean {
  const stageRoot = realpathSync(root)
  const stageHome = realpathSync(home)
  if (stageHome !== stageRoot && !stageHome.startsWith(stageRoot + sep)) return () => false
  return path => {
    if (!path.startsWith('~/')) return false
    const parts = path.slice(2).replace(/\/$/, '').split('/')
    if (parts.some(part => !part || part === '.' || part === '..')) return false
    const candidate = join(stageHome, ...parts)
    // Accept only the stage's own entries. A link could point at a private path.
    try { return realpathSync(candidate) === candidate } catch { return false }
  }
}

/** A free loopback port. */
function freePort(): number {
  const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const p = s.port!
  s.stop(true)
  return p
}

/** A fresh, empty folder of our own. */
function freshFolder(dir: string): void {
  if (existsSync(dir)) {
    if (!existsSync(join(dir, MARKER))) throw new Error(`${dir} exists and was not made by bun run media: move it away or set SEEYOURAI_MEDIA_DIR`)
    rmSync(dir, { recursive: true, force: true })
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, MARKER), 'made by bun run media (tools/media); deleted by the next run\n')
}

export async function startStage(name: StageName): Promise<Stage> {
  const def: StageDef = STAGES[name]
  if (!existsSync(MEDIA_DIR)) freshFolder(MEDIA_DIR)
  else if (!existsSync(join(MEDIA_DIR, MARKER))) throw new Error(`${MEDIA_DIR} exists and was not made by bun run media: set SEEYOURAI_MEDIA_DIR`)
  const root = join(MEDIA_DIR, name)
  freshFolder(root)
  const log = join(MEDIA_DIR, `${name}.log`)
  for (const d of ['bin', 'tmp']) mkdirSync(join(root, d))
  // A sandboxed check says which ports may be used; stages run one at a time.
  const given = (process.env.CHECK_PORTS ?? '').split(' ').filter(Boolean).map(Number)
  const port = given[0] ?? def.port
  if (await fetch(`http://127.0.0.1:${port}/healthz`).then(() => true, () => false)) throw new Error(`port ${port} is taken: stop what is on it`)

  // Built from nothing: a bot session's BOT_*, SEEYOURAI_* and TELEGRAM_* must not get in.
  const env: Record<string, string> = {
    HOME: root, USER: 'demo', LOGNAME: 'demo', SHELL: '/bin/sh', LANG: 'en_US.UTF-8', TZ, PATH: join(root, 'bin'), TMPDIR: join(root, 'tmp'),
    CLAUDE_CONFIG_DIR: join(root, '.claude'), SEEYOURAI_HOME: join(root, '.seeyourai'),
    SEEYOURAI_APP_PORT: 'off', SEEYOURAI_KOKORO: 'off', SEEYOURAI_TLS_PORT: String(given[1] ?? freePort()),
    // The harness's own backstop: no service, LaunchAgent, peer or live mailbox is touched.
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(root, '.seeyourai'),
    TMUX_TMPDIR: join(root, 'tmux'),
    ...def.env?.(root),
  }
  const out = openSync(log, 'w')
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'stage-server.ts'), name, root, String(port)], { cwd: root, env, stdin: 'ignore', stdout: out, stderr: out })
  const url = `http://127.0.0.1:${port}`
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/healthz`).then(r => r.ok, () => false)) break
    if (child.exitCode !== null || i > 300) {
      child.kill()
      await child.exited
      throw new Error(`the example dashboard (${name}) did not start: see ${log}`)
    }
    await Bun.sleep(100)
  }
  const stop = async () => {
    child.kill()
    await child.exited
  }
  try {
    return { name, url, port, root, isHomePath: stageHomePaths(root, env.HOME!), stop }
  } catch (err) {
    await stop()
    throw err
  }
}
