// `seeyourai update` in a binary install, and the dashboard's Update button there: replace
// this `seeyourai` file with another GitHub release's (the latest, or the one --version
// names), then restart the dashboard on it. Bots are never restarted: each picks the new
// binary up on its own next restart. The rules (which file, which release, the checksum
// line, newer or older) are lib/core/binary-install.ts; this is the I/O.
//
//   find     the release: GitHub's API (GET <api>/latest, or <api>/tags/<tag>), or the folder
//            SEEYOURAI_RELEASE_URL names, as install.sh --binary reads it
//   stage    download this machine's file (its .gz copy when the release has one, decompressed
//            in-process; the binary itself from an older release) and SHA256SUMS into a temporary
//            file beside the binary (so the swap is a rename on one file system); refuse it unless
//            the sha256 of what was downloaded AND of the binary matches; chmod 755; on macOS
//            sign it ad hoc if its signature does not hold; run `<it> version` and require the
//            release's version
//   swap     rename() it over the binary: one atomic step. The old file is kept as a hard link
//            until the dashboard answers on the new one, so a failure there is put back.
//   restart  the dashboard service, when it is this home's and runs this file (update-daemon.ts)
//
// Anything that fails before the swap leaves the old binary as it was and removes the
// temporary file.
//
// GitHub release lookups start anonymously. If GitHub refuses, retry with a token when
// available. Authenticated asset downloads use the API URL and follow its redirect
// without the token.

import { randomBytes } from 'node:crypto'
import { chmodSync, linkSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  describeBinaryPlan, folderFile, noAssetFor, parseGithubRelease, pickBinaryDownload, planBinaryUpdate, printedVersion, REPO,
  releaseAsset, releaseSource, sha256Of, SUMS_ASSET, type ReleaseFile, type ReleaseSource,
} from '../lib/core/binary-install.ts'
import { execCapture, type ExecResult } from '../lib/system/proc.ts'
import { agentsAfterUpdate, type DaemonControl } from './update-apply.ts'
import { EXIT, withRunFrame, type FrameDeps, type FrameOpts } from './update-run.ts'
import type { UpdateState } from './update-state.ts'
import type { ScheduleCheck } from './update-schedules.ts'

export type Exec = (cmd: string[], o?: { timeoutMs?: number }) => Promise<ExecResult>

export interface BinaryUpdateOpts extends FrameOpts {
  /** The binary to replace (process.execPath). */
  binary: string
  /** The version it is (what `seeyourai version` says). */
  current: string
  /** --version: the release tag asked for (releaseTag); none = the latest release. */
  tag?: string
  /** Reinstall the version already installed. */
  force?: boolean
}

export interface ReleaseDeps {
  fetch?: typeof fetch
  env?: Record<string, string | undefined>
  /** GitHub's API for the releases; default RELEASES_API. */
  api?: string
  /** A GitHub token, or null. Default: githubToken (GH_TOKEN, GITHUB_TOKEN, `gh auth token`). */
  token?: () => Promise<{ token: string; from: string } | null>
  exec?: Exec
}

export interface BinaryUpdateDeps extends FrameDeps, ReleaseDeps {
  authorize?: () => Promise<void>
  platform?: string
  arch?: string
  /** How the dashboard is restarted, decided before the binary is touched (daemonControl with `binary`). */
  daemon: () => Promise<DaemonControl>
  /** Read before the swap: were schedules ticking, and may this run wait for a tick afterwards? Absent: no wait. */
  schedules?: () => ScheduleCheck
  /** Running bots on this install. */
  runningBots: () => Promise<string[]>
  /** After an update: ask the running agents to prepare for a restart onto the new code; the lines are printed. */
  afterUpdate?: (bots: string[], version: string) => Promise<string[]>
  /**
   * After the binary is updated, or found current: offer that release's Android app
   * (update-app.ts offerReleaseApp). Its line is printed; it cannot fail or roll back the update.
   * None: nothing is fetched.
   */
  app?: (rel: FoundRelease, version: string, o: { replaceNewer: boolean; signal?: AbortSignal; authorize?: () => Promise<void> }) => Promise<string>
}

/** Where a release's files are, and its version when it is known before a download (GitHub's says; a folder's does not). */
export interface FoundRelease {
  version: string | null
  /** Where it was found, for the output. */
  where: string
  file: (name: string) => ReleaseFile | null
  /** Sent with API URLs only. */
  token: string | null
}

const defaultExec: Exec = (cmd, o) => execCapture(cmd, { timeoutMs: o?.timeoutMs ?? 30_000 })

