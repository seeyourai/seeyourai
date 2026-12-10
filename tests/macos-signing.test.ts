// The Mac's own code identity. `security` and `codesign` are NEVER run here: every command goes to a stub
// (`security list-keychains -d user` writes the real user's preferences even under a fake HOME).

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureSigningIdentity, leafHashOf, parseKeychains, signForThisMac, signState, signingDir, SIGN_IDENTIFIER, type SignExec } from '../src/lib/system/macos-signing.ts'
import { runSignForMac, SIGNED_SAYS } from '../src/commands/sign-for-mac.ts'
import { machineChecks } from '../src/commands/machine-check.ts'

const SHA = 'AB'.repeat(20)
const FP = `SHA1 Fingerprint=${SHA.match(/../g)!.join(':')}`
let root: string
let dir: string
let log: string[][]
let list: string[]
let codesignFails: boolean
let rule: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sya-signing-'))
  dir = join(root, 'signing')
  log = []
  list = ['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db']
  codesignFails = false
  rule = `designated => identifier "${SIGN_IDENTIFIER}" and certificate leaf = H"${SHA.toLowerCase()}"`
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const out = (stdout = '', code = 0, stderr = '') => ({ code, stdout, stderr })
const listing = () => list.map(k => `    "${k}"`).join('\n')

const exec: SignExec = async cmd => {
  log.push(cmd)
  const [bin, a] = cmd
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
const kinds = () => log.map(c => (c[0] === '/usr/bin/security' ? `security ${c[1]}` : c[0] === '/usr/bin/openssl' ? `openssl ${c[1]}` : `codesign ${c[1]}`))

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
  expect((await signForThisMac(join(root, 'bin'), { exec, dir, tmp: root })).leaf).toBe(SHA.toLowerCase())
  expect(kinds().filter(k => !k.startsWith('openssl'))).toEqual([
    'security list-keychains', 'security create-keychain', 'security unlock-keychain', 'security import', 'security set-key-partition-list',
    'security list-keychains', 'codesign --force',
    'security list-keychains', 'security list-keychains', 'security delete-keychain', 'codesign -d',
  ])
  const sign = log.find(c => c[1] === '--force')!
  expect(sign).toEqual(['/usr/bin/codesign', '--force', '--sign', SHA, '-i', SIGN_IDENTIFIER, join(root, 'bin')])
  expect(sign).not.toContain('--options')
  expect(list).toEqual(before)
  expect(readdirSync(root).filter(f => f.startsWith('seeyourai-sign-'))).toEqual([])
  const imp = log.find(c => c[1] === 'import')!
  expect(imp).toContain('/usr/bin/codesign')
  expect(log.find(c => c[1] === 'set-key-partition-list')).toContain('apple-tool:,apple:,codesign:')
})

test('when codesign fails, the keychain is still removed, and only ours', async () => {
  codesignFails = true
  const before = [...list]
  await expect(signForThisMac(join(root, 'bin'), { exec, dir, tmp: root })).rejects.toThrow('signing failed')
  expect(kinds()).toContain('security delete-keychain')
  expect(list).toEqual(before)
  expect(readdirSync(root).filter(f => f.startsWith('seeyourai-sign-'))).toEqual([])
})

test('a keychain someone else added meanwhile stays on the list', async () => {
  const racing: SignExec = async cmd => {
    const r = await exec(cmd)
    if (cmd[1] === '--force') list.push('/tmp/demo/added-by-someone.keychain-db')
    return r
  }
  await signForThisMac(join(root, 'bin'), { exec: racing, dir, tmp: root })
  expect(list).toEqual(['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db', '/tmp/demo/added-by-someone.keychain-db'])
})

test('a signature that is not the expected one is an error', async () => {
  rule = 'designated => cdhash H"abcdef"'
  await expect(signForThisMac(join(root, 'bin'), { exec, dir, tmp: root })).rejects.toThrow('not the expected identifier')
  expect(kinds()).toContain('security delete-keychain')
})

