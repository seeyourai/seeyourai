// The Mac's own code identity. `security` and `codesign` are NEVER run here: every command goes to a stub
// (`security list-keychains -d user` writes the real user's preferences even under a fake HOME).

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureSigningIdentity, identityState, keychainLockPath, leafHashOf, parseKeychains, signForThisMac, signingChosen, signingOn, signState, signingDir, SIGN_IDENTIFIER, writeSigningChoice, type SignExec } from '../src/lib/system/macos-signing.ts'
import { signInstalled } from '../src/update/index.ts'
import { lockHolderMe, takeUpdateLocks } from '../src/update/lock.ts'
import { runSigning, type SigningDeps } from '../src/cli/signing-cli.ts'
import { ownerCheckAt } from '../src/cli/owner-terminal.ts'
import { machineLockHeld } from '../src/lib/core/machine-lock.ts'
import { machineChecks } from '../src/commands/machine-check.ts'
import { mkdtempSync } from './tmp.ts'

const SHA = 'AB'.repeat(20)
const FP = `SHA1 Fingerprint=${SHA.match(/../g)!.join(':')}`
let root: string
let dir: string
let log: string[][]
let list: string[]
let codesignFails: boolean
let rule: string
/** What `<the signed copy> version` answers. */
let version: () => ReturnType<typeof out>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sya-signing-'))
  dir = join(root, 'signing')
  log = []
  list = ['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db']
  codesignFails = false
  version = () => out('seeyourai 2026.12.2')
  rule = `designated => identifier "${SIGN_IDENTIFIER}" and certificate leaf = H"${SHA.toLowerCase()}"`
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const out = (stdout = '', code = 0, stderr = '') => ({ code, stdout, stderr })
const listing = () => list.map(k => `    "${k}"`).join('\n')

const exec: SignExec = async cmd => {
  log.push(cmd)
  const [bin, a] = cmd
  if (a === 'version') return version()
  if (bin === '/usr/bin/openssl' && a === 'req') {
    writeFileSync(cmd[cmd.indexOf('-keyout') + 1]!, 'KEY')
    writeFileSync(cmd[cmd.indexOf('-out') + 1]!, 'CERT')
    return out()
  }
  if (bin === '/usr/bin/openssl' && a === 'pkcs12') { writeFileSync(cmd[cmd.indexOf('-out') + 1]!, 'P12'); return out() }
  if (bin === '/usr/bin/openssl' && a === 'x509') return out(FP)
  if (bin === '/usr/bin/security' && a === 'list-keychains') {
    if (cmd.includes('-s')) { list = cmd.slice(cmd.indexOf('-s') + 1); return out() }
    return out(listing())
  }
  if (bin === '/usr/bin/security' && a === 'create-keychain') return out()
  if (bin === '/usr/bin/codesign' && a === '--force') return codesignFails ? out('', 1, 'object file format unrecognized') : out()
  if (bin === '/usr/bin/codesign' && a === '-d') return out('', 0, rule)
  return out()
}
const kinds = () => log.map(c => (c[0] === '/usr/bin/security' ? `security ${c[1]}` : c[0] === '/usr/bin/openssl' ? `openssl ${c[1]}` : c[1] === 'version' ? 'version' : `codesign ${c[1]}`))

test('first run: makes the identity under a private folder, once', async () => {
  expect(await ensureSigningIdentity(dir, exec)).toBe(SHA)
  expect(statSync(dir).mode & 0o777).toBe(0o700)
  expect(readdirSync(dir).filter(f => f !== '.lock').sort()).toEqual(['cert.pem', 'identity.p12', 'p12-pass'])
  for (const f of ['identity.p12', 'p12-pass', 'cert.pem']) expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600)
  const req = log.find(c => c[1] === 'req')!
  expect(req.join(' ')).toContain('basicConstraints=critical,CA:false')
  expect(req.join(' ')).toContain('keyUsage=critical,digitalSignature')
  expect(req.join(' ')).toContain('extendedKeyUsage=critical,codeSigning')
  expect(req).toContain('/CN=seeyourai local code signing')
})

