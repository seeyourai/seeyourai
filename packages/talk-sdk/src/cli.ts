#!/usr/bin/env node
// talk-sdk: the command an app's build runs (Node 18+ or Bun).
//
//   talk-sdk check [--app <dir>] [--strict] [--harness <checkout> | --base <url> --token-file <file>]
//   talk-sdk version
//
// `check` exits 1 when the app is not running exactly what it pinned (check.ts). The host's
// version and talk SDK sources hash come from a harness checkout (its release tag and its
// files), or from the app talk API's /health with the app's token (TALK_SDK_TOKEN_FILE /
// TALK_SDK_TOKEN, TALK_SDK_BASE): 3 s, and offline is fine.

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAppTalkClient } from './app-talk-client.ts'
import { repoVersion } from '../../../src/lib/core/release-version.ts'
import { sourceHash } from '../release.ts'
import { checkInstall, type HostInfo } from './check.ts'
import { TALK_SDK_SOURCES, TALK_SDK_VERSION } from './version.ts'

const USAGE = 'usage: talk-sdk check [--app <dir>] [--strict] [--harness <checkout> | --base <url> --token-file <file>]\n       talk-sdk version'

/** What the host says; null: could not ask; 'unknown': it answered and does not say (an older host). */
async function hostInfo(flags: Map<string, string>): Promise<HostInfo | null | 'unknown'> {
  const harness = flags.get('harness')
  if (harness) {
    try { return { version: repoVersion(harness).version, sources: sourceHash(harness) } } catch { return null }
  }
  const file = flags.get('token-file') ?? process.env.TALK_SDK_TOKEN_FILE
  const token = () => {
    if (process.env.TALK_SDK_TOKEN) return process.env.TALK_SDK_TOKEN
    try { return file ? readFileSync(file, 'utf8').trim() : null } catch { return null }
  }
  if (!file && !process.env.TALK_SDK_TOKEN) return null
  try {
    const h = await createAppTalkClient({ token, base: flags.get('base') ?? process.env.TALK_SDK_BASE, timeoutMs: 3000 }).health()
    if (!h.talkSdk) return 'unknown'
    return { version: h.talkSdk, sources: h.talkSdkSources }
  } catch { return null }
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv
  const flags = new Map<string, string>()
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!
    if (a === '--strict') flags.set('strict', '1')
    else if (/^--(app|harness|base|token-file)$/.test(a) && rest[i + 1]) flags.set(a.slice(2), rest[++i]!)
    else { console.error(USAGE); return 2 }
  }
  if (cmd === 'version') { console.log(`${TALK_SDK_VERSION} (sources ${TALK_SDK_SOURCES})`); return 0 }
  if (cmd !== 'check') { console.error(USAGE); return 2 }
  // dist/cli.js → the installed package; src/cli.ts → the package in the harness.
  const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)))
  const r = checkInstall({
    appDir: resolve(flags.get('app') ?? process.cwd()),
    pkgDir: flags.has('app') ? undefined : pkgDir,
    host: await hostInfo(flags),
    strict: flags.has('strict'),
  })
  for (const l of r.lines) (l.startsWith('FAIL') ? console.error : console.log)(`talk-sdk: ${l}`)
  return r.ok ? 0 : 1
}

main(process.argv.slice(2)).then(code => { process.exitCode = code }, (e: unknown) => { console.error(`talk-sdk: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 1 })