test('parsing: the keychain list and the requirement', () => {
  expect(parseKeychains('    "/a b/c.keychain-db"\n    "/d.keychain-db"\n')).toEqual(['/a b/c.keychain-db', '/d.keychain-db'])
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

test('sign-for-mac: not a Mac is a no-op; never the running file', async () => {
  const said: string[] = []
  expect(await runSignForMac({ file: join(root, 'bin'), platform: 'linux', deps: { exec, dir }, say: l => said.push(l) })).toBe(0)
  expect(log).toEqual([])
  expect(await runSignForMac({ file: join(root, 'self'), self: join(root, 'self'), platform: 'darwin', deps: { exec, dir }, say: l => said.push(l) })).toBe(1)
  expect(said.join('\n')).toContain('running binary')
  expect(log).toEqual([])
})

test('sign-for-mac --installed signs a copy and renames it over the original', async () => {
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD', { mode: 0o755 })
  const signedPaths: string[] = []
  const stub: SignExec = async cmd => {
    if (cmd[1] === '--force') { signedPaths.push(cmd.at(-1)!); writeFileSync(cmd.at(-1)!, 'SIGNED') }
    return exec(cmd)
  }
  const said: string[] = []
  expect(await runSignForMac({ installed: true, self, platform: 'darwin', deps: { exec: stub, dir, tmp: root }, say: l => said.push(l) })).toBe(0)
  expect(signedPaths).toHaveLength(1)
  expect(signedPaths[0]).not.toBe(self)
  expect(readFileSync(self, 'utf8')).toBe('SIGNED')
  expect(said).toEqual([SIGNED_SAYS])
  expect(readdirSync(root).filter(f => f.includes('.sign.'))).toEqual([])
})

test('sign-for-mac --installed: a failure leaves the original and no copy', async () => {
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD', { mode: 0o755 })
  codesignFails = true
  expect(await runSignForMac({ installed: true, self, platform: 'darwin', deps: { exec, dir, tmp: root }, say: () => {} })).toBe(1)
  expect(readFileSync(self, 'utf8')).toBe('OLD')
  expect(readdirSync(root).some(f => f.includes('.sign-'))).toBe(false)
})

test('doctor: says which signature the binary has, and what to run', async () => {
  const base = { seeyouraiHome: root, port: 0, platform: 'darwin' as const, binary: '/tmp/demo/seeyourai', signingDir: dir, only: ['signing' as const], ollama: async () => ({ ok: false }) }
  const check = async (signing: Awaited<ReturnType<typeof signState>>) => (await machineChecks({ ...base, signing: async () => signing }))[0]!
  // ad hoc
  let c = await check({ state: 'other', leaf: null })
  expect(c.state).toBe('warn')
  expect(c.fix?.command).toBe('seeyourai internal sign-for-mac --installed')
  // ours, identity present
  await ensureSigningIdentity(dir, exec)
  c = await check({ state: 'local', leaf: SHA.toLowerCase() })
  expect(c.state).toBe('ok')
  // ours, but the folder is gone
  rmSync(dir, { recursive: true })
  c = await check({ state: 'local', leaf: SHA.toLowerCase() })
  expect(c.state).toBe('warn')
  expect(c.detail).toContain('no longer in')
  // some certificate's leaf, and no folder: a lost identity
  c = await check({ state: 'other', leaf: 'cd' })
  expect(c.detail).toContain('is missing')
  expect(c.detail).toContain('one more round of privacy prompts')
  // not asked on Linux
  expect(await machineChecks({ ...base, platform: 'linux', signing: async () => ({ state: 'unknown' }) })).toEqual([])
})

test('security and openssl are called by absolute path, never from PATH', async () => {
  await signForThisMac(join(root, 'bin'), { exec, dir, tmp: root })
  expect(log.every(c => c[0]!.startsWith('/usr/bin/'))).toBe(true)
})

test('an empty, unparseable or login-less keychain list stops before anything changes', async () => {
  for (const shown of ['', 'security: weird output\n', '    "/tmp/demo/other.keychain-db"\n']) {
    log.length = 0
    const odd: SignExec = async cmd => (cmd[1] === 'list-keychains' && !cmd.includes('-s') ? out(shown) : exec(cmd))
    await expect(signForThisMac(join(root, 'bin'), { exec: odd, dir, tmp: root })).rejects.toThrow('no login keychain')
    expect(log.some(c => c.includes('-s') && c[1] === 'list-keychains')).toBe(false)
    expect(kinds()).not.toContain('codesign --force')
  }
})

test('a keychain a crash left on the list is taken off, and its folder deleted', async () => {
  const old = join(root, 'seeyourai-sign-OLD1')
  mkdirSync(old)
  writeFileSync(join(old, 'sign.keychain-db'), 'x')
  list.push(join(old, 'sign.keychain-db'))
  const before = ['/tmp/demo/login.keychain-db', '/tmp/demo/other.keychain-db']
  await signForThisMac(join(root, 'bin'), { exec, dir, tmp: root })
  expect(existsSync(old)).toBe(false)
  expect(log.some(c => c[1] === 'delete-keychain' && c[2] === join(old, 'sign.keychain-db'))).toBe(true)
  expect(list).toEqual(before)
})

test('a missing cert or password is reported, never silently replaced', async () => {
  await ensureSigningIdentity(dir, exec)
  rmSync(join(dir, 'cert.pem'))
  log.length = 0
  await expect(ensureSigningIdentity(dir, exec)).rejects.toThrow('incomplete (no cert.pem)')
  expect(log).toEqual([])
  await expect(signForThisMac(join(root, 'bin'), { exec, dir, tmp: root })).rejects.toThrow('incomplete')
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

test('--installed keeps the exec bit and takes the update lock', async () => {
  const home = join(root, 'home')
  mkdirSync(home)
  const self = join(root, 'seeyourai')
  writeFileSync(self, 'OLD')
  chmodSync(self, 0o755)
  const stub: SignExec = async cmd => {
    if (cmd[1] === '--force') writeFileSync(cmd.at(-1)!, 'SIGNED', { mode: 0o644 })
    return exec(cmd)
  }
  expect(await runSignForMac({ installed: true, self, home, platform: 'darwin', deps: { exec: stub, dir, tmp: root }, say: () => {} })).toBe(0)
  expect(statSync(self).mode & 0o777).toBe(0o755)
  expect(readdirSync(root).filter(f => f.includes('.sign-'))).toEqual([])
  // While an update holds the lock, nothing is signed.
  const { takeUpdateLocks, lockHolderMe } = await import('../src/commands/update-lock.ts')
  const held = takeUpdateLocks(home, self, lockHolderMe('update-run'))
  expect(held.ok).toBe(true)
  log.length = 0
  const said: string[] = []
  expect(await runSignForMac({ installed: true, self, home, platform: 'darwin', deps: { exec, dir, tmp: root }, say: l => said.push(l) })).toBe(1)
  expect(said.join()).toContain('an update is running')
  expect(log).toEqual([])
  if (held.ok) held.release()
})
