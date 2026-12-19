import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GROK_JOB_PROFILE, grokDenyEntries, grokHomeFiles, grokSandboxToml, makeGrokHome, realGrokDirs, removeGrokHome } from '../src/lib/jobs/grok-home.ts'

const made: string[] = []
const temp = async () => { const d = await realpath(await mkdtemp(join(tmpdir(), 'grok-home-'))); made.push(d); return d }
afterAll(async () => { for (const d of made) await rm(d, { recursive: true, force: true }) })

describe('grok job home', () => {
  test('sandbox.toml extends workspace and denies exactly the given absolute paths', () => {
    const toml = grokSandboxToml(['/u/.ssh', '/u/.grok', '/u/.ssh'])
    expect(toml).toContain(`[profiles.${GROK_JOB_PROFILE}]`)
    expect(toml).toContain('extends = "workspace"')
    expect(toml.match(/"\/u\/\.ssh"/g)?.length).toBe(1)
    expect(toml).toContain('"/u/.grok"')
    expect(() => grokSandboxToml(['relative'])).toThrow()
    expect(() => grokSandboxToml(['/a/**/*.pem'])).toThrow()
    expect(() => grokSandboxToml(['/a\n"]'])).toThrow()
  })

  test('realGrokDirs lists the default folder and a moved GROK_HOME', () => {
    expect(realGrokDirs({ userHome: '/u' })).toEqual(['/u/.grok'])
    expect(realGrokDirs({ userHome: '/u', grokHome: '/x/g' })).toEqual(['/u/.grok', '/x/g'])
  })

  test('made with only the sign-in copy and the profile; removed after', async () => {
    const t = await temp()
    const src = join(t, 'src-auth.json')
    await writeFile(src, '{"k":1}')
    const gh = await makeGrokHome({ root: join(t, 'jobs'), id: 'j-abc123', authSource: src, deny: ['/u/.ssh'] })
    expect(gh.signedIn).toBe(true)
    expect(gh.dir).toBe(join(t, 'jobs', 'j-abc123.grok'))
    expect(await grokHomeFiles(gh.dir)).toEqual(['auth.json', 'sandbox.toml'])
    expect((await stat(join(gh.dir, 'auth.json'))).mode & 0o777).toBe(0o600)
    expect((await stat(gh.dir)).mode & 0o777).toBe(0o700)
    expect(await removeGrokHome(join(t, 'jobs'), 'j-abc123')).toEqual({ removed: true })
    expect(await readdir(join(t, 'jobs'))).toEqual([])
    expect(await removeGrokHome(join(t, 'jobs'), 'j-abc123')).toEqual({ removed: true })
  })

  test('no sign-in to copy: only the profile; a link or an oversize file is not copied', async () => {
    const t = await temp()
    const gh = await makeGrokHome({ root: join(t, 'r'), id: 'j-one111', authSource: join(t, 'missing'), deny: [] })
    expect(gh).toMatchObject({ signedIn: false })
    expect(await grokHomeFiles(gh.dir)).toEqual(['sandbox.toml'])
    const real = join(t, 'real.json'); await writeFile(real, '{}')
    await symlink(real, join(t, 'link.json'))
    const g2 = await makeGrokHome({ root: join(t, 'r'), id: 'j-two222', authSource: join(t, 'link.json'), deny: [] })
    expect(g2.signedIn).toBe(false)
    await writeFile(join(t, 'big.json'), 'x'.repeat(300 * 1024))
    const g3 = await makeGrokHome({ root: join(t, 'r'), id: 'j-thr333', authSource: join(t, 'big.json'), deny: [] })
    expect(g3.signedIn).toBe(false)
  })

  test('a bad path leaves nothing behind; a second make for one id is refused', async () => {
    const t = await temp()
    await expect(makeGrokHome({ root: join(t, 'r'), id: 'j-bad111', authSource: join(t, 'x'), deny: ['rel'] })).rejects.toThrow()
    expect(await readdir(join(t, 'r'))).toEqual([])
    await makeGrokHome({ root: join(t, 'r'), id: 'j-dup111', authSource: join(t, 'x'), deny: [] })
    await expect(makeGrokHome({ root: join(t, 'r'), id: 'j-dup111', authSource: join(t, 'x'), deny: [] })).rejects.toThrow()
    await expect(makeGrokHome({ root: join(t, 'r'), id: '../evil', authSource: join(t, 'x'), deny: [] })).rejects.toThrow()
  })

  test('removal refuses a link in its place and never follows it', async () => {
    const t = await temp()
    await mkdir(join(t, 'r'), { recursive: true }); await mkdir(join(t, 'precious'))
    await writeFile(join(t, 'precious', 'keep'), 'x')
    await symlink(join(t, 'precious'), join(t, 'r', 'j-xxx111.grok'))
    const r = await removeGrokHome(join(t, 'r'), 'j-xxx111')
    expect(r.removed).toBe(false)
    expect(await readdir(join(t, 'precious'))).toEqual(['keep'])
  })

  test('real Grok folder: each entry denied except the one holding the grok program; the usual ones always', async () => {
    const t = await temp()
    const g = join(t, '.grok')
    await mkdir(join(g, 'downloads', 'v1'), { recursive: true }); await mkdir(join(g, 'hooks'))
    await writeFile(join(g, 'downloads', 'v1', 'grok'), '#!/bin/sh\n'); await writeFile(join(g, 'config.toml'), '')
    await mkdir(join(t, 'bin')); await symlink(join(g, 'downloads', 'v1', 'grok'), join(t, 'bin', 'grok'))
    const d = await grokDenyEntries({ dirs: [g], binary: join(t, 'bin', 'grok') })
    expect(d).toEqual(expect.arrayContaining([join(g, 'hooks'), join(g, 'config.toml'), join(g, 'auth.json'), join(g, 'sessions'), join(g, 'logs'), join(g, 'memory')]))
    expect(d).not.toContain(join(g, 'downloads'))
    expect(d).not.toContain(g)
    // A folder that is not there yet still gets the always-denied names.
    expect(await grokDenyEntries({ dirs: [join(t, 'none')] })).toContain(join(t, 'none', 'auth.json'))
  })
})