test('an identity that exists is never made again', async () => {
  await ensureSigningIdentity(dir, exec)
  const pass = readFileSync(join(dir, 'p12-pass'), 'utf8')
  log.length = 0
  expect(await ensureSigningIdentity(dir, exec)).toBe(SHA)
  expect(kinds()).toEqual(['openssl x509'])
  expect(readFileSync(join(dir, 'p12-pass'), 'utf8')).toBe(pass)
})

test('a failed first run leaves no half identity', async () => {
  const bad: SignExec = async cmd => (cmd[1] === 'pkcs12' ? out('', 1, 'boom') : exec(cmd))
  await expect(ensureSigningIdentity(dir, bad)).rejects.toThrow('packing the identity failed')
  expect(readdirSync(dir).filter(f => f !== '.lock')).toEqual([])
})

test('signs in order, and puts the search list back', async () => {
  const before = [...list]
  expect((await signForThisMac(join(root, 'bin'), { exec, dir })).leaf).toBe(SHA.toLowerCase())
  expect(kinds().filter(k => !k.startsWith('openssl'))).toEqual([
    'security list-keychains', 'security create-keychain', 'security unlock-keychain', 'security import', 'security set-key-partition-list',
    'security list-keychains', 'security list-keychains', 'codesign --force',
    'security list-keychains', 'security list-keychains', 'security delete-keychain', 'codesign -d', 'version',
  ])
  const sign = log.find(c => c[1] === '--force')!
  expect(sign).toEqual(['/usr/bin/codesign', '--force', '--sign', SHA, '-i', SIGN_IDENTIFIER, join(root, 'bin')])
  expect(sign).not.toContain('--options')
  expect(list).toEqual(before)
  expect(readdirSync(dir).filter(f => f.startsWith('seeyourai-sign-'))).toEqual([])
  const imp = log.find(c => c[1] === 'import')!
  expect(imp).toContain('/usr/bin/codesign')
  expect(log.find(c => c[1] === 'set-key-partition-list')).toContain('apple-tool:,apple:,codesign:')
})

test('when codesign fails, the keychain is still removed, and only ours', async () => {
  codesignFails = true
  const before = [...list]
  await expect(signForThisMac(join(root, 'bin'), { exec, dir })).rejects.toThrow('signing failed')
  expect(kinds()).toContain('security delete-keychain')
  expect(list).toEqual(before)
  expect(readdirSync(dir).filter(f => f.startsWith('seeyourai-sign-'))).toEqual([])
})

test('a keychain someone else added meanwhile stays on the list', async () => {
  const racing: SignExec = async cmd => {
    const r = await exec(cmd)
    if (cmd[1] === 'import') list.push('/tmp/demo/added-early.keychain-db')
    if (cmd[1] === '--force') list.push('/tmp/demo/added-late.keychain-db')
    return r
  }
  await signForThisMac(join(root, 'bin'), { exec: racing, dir })
  expect(list).toEqual(['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db', '/tmp/demo/added-early.keychain-db', '/tmp/demo/added-late.keychain-db'])
})

test('a signature that is not the expected one is an error', async () => {
  rule = 'designated => cdhash H"abcdef"'
  await expect(signForThisMac(join(root, 'bin'), { exec, dir })).rejects.toThrow('not the expected identifier')
  expect(kinds()).toContain('security delete-keychain')
})

test('parsing: the keychain list and the requirement', () => {
  expect(parseKeychains('    "/a b/c.keychain-db"\n    "/d.keychain-db"\n')).toEqual(['/a b/c.keychain-db', '/d.keychain-db'])
  expect(() => parseKeychains('    "/a.keychain-db"\nodd line\n')).toThrow('could not be read')
  expect(leafHashOf(rule)).toBe(SHA.toLowerCase())
  expect(leafHashOf('designated => cdhash H"ab"')).toBeNull()
})

test('signState: ours, ad hoc, another certificate', async () => {
  expect(await signState('/x', exec)).toEqual({ state: 'local', leaf: SHA.toLowerCase() })
  rule = 'designated => cdhash H"ab"'
  expect(await signState('/x', exec)).toEqual({ state: 'other', leaf: null })
  rule = 'designated => identifier "x" and certificate leaf = H"cd"'
  expect(await signState('/x', exec)).toEqual({ state: 'other', leaf: 'cd' })
  expect(await signState('/x', async () => out('', 1))).toEqual({ state: 'unknown' })
})

