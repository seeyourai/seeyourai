// A sign-in reset (auth.json and auth.enforced moved away) keeps the computer's profile. Invented data only.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessProfile, authDir, enforceMarkerPath, loadAuth, profileMarkerPath, readProfileMarker, saveAuth, signInMode, syncProfileMarker } from '../src/lib/access/auth-store.ts'
import { resetNote, settleAccessProfile } from '../src/lib/access/access-profile.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'

const dirs: string[] = []
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })
const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'syai-reset-')); dirs.push(d); return d }

/** The documented reset: stop, move auth.json and the marker away. The rest of auth/ (short-signin list, lock) stays. */
async function reset(home: string) {
  await rename(join(authDir(home), 'auth.json'), join(home, 'old-auth.json'))
  await rm(enforceMarkerPath(authDir(home)), { force: true })
}

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

async function startAndStop(home: string) {
  const prev = process.env.SEEYOURAI_TLS_PORT
  process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
  const origErr = console.error
  console.error = () => {}
  try {
    const s = await startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, peerAccess: { trustLoopback: true }, ownerName: null,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      loginOnly: { cidrs: [], invalid: [] }, freshInstallProfile: 'locked',
    })
    await s.stop()
  } finally {
    console.error = origErr
    if (prev === undefined) delete process.env.SEEYOURAI_TLS_PORT; else process.env.SEEYOURAI_TLS_PORT = prev
  }
}

describe('a reset keeps the profile', () => {
  test('a computer with agents on Home stays Home, secrets are cleared', async () => {
    const home = await tmp()
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), 'BOT_DIR=/nonexistent\n')
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'home', pinHash: 'x' })
    await reset(home)
    const r = await settleAccessProfile(home, 'locked')
    expect(r).toEqual({ profile: 'home', decided: true, kept: true })
    const s = await loadAuth(authDir(home))
    expect([accessProfile(s), s.pinHash, signInMode(s)]).toEqual(['home', null, 'off'])
  })

  test('Home is kept even when nothing else says the computer was used', async () => {
    const home = await tmp()
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'home' })
    await reset(home)
    expect((await settleAccessProfile(home, 'locked')).profile).toBe('home')
  })

  test('Locked is kept too', async () => {
    const home = await tmp()
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'locked' })
    await reset(home)
    expect(await settleAccessProfile(home, 'locked')).toEqual({ profile: 'locked', decided: true, kept: true })
  })

  test('a fresh install is decided as before', async () => {
    const home = await tmp()
    expect(await settleAccessProfile(home, 'locked')).toEqual({ profile: 'locked', decided: true })
  })

  test('the note says what was kept and cleared', () => {
    const t = resetNote('home')
    expect(t).toContain('KEPT')
    expect(t).toContain('Home')
    expect(t).toContain('CLEARED')
    expect(t).toContain('PIN')
  })

  test('Locked, reset while auth/ still holds the short sign-in list, comes back Locked with HTTPS-only', async () => {
    const home = await tmp()
    await mkdir(join(home, 'bots'), { recursive: true })
    await settleAccessProfile(home, 'locked')
    await reset(home)
    const r = await settleAccessProfile(home, 'locked')
    expect(r).toEqual({ profile: 'locked', decided: true, kept: true })
    const s = await loadAuth(authDir(home))
    expect([accessProfile(s), s.httpsOnly, signInMode(s)]).toEqual(['locked', true, 'on'])
  })

  needs('listen').test('an existing Locked install with no profile record: daemon start writes it, a reset then stays Locked', async () => {
    const home = await tmp()
    await mkdir(join(home, 'bots'), { recursive: true })
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'locked' })
    await rm(profileMarkerPath(authDir(home)), { force: true }) // an install from before the record existed
    expect(await readProfileMarker(authDir(home))).toBeNull()
    await startAndStop(home)
    expect(await readProfileMarker(authDir(home))).toBe('locked')
    await reset(home)
    expect((await settleAccessProfile(home, 'locked')).profile).toBe('locked')
  })

  test('the record is brought in line when it differs from the file', async () => {
    const home = await tmp()
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'locked' })
    await Bun.write(profileMarkerPath(authDir(home)), 'home\n')
    await syncProfileMarker(authDir(home), await loadAuth(authDir(home)))
    expect(await readProfileMarker(authDir(home))).toBe('locked')
  })

  test('the record never reads looser than the file: Home to Locked writes the record first', async () => {
    const home = await tmp()
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'home' })
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'locked' })
    expect(await readProfileMarker(authDir(home))).toBe('locked')
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), profile: 'home' })
    expect(await readProfileMarker(authDir(home))).toBe('home')
  })

  test('the note is accurate per profile', () => {
    expect(resetNote('home')).toContain('no sign-in is required')
    expect(resetNote('locked')).toContain('every device signs in')
    expect(resetNote('home')).toContain('listed computers')
  })
})
