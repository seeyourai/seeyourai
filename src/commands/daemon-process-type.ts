// An update gives an EXISTING dashboard LaunchAgent the `ProcessType` key (Interactive). Without it macOS
// treats the dashboard as a daemon and runs everything it starts at the lowest priority. launchd reads a
// plist only when the job is loaded, so the changed file takes effect after bootout + bootstrap, not after a
// kickstart; the update does that instead of its usual kickstart, once: with the key there it does nothing.
//
// Kept safe on purpose: the owner's file is only added to (their port, home and PATH stay), never replaced;
// a file that does not declare this label is not touched; and if loading the new file fails, the old file is
// put back and loaded, so the dashboard is not left down.

import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { execCapture, type ExecResult } from '../lib/system/proc.ts'

type Exec = (cmd: string[]) => Promise<ExecResult>

export type ProcessTypeResult =
  | { did: 'present' }                      // the key was there: nothing to do
  | { did: 'skipped'; why: string }         // not this install's file, or not one we can edit safely: left alone
  | { did: 'loaded' }                       // key added, job booted out and bootstrapped again (it runs the new code)
  | { did: 'restored'; why: string }        // the new file would not load: the old one is back and loaded

/** Longer than launchd's own 20 seconds for a service to stop. */
const WAIT_TRIES = 30
const LOAD_TRIES = 5

const KEY = /<key>\s*ProcessType\s*<\/key>/
const withoutComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '')

/** The plist with the key added at the end of its top-level dict; null when it is not shaped like one. */
export function withProcessType(text: string): string | null {
  const m = /^([\s\S]*)(<\/dict>\s*<\/plist>\s*)$/.exec(text)
  if (!m) return null
  const head = m[1]!.replace(/[ \t]*$/, '')
  return `${head}  <key>ProcessType</key>\n  <string>Interactive</string>\n${m[2]}`
}

function replaceFile(file: string, text: string): void {
  const mode = statSync(file).mode & 0o777
  const tmp = `${file}.new.${process.pid}`
  writeFileSync(tmp, text, { mode })
  chmodSync(tmp, mode)
  renameSync(tmp, file)
}

export async function ensureProcessType(o: {
  file: string
  /** The launchd label this install's dashboard runs under. */
  label: string
  /** `gui/<uid>` */
  domain: string
  exec?: Exec
  /** Between two looks or tries, while the old dashboard shuts down. */
  retryMs?: number
}): Promise<ProcessTypeResult> {
  const exec = o.exec ?? (c => execCapture(c))
  let old: string
  try { old = readFileSync(o.file, 'utf8') } catch { return { did: 'skipped', why: `${o.file} cannot be read` } }
  const body = withoutComments(old)
  if (KEY.test(body)) return { did: 'present' }
  const label = /<key>\s*Label\s*<\/key>\s*<string>([^<]+)<\/string>/.exec(body)?.[1]?.trim()
  if (label !== o.label) return { did: 'skipped', why: `${o.file} does not declare the label ${o.label}` }
  const next = withProcessType(old)
  if (next === null) return { did: 'skipped', why: `${o.file} is not shaped like a plist this can add to` }

  const target = `${o.domain}/${o.label}`
  const pause = () => Bun.sleep(o.retryMs ?? 1000)
  // bootout returns while the old dashboard is still shutting down (launchd gives it up to 20 seconds), and nothing can
  // be loaded under its label until it is gone.
  const gone = async () => {
    for (let i = 0; i < WAIT_TRIES; i++) {
      if ((await exec(['launchctl', 'print', target])).code !== 0) return
      await pause()
    }
  }
  const bootstrap = async (): Promise<ExecResult> => {
    let r = await exec(['launchctl', 'bootstrap', o.domain, o.file])
    for (let i = 1; r.code !== 0 && i < LOAD_TRIES; i++) {
      await pause()
      r = await exec(['launchctl', 'bootstrap', o.domain, o.file])
    }
    return r
  }
  try { replaceFile(o.file, next) } catch (e) { return { did: 'skipped', why: `${o.file} cannot be changed: ${e instanceof Error ? e.message : String(e)}` } }
  await exec(['launchctl', 'bootout', target])
  await gone()
  const r = await bootstrap()
  if (r.code === 0) return { did: 'loaded' }
  const why = `launchctl bootstrap ${o.domain} ${o.file} failed${r.stderr ? `: ${r.stderr.trim()}` : ` (exit ${r.code})`}`
  // The old file back, and loaded: the dashboard is not left down.
  replaceFile(o.file, old)
  const back = await bootstrap()
  if (back.code !== 0) throw new Error(`${why}; the old file was put back but did not load either${back.stderr ? ` (${back.stderr.trim()})` : ''}. Run: launchctl bootstrap ${o.domain} ${o.file}`)
  return { did: 'restored', why }
}