test('the default folder is under the seeyourai home (the test one here), never ~', () => {
  expect(signingDir({ SEEYOURAI_HOME: '/tmp/demo-home' })).toBe('/tmp/demo-home/signing')
  expect(signingDir()).toBe(join(process.env.SEEYOURAI_TEST_HOME!, 'signing'))
})

test('signInstalled signs a copy and renames it over the original', async () => {
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD', { mode: 0o755 })
  const signedPaths: string[] = []
  const stub: SignExec = async cmd => {
    if (cmd[1] === '--force') { signedPaths.push(cmd.at(-1)!); writeFileSync(cmd.at(-1)!, 'SIGNED') }
    return exec(cmd)
  }
  await signInstalled({ self, home: root, deps: { exec: stub } })
  expect(signedPaths).toHaveLength(1)
  expect(signedPaths[0]).not.toBe(self)
  expect(readFileSync(self, 'utf8')).toBe('SIGNED')
  expect(readdirSync(root).filter(f => f.includes('.sign-'))).toEqual([])
})

test('signInstalled: a failure leaves the original and no copy', async () => {
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD', { mode: 0o755 })
  codesignFails = true
  await expect(signInstalled({ self, home: root, deps: { exec } })).rejects.toThrow('signing failed')
  expect(readFileSync(self, 'utf8')).toBe('OLD')
  expect(readdirSync(root).some(f => f.includes('.sign-'))).toBe(false)
})

test('signing is on only when the owner said yes and the identity is here', async () => {
  await ensureSigningIdentity(dir, exec)
  expect(signingOn(root)).toBe(false) // an identity with no choice, or an odd one
  writeFileSync(join(root, 'computer-settings.json'), '{"macSigning":"true"}')
  expect(signingOn(root)).toBe(false)
  rmSync(dir, { recursive: true })
  writeSigningChoice(root, true)
  expect(signingOn(root)).toBe(false) // the choice alone makes nothing
  await ensureSigningIdentity(dir, exec)
  expect(signingOn(root)).toBe(true)
  writeSigningChoice(root, false)
  expect(signingOn(root)).toBe(false)
  expect(identityState(dir)).toBe('whole') // off deletes nothing
})

const signing = (over: Partial<SigningDeps> = {}) => {
  const said: string[] = []
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD', { mode: 0o755 })
  const d: SigningDeps = { home: root, platform: 'darwin', self, ownerCheck: async () => null, sign: { exec }, say: l => said.push(l), ...over }
  return { d, said, self }
}

test('seeyourai signing on, status, off; status never prints the key or password', async () => {
  const { d, said } = signing()
  expect(await runSigning(['status'], d)).toBe(0)
  expect(said.join('\n')).toContain('signing on this Mac: off')
  expect(identityState(dir)).toBe('none')
  expect(await runSigning(['on'], d)).toBe(0)
  expect(signingOn(root)).toBe(true)
  expect(said.join('\n')).toContain('seeyourai daemon restart')
  expect(said.join('\n')).toContain('one last time')
  said.length = 0
  expect(await runSigning([], d)).toBe(0)
  expect(said.join('\n')).toContain('signing on this Mac: on')
  expect(said.join('\n')).not.toContain(readFileSync(join(dir, 'p12-pass'), 'utf8').trim())
  expect(said.join('\n')).not.toContain('KEY')
  expect(await runSigning(['off'], d)).toBe(0)
  expect(signingOn(root)).toBe(false)
  expect(identityState(dir)).toBe('whole')
})

test('on and off are refused when the owner check says no; status is not asked', async () => {
  let asked = 0
  const { d, self } = signing({ ownerCheck: async () => { asked++; return 'Refusing: not the owner\n' } })
  expect(await runSigning(['on'], d)).toBe(1)
  expect(await runSigning(['off'], d)).toBe(1)
  expect(log).toEqual([])
  expect(readFileSync(self, 'utf8')).toBe('OLD')
  expect(existsSync(dir)).toBe(false)
  expect(await runSigning(['status'], d)).toBe(0)
  expect(asked).toBe(2)
})

