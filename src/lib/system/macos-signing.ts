// A fixed code identity for the seeyourai binary on a Mac.
//
// The release is ad-hoc signed, so macOS knows it only by its hash and forgets every privacy
// answer (the "Allow" clicks) when an update changes the file. Each Mac makes one self-signed
// certificate, once, and re-signs every new build with it under a fixed identifier. The binary's
// designated requirement is then `identifier "ai.seeyour.seeyourai" and certificate leaf = H"…"`,
// which no update changes. The certificate never leaves this Mac and is trusted by nothing:
// it only has to stay the same.

import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expandTilde } from '../core/paths.ts'
import { defaultHarnessHome } from '../core/harness-home.ts'
import { withMachineLock } from './machine-lock.ts'
import { execCapture, type ExecResult } from './proc.ts'

export const SIGN_IDENTIFIER = 'ai.seeyour.seeyourai'
const OPENSSL = '/usr/bin/openssl'
const SECURITY = '/usr/bin/security'
const LOCK_WAIT_MS = 120_000
const CERT_NAME = 'seeyourai local code signing'

export type SignExec = (cmd: string[], o?: { timeoutMs?: number }) => Promise<ExecResult>
const defaultExec: SignExec = (cmd, o) => execCapture(cmd, { timeoutMs: o?.timeoutMs ?? 60_000 })

export interface SignDeps {
  exec?: SignExec
  /** Where the identity lives. Default: <seeyourai home>/signing. */
  dir?: string
  /** For the temporary keychain. Default: the system's temp folder. */
  tmp?: string
}

/** <seeyourai home>/signing, the home as everything else resolves it (the test sandbox's under tests). */
export function signingDir(env: Record<string, string | undefined> = process.env): string {
  return join(expandTilde(env.SEEYOURAI_HOME || defaultHarnessHome()), 'signing')
}

const hex = (n: number) => randomBytes(n).toString('hex')

function must(r: ExecResult, what: string): ExecResult {
  if (r.code !== 0) throw new Error(`${what} failed (exit ${r.code})${r.stderr ? `: ${r.stderr.split('\n')[0]}` : ''}`)
  return r
}

/**
 * Make this Mac's identity if it has none; never replace one that exists. Returns the certificate's SHA-1 (upper-case hex).
 * One process at a time (a lock in the folder); the identity is built in a scratch folder and renamed into place, the
 * .p12 last, so no one sees half of it.
 */
export function ensureSigningIdentity(dir: string = signingDir(), exec: SignExec = defaultExec): Promise<string> {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  return withMachineLock(join(dir, '.lock'), () => ensureLocked(dir, exec), LOCK_WAIT_MS)
}