/** GH_TOKEN, GITHUB_TOKEN, else `gh auth token` when gh is installed and signed in; null = none. */
export async function githubToken(env: Record<string, string | undefined> = process.env, exec: Exec = defaultExec, which: (bin: string) => string | null = b => Bun.which(b, { PATH: env.PATH ?? '' })): Promise<{ token: string; from: string } | null> {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) {
    const t = env[name]?.trim()
    if (t) return { token: t, from: name }
  }
  const gh = which('gh')
  if (!gh) return null
  const r = await exec([gh, 'auth', 'token'], { timeoutMs: 10_000 }).catch(() => null)
  const t = r?.code === 0 ? r.stdout.trim() : ''
  return t && !/\s/.test(t) ? { token: t, from: '`gh auth token`' } : null
}

/** What GitHub's API wants of every request; the token, when there is one. */
export const apiHeaders = (token: string | null, accept: string): Record<string, string> => ({
  accept,
  'user-agent': 'seeyourai-update',
  'x-github-api-version': '2022-11-28',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
})

/** Find the release: `tag`, or the latest. Throws, saying why, when there is none. */
export async function findRelease(source: ReleaseSource, tag: string | undefined, d: ReleaseDeps = {}, say?: (line: string) => void): Promise<FoundRelease> {
  if (source.kind === 'folder') return { version: null, where: source.base, file: name => folderFile(source.base, name), token: null }
  const http = d.fetch ?? fetch
  const url = tag ? `${source.api}/tags/${encodeURIComponent(tag)}` : `${source.api}/latest`
  const request = (token: string | null) => http(url, { headers: apiHeaders(token, 'application/vnd.github+json'), signal: AbortSignal.timeout(30_000) })
  let found: { token: string; from: string } | null = null
  let r: Response
  try {
    r = await request(null)
    if ([403, 404, 429].includes(r.status)) {
      found = await (d.token ?? (() => githubToken(d.env ?? process.env, d.exec)))().catch(() => null)
      if (found) {
        await r.body?.cancel().catch(() => {})
        say?.('using a GitHub token (rate limit)')
        r = await request(found.token)
      }
    }
  } catch (e) {
    throw new Error(`could not reach ${url}: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (r.status === 404) {
    throw new Error(tag ? `there is no release ${tag} in ${REPO}` : `${REPO} has no published release`)
  }
  if (!r.ok) {
    const why = await r.json().then(j => (j as { message?: unknown }).message, () => null)
    throw new Error(`GitHub answered ${r.status} for ${url}${typeof why === 'string' ? `: ${why}` : ''}${r.status === 401 && found ? ` (the token from ${found.from} was refused)` : ''}`)
  }
  const rel = parseGithubRelease(await r.json())
  if (tag && rel.tag !== tag) throw new Error(`asked GitHub for ${tag}, it answered with ${rel.tag}`)
  return { version: rel.version, where: `${REPO} ${rel.tag}`, file: name => rel.files[name] ?? null, token: found?.token ?? null }
}

/** One release file's bytes. Through the API with a token; the redirect it answers is followed without it. */
export async function download(f: ReleaseFile, token: string | null, http: typeof fetch, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(10 * 60_000)
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout
  if (token && f.api) {
    const r = await http(f.api, { headers: apiHeaders(token, 'application/octet-stream'), redirect: 'manual', signal: sig })
    const to = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null
    if (!to) return r
    await r.body?.cancel().catch(() => {})
    return http(new URL(to, f.api).href, { headers: { 'user-agent': 'seeyourai-update' }, signal: sig })
  }
  return http(f.browser, { signal: sig })
}

/** Where a file comes from, for a message: never a URL with a token, and there is none in these. */
const named = (f: ReleaseFile) => f.browser

/** A verified copy of the release's binary, beside the one it replaces. */
export interface Staged { path: string; version: string; sha256: string }

/** The sha256 of some bytes, lower-case hex. */
const sha256Hex = (bytes: Uint8Array | ArrayBuffer): string => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

/**
 * Download `asset` (its gzip copy when the release has one: pickBinaryDownload) and SHA256SUMS,
 * check, make runnable, sign (macOS), and run `version`. The gzip copy is checked against its own
 * line, decompressed, and the result checked against the binary's line: what is installed is
 * byte for byte the release's binary, as when the binary itself is downloaded.
 * `expect`: the version it must say; null = whatever it says is its version (a folder).
 * Throws, with the temporary file removed, when any of that fails.
 */
export async function stageBinary(rel: FoundRelease, asset: string, binary: string, expect: string | null, o: { fetch?: typeof fetch; exec?: Exec; platform?: string; signal?: AbortSignal; say?: (line: string) => void } = {}): Promise<Staged> {
  const http = o.fetch ?? fetch
  const exec = o.exec ?? defaultExec
  const say = o.say ?? (() => {})
  const sumsFile = rel.file(SUMS_ASSET)
  if (!sumsFile) throw new Error(`the release has no ${SUMS_ASSET}`)
  const tmp = join(dirname(binary), `.${basename(binary)}.download.${process.pid}.${randomBytes(4).toString('hex')}`)
  try {
    const s = await download(sumsFile, rel.token, http, o.signal)
    if (!s.ok) throw new Error(`could not download ${named(sumsFile)} (HTTP ${s.status})`)
    const sums = await s.text()
    let pick = pickBinaryDownload(sums, asset, name => rel.file(name) !== null)
    if (!pick) throw new Error(sha256Of(sums, asset) ? `the release has no ${asset}` : `${SUMS_ASSET} has no line for ${asset}`)
    say(`downloading ${pick.name}…`)
    let b = await download(rel.file(pick.name)!, rel.token, http, o.signal)
    // A folder that has the copy's line but not the copy (SHA256SUMS copied from a newer release, say): the binary, as before.
    if (!b.ok && pick.gzip && pick.binarySha256) {
      await b.body?.cancel().catch(() => {})
      say(`note: could not download ${pick.name} (HTTP ${b.status}); downloading ${asset} instead…`)
      pick = { name: asset, sha256: pick.binarySha256, gzip: false, binarySha256: pick.binarySha256 }
      b = await download(rel.file(asset)!, rel.token, http, o.signal)
    }
    if (!b.ok) throw new Error(`could not download ${named(rel.file(pick.name)!)} (HTTP ${b.status})`)
    const got = new Uint8Array(await b.arrayBuffer())
    const gotSum = sha256Hex(got)
    if (gotSum !== pick.sha256) throw new Error(`${pick.name} does not match ${SUMS_ASSET} (got ${gotSum}, expected ${pick.sha256})`)
    let bytes = got
    if (pick.gzip) {
      try {
        bytes = Bun.gunzipSync(got)
      } catch (e) {
        throw new Error(`could not decompress ${pick.name}: ${e instanceof Error ? e.message : String(e)}`)
      }
      if (pick.binarySha256) {
        const binSum = sha256Hex(bytes)
        if (binSum !== pick.binarySha256) throw new Error(`${asset}, decompressed from ${pick.name}, does not match ${SUMS_ASSET} (got ${binSum}, expected ${pick.binarySha256})`)
      }
    }
    await Bun.write(tmp, bytes)
    say(`checksum: ok (${pick.binarySha256 ?? pick.sha256})${pick.gzip ? `, decompressed from ${pick.name}` : ''}`)
    chmodSync(tmp, 0o755)
    // Apple silicon runs nothing unsigned. Should the release's ad-hoc signature not hold here, sign it ad hoc, as install.sh does.
    if ((o.platform ?? process.platform) === 'darwin' && (await exec(['codesign', '-v', tmp]).catch(() => ({ code: 1 }))).code !== 0) {
      const signed = await exec(['codesign', '-s', '-', '-f', tmp]).catch(() => ({ code: 1, stderr: '' }))
      say(signed.code === 0 ? 'signed: ad hoc, for this Mac' : 'warn: could not sign it; macOS may refuse to run it')
    }
    const v = await exec([tmp, 'version'], { timeoutMs: 60_000 }).catch(e => ({ code: 1, stdout: '', stderr: String(e) }))
    const says = v.code === 0 ? printedVersion(v.stdout) : null
    if (!says) throw new Error(`the downloaded ${asset} did not run (\`version\` exited ${v.code}${v.stderr ? `: ${v.stderr.trim().split('\n')[0]}` : ''})`)
    if (expect !== null && says !== expect) throw new Error(`the downloaded ${asset} says it is ${says}, not ${expect}`)
    return { path: tmp, version: says, sha256: pick.binarySha256 ?? sha256Hex(bytes) }
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

/** `seeyourai update` of a binary install. Returns the exit code. */
export async function runBinaryUpdate(o: BinaryUpdateOpts, d: BinaryUpdateDeps): Promise<number> {
  return withRunFrame({ ...o, dir: o.binary }, d, async ({ say, record, hold, running, onStop }) => {
    const platform = d.platform ?? process.platform
    const arch = d.arch ?? process.arch
    const failed = async (reason: string, s: Partial<UpdateState> = {}) => {
      say(`Not updated: ${reason}. Nothing was changed.`)
      if (!o.check) await record({ outcome: 'failed', reason, oldVersion: o.current, ...s })
      return EXIT.error
    }
    const asset = releaseAsset(platform, arch)
    if (!asset) return failed(noAssetFor(platform, arch))
    const source = releaseSource(d.env ?? process.env, d.api)
    say(`seeyourai ${o.current} (${o.binary}): looking for ${o.tag ?? 'the latest release'}${source.kind === 'folder' ? ` in ${source.base}` : ''}…`)
    let rel: FoundRelease
    try {
      rel = await findRelease(source, o.tag, d, say)
    } catch (e) {
      return failed(e instanceof Error ? e.message : String(e), { target: o.tag })
    }

    const ac = new AbortController()
    let staged: Staged | null = null
    const stage = (expect: string | null, destination = o.binary) =>
      stageBinary(rel, asset, destination, expect, { fetch: d.fetch, exec: d.exec, platform, signal: ac.signal, say })
    try {
      // A folder says its version only through the binary in it: that is downloaded and checked first.
      let target = rel.version
      if (target === null) {
        try {
          const expect = o.tag ? o.tag.slice(1) : null
          if (o.check) {
            const temp = mkdtempSync(join(tmpdir(), 'sya-update-check-'))
            try {
              target = (await stage(expect, join(temp, 'seeyourai'))).version
            } finally {
              rmSync(temp, { recursive: true, force: true })
            }
          } else {
            staged = await stage(expect)
            target = staged.version
          }
        } catch (e) {
          return failed(e instanceof Error ? e.message : String(e), { target: o.tag })
        }
      }
      const plan = planBinaryUpdate(o.current, target, { force: o.force })
      const s: Partial<UpdateState> = { oldVersion: o.current, newVersion: target, target: `v${target}` }
      say(describeBinaryPlan(plan))
      if (o.check) {
        if (plan.kind === 'change' && plan.direction !== 'update') say('No newer update available.')
        return EXIT.ok
      }
      // The app, quietly: whatever happens there, the update's own result stands.
      const offerApp = async (replaceNewer: boolean) => {
        if (!d.app) return
        try { say(await d.app(rel, plan.target, { replaceNewer, signal: ac.signal, authorize: d.authorize })) } catch (e) { say(`app: the Android app was not fetched (${e instanceof Error ? e.message : String(e)}).`) }
      }
      if (plan.kind === 'current') {
        try { await d.authorize?.() } catch { return failed('worker update authorization failed', s) }
        await offerApp(false)
        await record({ outcome: 'up-to-date', ...s })
        return EXIT.ok
      }
      const held = await hold(s)
      if (held !== null) return held
      await running(s)
      onStop(sig => {
        if (!ac.signal.aborted) say(`${sig}: stopping. The binary is only replaced in one step at the end; until then nothing has changed.`)
        ac.abort(sig)
      })
      let ready: Staged
      try {
        ready = staged ??= await stage(target)
      } catch (e) {
        return failed(ac.signal.aborted ? `stopped (${ac.signal.reason})` : e instanceof Error ? e.message : String(e), s)
      }
      if (ac.signal.aborted) return failed(`stopped (${ac.signal.reason})`, s)

      // Decided before the swap, as for a checkout: which dashboard to restart, and which process it is now.
      const control = await d.daemon().catch(e => ({ service: false as const, why: e instanceof Error ? e.message : String(e) }))
      const ticks = d.schedules?.()
      const before = control.service ? await control.status().catch(() => null) : null
      try { await d.authorize?.() } catch { return failed('worker update authorization failed', s) }
      if (ac.signal.aborted) return failed(`stopped (${ac.signal.reason})`, s)
      // The old file, kept under another name until the dashboard answers on the new one.
      const keep = join(dirname(o.binary), `.${basename(o.binary)}.previous.${process.pid}`)
      let kept = false
      try { rmSync(keep, { force: true }); linkSync(o.binary, keep); kept = true } catch { /* no hard links here: no way back but a reinstall */ }
      try {
        renameSync(ready.path, o.binary)
      } catch (e) {
        if (kept) rmSync(keep, { force: true })
        return failed(`could not put it in place: ${e instanceof Error ? e.message : String(e)}`, s)
      }
      staged = null
      say(`Installed: ${o.binary} is now seeyourai ${target}.`)

      const tail: string[] = []
      let outcome: 'updated' | 'rolled-back' | 'rollback-unhealthy' = 'updated'
      let reason: string | undefined
      let todo: string | undefined
      let restored: boolean | undefined
      let healthyAt = 0
      if (!control.service) {
        todo = `The dashboard was not restarted: ${control.why.replace(/\.+$/, '')}. It runs the new binary from its next start (seeyourai daemon restart).`
      } else {
        say(`restarting the dashboard (${control.describe})…`)
        const h = await control.restart().then(() => control.healthy({ version: target, notPid: before?.pid ?? null, strict: true }), e => ({ ok: false as const, why: `the restart failed: ${e instanceof Error ? e.message : String(e)}` }))
        if (h.ok) { healthyAt = Date.now(); say(`the dashboard answers on ${target}${h.pid ? ` (pid ${h.pid})` : ''}.`) }
        else {
          reason = h.why
          // Back to the old file, and the dashboard on it.
          try {
            if (!kept) throw new Error('the old binary could not be kept')
            renameSync(keep, o.binary)
            kept = false
            restored = true
          } catch (e) {
            restored = false
            outcome = 'rollback-unhealthy'
            todo = `The dashboard did not come back on ${target}, and ${e instanceof Error ? e.message : String(e)}. Go back with: seeyourai update --version ${o.current}`
          }
          if (restored) {
            say(`the dashboard did not come back on ${target}: ${h.why}. Putting ${o.current} back…`)
            const back = await control.restart().then(() => control.healthy({ version: o.current, notPid: null, strict: false }), e => ({ ok: false as const, why: String(e) }))
            outcome = back.ok ? 'rolled-back' : 'rollback-unhealthy'
            if (!back.ok) todo = `${o.binary} is ${o.current} again, but the dashboard did not answer on it either: ${back.why}. Look at it with: seeyourai doctor`
          }
        }
      }
      if (kept) rmSync(keep, { force: true })
      // A deliberate downgrade offers that release's app too, for phones set up from now on.
      if (outcome === 'updated') await offerApp(plan.kind === 'change' && plan.direction === 'downgrade')
      let schedules: UpdateState['schedules']
      let okLine: string | undefined
      if (outcome === 'updated' && ticks && (control.service ? healthyAt > 0 : true)) {
        const r = await ticks.confirm(healthyAt || Date.now(), control.service, say).catch(() => null)
        if (r) { schedules = r.warn ? 'not-running' : 'running'; if (r.warn) todo = [todo, r.line].filter(Boolean).join(' '); else okLine = r.line }
      }
      if (outcome === 'updated') {
        tail.push(plan.kind === 'change' && plan.direction === 'reinstall' ? `Reinstalled: ${target}.` : plan.kind === 'change' && plan.direction === 'downgrade' ? `Downgraded: ${o.current} → ${target}.` : `Updated: ${o.current} → ${target}.`)
        if (okLine) tail.push(okLine)
        if (todo) tail.push(todo)
        tail.push(...await agentsAfterUpdate(d, target))
        tail.push(`The folders older builds wrote in ${join(o.home, 'runtime')}/ can be deleted once nothing runs them.`)
      } else if (outcome === 'rolled-back') {
        tail.push(`UPDATE ROLLED BACK — ${o.binary} is ${o.current} again. Why: ${reason}`)
      } else {
        tail.push(`UPDATE FAILED AND DID NOT FULLY RECOVER. ${restored ? `${o.binary} WAS put back to ${o.current}.` : `${o.binary} was NOT put back to ${o.current}.`} Why: ${reason}`)
        if (todo) tail.push(todo)
      }
      for (const l of tail) say(l)
      await record({ outcome, ...s, ...(reason ? { reason } : {}), ...(todo ? { todo } : {}), ...(restored !== undefined ? { restored } : {}), ...(schedules ? { schedules } : {}) })
      return outcome === 'updated' ? EXIT.ok : outcome === 'rolled-back' ? EXIT.rolledBack : EXIT.rollbackUnhealthy
    } finally {
      if (staged) rmSync(staged.path, { force: true })
    }
  })
}

/** What the dashboard shows: the latest release's version, or why it cannot tell. */
export async function latestRelease(d: ReleaseDeps = {}): Promise<{ version: string | null; why?: string }> {
  const source = releaseSource(d.env ?? process.env, d.api)
  if (source.kind === 'folder') return { version: null, why: `releases come from the folder SEEYOURAI_RELEASE_URL names (${source.base}), which says its version only through its binary: \`seeyourai update --check\` downloads it to tell` }
  try {
    return { version: (await findRelease(source, undefined, d)).version }
  } catch (e) {
    return { version: null, why: e instanceof Error ? e.message : String(e) }
  }
}