test("an agent's session is refused by the real owner check, even with a terminal", async () => {
  const { d } = signing({ ownerCheck: ownerCheckAt(root, { isTTY: true, ask: async () => '', touchId: async () => true, env: { CLAUDECODE: '1' } }) })
  expect(await runSigning(['on'], d)).toBe(1)
  expect(existsSync(dir)).toBe(false)
})

test('on: a failed signing leaves it off, and no installed binary is refused', async () => {
  codesignFails = true
  const failed = signing()
  expect(await runSigning(['on'], failed.d)).toBe(1)
  expect(failed.said.join()).toContain('not turned on')
  expect(signingOn(root)).toBe(false)
  expect(readFileSync(failed.self, 'utf8')).toBe('OLD')
  expect(await runSigning(['on'], signing({ self: null }).d)).toBe(1)
  expect(await runSigning(['on'], signing({ platform: 'linux' }).d)).toBe(1)
  expect(await runSigning(['nonsense'], signing().d)).toBe(1)
})

test('doctor: nothing unless it is on', async () => {
  const base = { seeyouraiHome: root, port: 0, platform: 'darwin' as const, binary: '/tmp/demo/seeyourai', only: ['signing' as const], ollama: async () => ({ ok: false }) }
  const check = async (signing: Awaited<ReturnType<typeof signState>>) => (await machineChecks({ ...base, signing: async () => signing }))
  const ad = { state: 'other' as const, leaf: null }
  expect(await check(ad)).toEqual([])
  await ensureSigningIdentity(dir, exec)
  expect(await check(ad)).toEqual([]) // an identity, but never turned on
  writeSigningChoice(root, true)
  expect((await check({ state: 'local', leaf: SHA.toLowerCase() }))[0]!.state).toBe('ok')
  const c = (await check(ad))[0]!
  expect(c.state).toBe('warn')
  expect(c.fix?.command).toBe('seeyourai signing on')
  writeSigningChoice(root, false)
  expect(await check(ad)).toEqual([])
  rmSync(join(dir, 'cert.pem'))
  expect(await check(ad)).toEqual([])
  writeSigningChoice(root, true)
  const broken = (await check(ad))[0]!
  expect(broken.detail).toContain('incomplete')
  expect(broken.fix?.text).toContain('Delete')
  rmSync(dir, { recursive: true })
  expect((await check(ad))[0]!.detail).toContain('has no identity')
  expect(await machineChecks({ ...base, platform: 'linux' })).toEqual([])
})

test('security and openssl are called by absolute path, never from PATH', async () => {
  await signForThisMac(join(root, 'bin'), { exec, dir })
  expect(log.filter(c => c[1] !== 'version').every(c => c[0]!.startsWith('/usr/bin/'))).toBe(true)
})

test('an empty, unparseable or login-less keychain list stops before anything changes', async () => {
  for (const shown of ['', 'security: weird output\n', '    "/tmp/demo/other.keychain-db"\n', '    "/tmp/demo/login.keychain-db"\n    /tmp/demo/unquoted.keychain-db\n']) {
    log.length = 0
    const odd: SignExec = async cmd => (cmd[1] === 'list-keychains' && !cmd.includes('-s') ? out(shown) : exec(cmd))
    await expect(signForThisMac(join(root, 'bin'), { exec: odd, dir })).rejects.toThrow('not changing it')
    expect(log.some(c => c.includes('-s') && c[1] === 'list-keychains')).toBe(false)
    expect(kinds()).not.toContain('codesign --force')
  }
})

test('what a crash left is taken off the list and deleted, in the signing folder and in the old place', async () => {
  const old = join(root, 'seeyourai-sign-OLD1') // an earlier version used the system's temp folder
  const inDir = join(dir, 'seeyourai-sign-OLD2')
  const unlisted = join(dir, 'seeyourai-sign-OLD3')
  for (const d of [old, inDir, unlisted]) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'sign.keychain-db'), 'x') }
  for (const d of [old, inDir]) list.push(join(d, 'sign.keychain-db'))
  await signForThisMac(join(root, 'bin'), { exec, dir })
  for (const d of [old, inDir, unlisted]) expect(existsSync(d)).toBe(false)
  for (const d of [old, inDir]) expect(log.some(c => c[1] === 'delete-keychain' && c[2] === join(d, 'sign.keychain-db'))).toBe(true)
  expect(list).toEqual(['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db'])
})