async function ensureLocked(dir: string, exec: SignExec): Promise<string> {
  const p12 = join(dir, 'identity.p12')
  const cert = join(dir, 'cert.pem')
  const pass = join(dir, 'p12-pass')
  if (!existsSync(p12)) {
    // What an interrupted run left.
    for (const f of readdirSync(dir)) if (f.startsWith('.new-')) rmSync(join(dir, f), { recursive: true, force: true })
    const work = mkdtempSync(join(dir, '.new-'))
    try {
      const key = join(work, 'key.pem')
      must(await exec([OPENSSL, 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', join(work, 'cert.pem'), '-days', '36500',
        '-subj', `/CN=${CERT_NAME}`,
        '-addext', 'basicConstraints=critical,CA:false', '-addext', 'keyUsage=critical,digitalSignature', '-addext', 'extendedKeyUsage=critical,codeSigning']), 'making the certificate')
      writeFileSync(join(work, 'p12-pass'), hex(24) + '\n', { mode: 0o600 })
      must(await exec([OPENSSL, 'pkcs12', '-export', '-inkey', key, '-in', join(work, 'cert.pem'), '-out', join(work, 'identity.p12'), '-passout', `file:${join(work, 'p12-pass')}`, '-name', CERT_NAME]), 'packing the identity')
      rmSync(key, { force: true })
      for (const f of ['identity.p12', 'p12-pass', 'cert.pem']) {
        if (!existsSync(join(work, f))) throw new Error(`making the identity left no ${f}`)
        chmodSync(join(work, f), 0o600)
      }
      // The .p12 last: it is what says the identity is whole.
      for (const f of ['cert.pem', 'p12-pass', 'identity.p12']) renameSync(join(work, f), join(dir, f))
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
  for (const f of [cert, pass]) {
    if (!existsSync(f)) throw new Error(`the signing identity in ${dir} is incomplete (no ${basename(f)}); it is not replaced on its own, because binaries signed with it would then ask about privacy again. Restore the file from a backup, or delete the folder to start a new identity`)
  }
  const fp = must(await exec([OPENSSL, 'x509', '-in', cert, '-noout', '-fingerprint', '-sha1']), 'reading the certificate')
  const sha = /=\s*([0-9A-Fa-f:]{40,59})/.exec(fp.stdout)?.[1]?.replace(/:/g, '').toUpperCase()
  if (!sha || sha.length !== 40) throw new Error('could not read the certificate fingerprint')
  return sha
}

/** The folders `security list-keychains -d user` prints, one quoted path a line. */
export const parseKeychains = (out: string): string[] =>
  out.split('\n').map(l => /^\s*"(.*)"\s*$/.exec(l)?.[1]).filter((p): p is string => !!p)

/** The leaf hash a signed file's designated requirement names, lower-case; null when it names none. */
export const leafHashOf = (rule: string): string | null => /certificate leaf = H"([0-9a-fA-F]+)"/.exec(rule)?.[1]?.toLowerCase() ?? null

/** What `codesign -d -r-` says the file's designated requirement is (it prints on either stream). */
export async function designatedRequirement(path: string, exec: SignExec = defaultExec): Promise<string | null> {
  const r = await exec(['/usr/bin/codesign', '-d', '-r-', path]).catch(() => null)
  return r && r.code === 0 ? `${r.stdout}\n${r.stderr}` : null
}

/**
 * Sign `path` with this Mac's identity under the fixed identifier. The identity goes into a
 * throwaway keychain that is on the search list only while codesign runs, then removed: the
 * login keychain is never touched. Throws when anything fails.
 */
export async function signForThisMac(path: string, d: SignDeps = {}): Promise<{ leaf: string }> {
  const exec = d.exec ?? defaultExec
  const dir = d.dir ?? signingDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // One signer at a time: the search list is a single shared setting.
  return withMachineLock(join(dir, '.lock'), () => signLocked(path, dir, d.tmp ?? tmpdir(), exec), LOCK_WAIT_MS)
}

const LEFTOVER = /\/seeyourai-sign-[^/]+\/sign\.keychain-db$/

/** The user's keychain list; refuses to go on when it cannot be read as one with a login keychain, so it is never set from nothing. */
async function userKeychains(exec: SignExec): Promise<string[]> {
  const list = parseKeychains(must(await exec([SECURITY, 'list-keychains', '-d', 'user']), 'reading the keychain list').stdout)
  if (!list.some(k => basename(k).startsWith('login.keychain'))) throw new Error('the keychain list is empty or has no login keychain; not changing it')
  return list
}

async function signLocked(path: string, dir: string, tmp: string, exec: SignExec): Promise<{ leaf: string }> {
  const sha = await ensureLocked(dir, exec)
  // A crash or Ctrl-C can skip the cleanup below: take what it left off the list, and delete it.
  let before = await userKeychains(exec)
  const stale = before.filter(k => LEFTOVER.test(k))
  if (stale.length) {
    before = before.filter(k => !LEFTOVER.test(k))
    must(await exec([SECURITY, 'list-keychains', '-d', 'user', '-s', ...before]), 'removing a leftover keychain from the list')
  }
  for (const k of stale) {
    await exec([SECURITY, 'delete-keychain', k]).catch(() => {})
    rmSync(dirname(k), { recursive: true, force: true })
  }
  const work = mkdtempSync(join(tmp, 'seeyourai-sign-'))
  const kc = join(work, 'sign.keychain-db')
  const pw = hex(24)
  let listed = false
  try {
    must(await exec([SECURITY, 'create-keychain', '-p', pw, kc]), 'creating a keychain')
    must(await exec([SECURITY, 'unlock-keychain', '-p', pw, kc]), 'unlocking the keychain')
    const pass = readFileSync(join(dir, 'p12-pass'), 'utf8').trim()
    must(await exec([SECURITY, 'import', join(dir, 'identity.p12'), '-k', kc, '-P', pass, '-T', '/usr/bin/codesign']), 'importing the identity')
    must(await exec([SECURITY, 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', pw, kc]), 'allowing codesign to use the key')
    listed = true
    must(await exec([SECURITY, 'list-keychains', '-d', 'user', '-s', ...before, kc]), 'adding the keychain')
    must(await exec(['/usr/bin/codesign', '--force', '--sign', sha, '-i', SIGN_IDENTIFIER, path]), 'signing')
  } finally {
    // Only ours comes off the list, whatever else is on it now; a list that cannot be read is left alone.
    if (listed) {
      const now = parseKeychains((await exec([SECURITY, 'list-keychains', '-d', 'user']).catch(() => ({ code: 1, stdout: '', stderr: '' }))).stdout)
      const rest = now.filter(k => k !== kc)
      if (now.includes(kc) && rest.length) await exec([SECURITY, 'list-keychains', '-d', 'user', '-s', ...rest]).catch(() => {})
    }
    await exec([SECURITY, 'delete-keychain', kc]).catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  const rule = await designatedRequirement(path, exec)
  if (!rule || !rule.includes(`identifier "${SIGN_IDENTIFIER}"`) || leafHashOf(rule) !== sha.toLowerCase()) {
    throw new Error('signed, but the designated requirement is not the expected identifier and certificate')
  }
  return { leaf: sha.toLowerCase() }
}

export type SignState = { state: 'local'; leaf: string } | { state: 'other'; leaf: string | null } | { state: 'unknown' }

/** Does this file carry this Mac's identity? (`other`: ad hoc, or signed with a different one.) */
export async function signState(path: string, exec: SignExec = defaultExec): Promise<SignState> {
  const rule = await designatedRequirement(path, exec)
  if (rule === null) return { state: 'unknown' }
  const leaf = leafHashOf(rule)
  if (leaf && rule.includes(`identifier "${SIGN_IDENTIFIER}"`)) return { state: 'local', leaf }
  return { state: 'other', leaf }
}

export const hasSigningIdentity = (dir: string = signingDir()): boolean => existsSync(join(dir, 'identity.p12')) && existsSync(join(dir, 'cert.pem'))