test('the temporary keychain is in a private folder in the signing folder, also with a space in the path', async () => {
  const spaced = join(root, 'demo home', 'signing')
  let mode = 0
  const look: SignExec = async cmd => {
    if (cmd[1] === 'create-keychain') mode = statSync(join(cmd.at(-1)!, '..')).mode & 0o777
    return exec(cmd)
  }
  await signForThisMac(join(root, 'bin'), { exec: look, dir: spaced })
  const kc = log.find(c => c[1] === 'create-keychain')!.at(-1)!
  expect(kc.startsWith(join(realpathSync(spaced), 'seeyourai-sign-'))).toBe(true)
  expect(mode).toBe(0o700)
  expect(statSync(spaced).mode & 0o777).toBe(0o700)
  expect(log.filter(c => c[1] === 'list-keychains' && c.includes('-s'))[0]).toContain(kc) // one argument, space and all
  expect(list).toEqual(['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db'])
})

// Only a Mac makes keychains, and Linux refuses the lock file at such a path before that.
test.skipIf(process.platform !== 'darwin')('a path too long for a keychain is refused before a keychain is made', async () => {
  const long = join(root, ...Array.from({ length: 9 }, () => 'd'.repeat(100)), 'signing')
  await expect(signForThisMac(join(root, 'bin'), { exec, dir: long })).rejects.toThrow('too long for a keychain')
  expect(kinds()).not.toContain('security create-keychain')
  expect(log.some(c => c[1] === 'list-keychains' && c.includes('-s'))).toBe(false)
})

test("two seeyourai homes of one user sign one after the other: neither removes the other's keychain", async () => {
  // Never the real home's.
  expect(keychainLockPath().startsWith(`${process.env.SEEYOURAI_TEST_HOME!}/`)).toBe(true)
  const live = new Set<string>()
  let most = 0
  let held = true
  const slow: SignExec = async cmd => {
    if (cmd[1] === 'create-keychain') { live.add(cmd.at(-1)!); most = Math.max(most, live.size) }
    if (cmd[1] === 'delete-keychain') live.delete(cmd.at(-1)!)
    if (cmd[1] === '--force') { held &&= machineLockHeld(keychainLockPath()); await Bun.sleep(5) }
    return exec(cmd)
  }
  await Promise.all(['one', 'two'].map(h => signForThisMac(join(root, 'bin'), { exec: slow, dir: join(root, h, 'signing') })))
  expect(most).toBe(1)
  expect(held).toBe(true)
  expect(log.filter(c => c[1] === '--force')).toHaveLength(2)
  expect(list).toEqual(['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db'])
})

test('signInstalled: a signed copy that does not run, or says nothing sensible, is never put in place', async () => {
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD', { mode: 0o755 })
  const stub: SignExec = async cmd => {
    if (cmd[1] === '--force') writeFileSync(cmd.at(-1)!, 'SIGNED')
    return exec(cmd)
  }
  for (const [answer, why] of [[out('', 137, 'Killed'), 'running the signed copy failed'], [out('hello'), 'did not say its version']] as const) {
    version = () => answer
    await expect(signInstalled({ self, home: root, deps: { exec: stub } })).rejects.toThrow(why)
    expect(readFileSync(self, 'utf8')).toBe('OLD')
    expect(readdirSync(root).some(f => f.includes('.sign-'))).toBe(false)
  }
})

test('on: the installed binary is signed first, the choice written after', async () => {
  let chosenAtSigning: boolean | null = null
  const stub: SignExec = async cmd => {
    if (cmd[1] === '--force') { chosenAtSigning = signingChosen(root); writeFileSync(cmd.at(-1)!, 'SIGNED') }
    return exec(cmd)
  }
  const { d, self } = signing({ sign: { exec: stub } })
  expect(await runSigning(['on'], d)).toBe(0)
  expect(chosenAtSigning as boolean | null).toBe(false)
  expect(signingChosen(root)).toBe(true)
  expect(readFileSync(self, 'utf8')).toBe('SIGNED')
})

test('the owner check with no PIN, password, code: Touch ID is asked in plain words, and without it on and off are refused', async () => {
  const terminal = { isTTY: true, env: {}, ask: async () => '', wait: async () => {} }
  const none = signing({ ownerCheck: ownerCheckAt(root, terminal) })
  for (const sub of ['on', 'off']) expect(await runSigning([sub], none.d)).toBe(1)
  expect(none.said.join()).toContain('Set a PIN or password first')
  expect(existsSync(dir)).toBe(false)
  const asked: string[] = []
  const touch = (yes: boolean) => signing({ ownerCheck: ownerCheckAt(root, { ...terminal, touchId: async what => { asked.push(what); return yes } }) }).d
  expect(await runSigning(['on'], touch(false))).toBe(1)
  expect(signingChosen(root)).toBe(false)
  expect(await runSigning(['on'], touch(true))).toBe(0)
  expect(await runSigning(['off'], touch(true))).toBe(0)
  expect(asked[0]).toContain('sign seeyourai on this Mac')
  expect(asked[2]).toContain('stop signing')
})

test('a missing cert or password is reported, never silently replaced', async () => {
  await ensureSigningIdentity(dir, exec)
  rmSync(join(dir, 'cert.pem'))
  log.length = 0
  await expect(ensureSigningIdentity(dir, exec)).rejects.toThrow('incomplete (no cert.pem)')
  expect(log).toEqual([])
  await expect(signForThisMac(join(root, 'bin'), { exec, dir })).rejects.toThrow('incomplete')
  expect(kinds()).not.toContain('security create-keychain')
  writeFileSync(join(dir, 'cert.pem'), 'CERT')
  rmSync(join(dir, 'p12-pass'))
  await expect(ensureSigningIdentity(dir, exec)).rejects.toThrow('incomplete (no p12-pass)')
})

test('two first runs at once make one identity', async () => {
  const [a, b] = await Promise.all([ensureSigningIdentity(dir, exec), ensureSigningIdentity(dir, exec)])
  expect(a).toBe(b)
  expect(log.filter(c => c[1] === 'req')).toHaveLength(1)
})

test('signInstalled keeps the exec bit and takes the update lock', async () => {
  const home = join(root, 'home')
  mkdirSync(home)
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD')
  chmodSync(self, 0o755)
  const stub: SignExec = async cmd => {
    if (cmd[1] === '--force') writeFileSync(cmd.at(-1)!, 'SIGNED', { mode: 0o644 })
    return exec(cmd)
  }
  await signInstalled({ self, home, deps: { exec: stub } })
  expect(statSync(self).mode & 0o777).toBe(0o755)
  // While an update holds the lock, nothing is signed.
  const held = takeUpdateLocks(home, self, lockHolderMe('update-run'))
  expect(held.ok).toBe(true)
  log.length = 0
  await expect(signInstalled({ self, home, deps: { exec } })).rejects.toThrow('an update is running')
  expect(log).toEqual([])
  if (held.ok) held.release()
})

test('internal sign-for-mac (install.sh) does nothing, and says nothing, unless signing is on', async () => {
  const file = join(root, 'download')
  writeFileSync(file, 'AS DOWNLOADED')
  const run = () => Bun.spawnSync([process.execPath, 'src/cli.ts', 'internal', 'sign-for-mac', file], { cwd: join(import.meta.dir, '..'), env: { ...process.env, SEEYOURAI_HOME: root }, stdout: 'pipe', stderr: 'pipe' })
  const nothing = () => {
    const r = run()
    expect([r.exitCode, r.stdout.toString(), r.stderr.toString()]).toEqual([0, '', ''])
    expect(readFileSync(file, 'utf8')).toBe('AS DOWNLOADED')
  }
  nothing() // no identity
  await ensureSigningIdentity(dir, exec)
  nothing() // an identity, but never turned on
  writeSigningChoice(root, false)
  nothing() // turned off
})
