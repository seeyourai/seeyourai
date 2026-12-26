// The brain sync never commits a new secret. Every token here is made up and built from parts at run time,
// so no file in the repo holds anything a secret scanner would stop at.
import { test, expect, describe, afterAll, setDefaultTimeout } from 'bun:test'
import { chmod, lstat, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { makeLogger } from '../src/lib/core/log.ts'
import { jwts, openAiKeys, sureSecretKinds } from '../src/lib/core/mask-secrets.ts'
import { mayRepeat } from '../src/lib/core/told-marker.ts'
import { formatHeld, type Held, whyHeldByName } from '../src/brain/brain-guard.ts'
import { noteEdits, secretWaits, tellSecrets } from '../src/brain/secret-told.ts'
import { secretByName, secretByNameInWork, secretInText, secretsInWork } from '../src/brain/secret-files.ts'
import { autosync, autosyncIfDue, computeGuard, currentHeld, watchdogSyncRepo, type SyncRun } from '../src/brain/sync.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'

// Real git repos and many git calls a test: more than the 5 s default on a busy computer.
setDefaultTimeout(30_000)

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const BODY = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
const GITHUB = ['gh', 'p_', BODY].join('')
const AWS = ['AK', 'IA', 'ABCDEFGH12345678'].join('')
const keyBlock = (sep: string) => ['-----BEGIN ', 'OPENSSH PRIVATE', ' KEY-----', sep, BODY, sep, '-----END'].join('')

describe('secret names', () => {
  test('env files, keys, browser databases and sign-in files', () => {
    for (const f of ['.env', 'a/.env.local', 'x.pem', 'x.p12', 'x.pfx', 'tls/x.key', 'id_rsa', '.ssh/id_ed25519', 'id_ed25519_sk', 'id_rsa.bak',
      'prod.env', 'a/helperbot.env', 'profile/Default/Cookies', 'profile/Default/Login Data', 'cookies.sqlite-wal', 'key4.db', 'auth/auth.json', 'auth-backup/apps.json', 'short-signin.json', '.credentials.json']) {
      expect([f, secretByName(f) !== null]).toEqual([f, true])
      expect([f, whyHeldByName(f) !== null]).toEqual([f, true])
    }
  })
  test('samples, public keys and ordinary notes are not', () => {
    for (const f of ['.env.example', '.env.sample', 'a/.env.template', 'example.env', 'helperbot.sample.env', 'helperbot.env.template', 'template.env', 'id_rsa.pub', 'x.pub', 'environment.md', 'memory/id_rsa-rotation.md', 'cookies.md', 'apps.json', 'shop/apps.json', 'auth.md', 'history/attachments/a.pem']) {
      expect([f, whyHeldByName(f)]).toEqual([f, null])
    }
  })
})

describe('secret contents: only the sure ones', () => {
  test('a brain may hold a .npmrc or .envrc; work nobody looked at may not', () => {
    for (const n of ['.npmrc', 'a/.netrc', '.git-credentials', '.envrc', '.aws/credentials']) expect([n, secretByName(n), secretByNameInWork(n)]).toEqual([n, null, 'sign-in file'])
    for (const n of ['npmrc.md', 'credentials', 'notes/envrc']) expect(secretByNameInWork(n)).toBeNull()
    expect(secretByNameInWork('.env')).toBe('env file')
  })
  test('provider tokens and key blocks, plain or inside JSON', () => {
    expect(sureSecretKinds(`t ${GITHUB}`)).toEqual(['GitHub token'])
    expect(sureSecretKinds(AWS)).toEqual(['AWS key'])
    expect(sureSecretKinds(['sk', '-ant-', BODY].join(''))).toEqual(['Anthropic key'])
    expect(sureSecretKinds(['sk', '-proj-', BODY].join(''))).toEqual(['OpenAI key'])
    expect(sureSecretKinds(keyBlock('\n'))).toEqual(['private key'])
    expect(sureSecretKinds(JSON.stringify({ k: keyBlock('\n') }))).toEqual(['private key'])
  })
  test('guesses, placeholders and prose are left alone', () => {
    for (const s of [`password = ${BODY}`, `api_key: ${BODY}`, BODY + BODY, ['gh', 'p_', 'x'.repeat(36)].join(''),
      'sk-learn-pipeline-notes-for-the-2nd-draft', 'gho_ and ghs_ tokens, 2 kinds', 'xai-grok-4-fast-reasoning-2026', 'AIza is how 1 kind of key starts', '1234567:some-long-slug-of-words-and-numbers-1', `a key starts with ${['-----BEGIN ', 'PRIVATE KEY-----'].join('')} on its own line`]) {
      expect([s, sureSecretKinds(s)]).toEqual([s, []])
    }
  })
  test('a Google web key is public by design: a brain may hold one, work nobody looked at may not', () => {
    const key = ['AI', 'za', 'A1b2-'.repeat(7)].join('')
    expect(sureSecretKinds(`apiKey ${key}`)).toEqual([])
    expect(secretInText(`apiKey ${key}`)).toBeNull()
    expect([...secretsInWork(`apiKey ${key}`)]).toEqual([{ kind: 'Google API key', value: key }])
  })
})

async function git(dir: string, ...args: string[]): Promise<string> {
  const r = await execCapture(['git', '-C', dir, ...args])
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

async function put(root: string, rel: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, rel)), { recursive: true })
  await writeFile(join(root, rel), text)
}

/** A brain repo with a bare origin. `agent` = the agent's folder inside it ('' = the repo root). */
async function setup(agent = '') {
  const root = await mkdtemp(join(tmpdir(), 'syai-secrets-'))
  temps.push(root)
  const origin = join(root, 'origin.git')
  const brain = join(root, 'brain')
  await execCapture(['git', 'init', '--bare', '-b', 'main', origin])
  await execCapture(['git', 'init', '-b', 'main', brain])
  await git(brain, 'config', 'user.email', 'helperbot@example.com')
  await git(brain, 'config', 'user.name', 'helperbot')
  await git(brain, 'remote', 'add', 'origin', origin)
  const botDir = join(brain, agent)
  await put(brain, '.gitignore', '.watchdog/\n')
  await put(botDir, 'README.md', 'x\n')
  if (agent) await put(brain, 'shared/README.md', 'x\n')
  const commitAll = async () => { await git(brain, 'add', '-A'); await git(brain, 'commit', '-qm', 'init') }
  await commitAll()
  await git(brain, 'push', '-q', 'origin', 'main')
  const told: string[] = []
  const stateDir = join(botDir, '.watchdog')
  await mkdir(stateDir, { recursive: true })
  const ctx: SyncRun = {
    ...makeTestCtx('helperbot', { botDir, stateDir, gitSync: 'on', seeyouraiHome: root }),
    notice: { notify: async m => { told.push(m); return true }, hostName: async () => 'demo-host', identity: (b, h) => `${b}@${h}` },
  }
  const log = makeLogger(join(root, 'log.txt'))
  const sync = () => autosync(ctx, log)
  const pushed = async () => (await git(origin, 'ls-tree', '-r', '--name-only', 'main')).split('\n')
  return { brain, botDir, ctx, told, sync, pushed, commitAll, logText: () => readFile(join(root, 'log.txt'), 'utf8') }
}

describe('the sync', () => {
  test('new secrets are held by name and content; the message names the kind, never the value', async () => {
    const t = await setup()
    await put(t.botDir, '.env', `TOKEN=${GITHUB}\n`)
    await put(t.botDir, '.env.example', 'TOKEN=\n')
    await put(t.botDir, 'memory/note.md', `the token is ${GITHUB}\n`)
    await put(t.botDir, 'memory/ok.md', 'fine\n')
    await symlink('note.md', join(t.botDir, 'memory', 'link.md'))
    await t.sync()
    const files = await t.pushed()
    expect(files).toContain('memory/ok.md')
    expect(files).toContain('.env.example')
    expect(files).toContain('memory/link.md')
    expect(files).not.toContain('.env')
    expect(files).not.toContain('memory/note.md')
    expect((await lstat(join(t.botDir, '.env'))).isFile()).toBe(true)
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('.env (env file)')
    expect(t.told[0]).toContain('memory/note.md (GitHub token)')
    const everything = [t.told.join(), await t.logText(), formatHeld(await currentHeld(t.ctx)), await readFile(join(t.ctx.stateDir, 'BRAIN_HELD'), 'utf8')].join()
    expect(everything).toContain('holds a secret: GitHub token')
    expect(everything).not.toContain(BODY)
  })

  test('.brain-allow lets a false alarm through', async () => {
    const t = await setup()
    await put(t.botDir, '.brain-allow', 'memory/note.md\n*.pem\n')
    await put(t.botDir, 'memory/note.md', GITHUB)
    await put(t.botDir, 'public.pem', 'a public certificate')
    await t.sync()
    expect(await t.pushed()).toEqual(expect.arrayContaining(['memory/note.md', 'public.pem']))
    expect(t.told).toEqual([])
  })

  test('a new secret that is already staged is taken out of the index, and stays on disk', async () => {
    const t = await setup()
    await put(t.botDir, '.env', 'A=1\n')
    await put(t.botDir, 'memory/note.md', GITHUB)
    await git(t.brain, 'add', '-A')
    await put(t.botDir, 'ok.md', 'fine\n')
    await t.sync()
    const files = await t.pushed()
    expect(files).toContain('ok.md')
    expect(files).not.toContain('.env')
    expect(files).not.toContain('memory/note.md')
    expect(await git(t.brain, 'diff', '--cached', '--name-only')).toBe('')
    expect(await readFile(join(t.botDir, 'memory/note.md'), 'utf8')).toBe(GITHUB)
    await t.sync()
    expect(t.told).toHaveLength(1)
  })

  test('an edit to a tracked file is committed, with one loud warning for the secret it adds', async () => {
    const t = await setup()
    await put(t.botDir, '.env', 'A=1\n')
    await put(t.botDir, 'memory/note.md', 'one\n')
    await t.commitAll()
    await put(t.botDir, '.env', 'A=2\n')
    await put(t.botDir, 'memory/note.md', `one\n${AWS}\n`)
    await t.sync()
    expect(await git(t.brain, 'status', '--porcelain')).toBe('')
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('memory/note.md (AWS key)')
    expect(t.told[0]).not.toContain(AWS)
    expect(await t.pushed()).toContain('.env')
    // A later edit that adds nothing secret says nothing, though the old one is still in the file.
    await put(t.botDir, 'memory/note.md', `one\n${AWS}\ntwo\n`)
    await t.sync()
    expect(t.told).toHaveLength(1)
  })

  test('the shared folder and the brain-root files get the same checks', async () => {
    const t = await setup('agents/helperbot')
    await put(t.brain, 'shared/.env', 'A=1\n')
    await put(t.brain, 'shared/memory/note.md', GITHUB)
    await put(t.brain, 'shared/pic.png', 'png')
    await put(t.brain, 'about-you.md', keyBlock('\n'))
    await put(t.brain, 'shared/memory/ok.md', 'fine\n')
    await t.sync()
    const files = await t.pushed()
    expect(files).toContain('shared/memory/ok.md')
    for (const f of ['shared/.env', 'shared/memory/note.md', 'shared/pic.png', 'about-you.md']) expect(files).not.toContain(f)
    expect((await currentHeld(t.ctx)).map(h => h.path).sort()).toEqual(['about-you.md', 'shared/.env', 'shared/memory/note.md', 'shared/pic.png'])
    await put(t.botDir, '.brain-allow', 'shared/pic.png\n')
    await t.sync()
    expect(await t.pushed()).toContain('shared/pic.png')
  })

  test('a tracked shared file that moves is a move, secret name or not', async () => {
    const t = await setup('agents/helperbot')
    await put(t.brain, 'shared/a/pic.png', 'picture')
    await put(t.brain, 'shared/a/.env', 'A=1\n')
    await t.commitAll()
    await mkdir(join(t.brain, 'shared', 'b'))
    for (const f of ['pic.png', '.env']) await rename(join(t.brain, 'shared', 'a', f), join(t.brain, 'shared', 'b', f))
    await t.sync()
    const files = await t.pushed()
    expect(files).toEqual(expect.arrayContaining(['shared/b/pic.png', 'shared/b/.env']))
    expect(files).not.toContain('shared/a/pic.png')
    expect(await git(t.brain, 'status', '--porcelain')).toBe('')
  })

  test('a shared image moved AND edited keeps its old copy', async () => {
    const t = await setup('agents/helperbot')
    await put(t.brain, 'shared/a/pic.png', 'v1')
    await t.commitAll()
    await git(t.brain, 'push', '-q', 'origin', 'main')
    await rm(join(t.brain, 'shared', 'a', 'pic.png'))
    await put(t.brain, 'shared/b/pic.png', 'v2')
    await put(t.botDir, 'ok.md', 'fine\n')
    await t.sync()
    const files = await t.pushed()
    expect(files).toContain('shared/a/pic.png')
    expect(files).not.toContain('shared/b/pic.png')
  })
})

describe('a sample that becomes the real env file', () => {
  const value = `TOKEN=plain-${'value'}\n`
  // Renamed and filled in one go, the sample is an ordinary deletion: only git history has it then.
  for (const [name, sampleStays, fill] of [
    ['synced between the move and the fill', true, 'after'],
    ['moved, filled and staged before the sync', false, 'staged'],
    ['moved and filled before the sync', false, 'before'],
  ] as const) {
    test(name, async () => {
      const t = await setup()
      await put(t.botDir, '.env.example', 'TOKEN=\n')
      await t.commitAll()
      await git(t.brain, 'push', '-q', 'origin', 'main')
      await rename(join(t.botDir, '.env.example'), join(t.botDir, '.env'))
      if (fill === 'after') await t.sync()
      await put(t.botDir, '.env', value)
      if (fill === 'staged') await git(t.brain, 'add', '-A')
      await put(t.botDir, 'ok.md', 'fine\n')
      await t.sync()
      await t.sync()
      const files = await t.pushed()
      expect(files).toContain('ok.md')
      expect(files).not.toContain('.env')
      expect(files.includes('.env.example')).toBe(sampleStays)
      expect(t.told).toHaveLength(1)
    })
  }

  test('a staged move with enough lines for git to call it a rename', async () => {
    const t = await setup()
    const sample = 'A=\nB=\nC=\nD=\nE=\nF=\nG=\nH=\n'
    await put(t.botDir, '.env.example', sample)
    await t.commitAll()
    await git(t.brain, 'mv', '.env.example', '.env')
    await put(t.botDir, '.env', sample.replace('A=', 'A=1'))
    await git(t.brain, 'add', '-A')
    expect(await git(t.brain, 'diff', '--cached', '--name-status', '-M')).toStartWith('R')
    await put(t.botDir, 'ok.md', 'fine\n')
    await t.sync()
    const files = await t.pushed()
    expect(files).toContain('ok.md')
    expect(files).not.toContain('.env')
    expect(files).toContain('.env.example')
  })
})

test('a second secret added to the same note after a commit is warned about too', async () => {
  for (const restart of [false, true]) {
    const t = await setup()
    await put(t.botDir, 'memory/note.md', 'one\n')
    await t.commitAll()
    const save = () => (restart ? watchdogSyncRepo(t.ctx, makeLogger(join(t.ctx.stateDir, 'log.txt'))) : t.sync())
    await put(t.botDir, 'memory/note.md', `one\n${AWS}\n`)
    await save()
    await put(t.botDir, 'memory/note.md', `one\n${AWS}\n${AWS.replace('ABC', 'XYZ')}\n`)
    await save()
    expect(t.told).toHaveLength(2)
  }
})

test('an old secret on a line that keeps changing is warned about once; a new one beside it is not missed', async () => {
  const t = await setup()
  await put(t.botDir, 'memory/note.md', `key ${AWS} v1\n`)
  await t.commitAll()
  await put(t.botDir, 'memory/note.md', `key ${AWS} v2\n`)
  await t.sync()
  await put(t.botDir, 'memory/note.md', `key ${AWS} v3\n`)
  await t.sync()
  expect(t.told).toEqual([])
  await put(t.botDir, 'memory/note.md', `key ${AWS} v4 ${GITHUB}\n`)
  await t.sync()
  expect(t.told).toHaveLength(1)
  expect(t.told[0]).toContain('(GitHub token)')
})

describe('a moved file whose new copy is held keeps its old one, for a day', () => {
  const note = 'first line of the note\nsecond line of the note\nthird line of the note\n'
  for (const [name, from, to, stage] of [
    ['agent folder to shared', 'agents/helperbot/memory/note.md', 'shared/memory/note.md', false],
    ['the same, staged and renamed', 'agents/helperbot/memory/note.md', 'shared/memory/prod.env', true],
    ['shared to agent folder', 'shared/memory/note.md', 'agents/helperbot/memory/note.md', false],
  ] as const) {
    test(name, async () => {
      const t = await setup('agents/helperbot')
      await put(t.brain, from, note)
      await t.commitAll()
      await git(t.brain, 'push', '-q', 'origin', 'main')
      await rm(join(t.brain, from))
      await put(t.brain, to, `${note}${GITHUB}\n`)
      if (stage) await git(t.brain, 'add', '-A')
      await put(t.botDir, 'ok.md', 'fine\n')
      let clock = 1_000_000
      const save = () => autosync(t.ctx, makeLogger(join(t.ctx.stateDir, 'log.txt')), () => clock)
      await save()
      clock += 23 * 3600_000
      await put(t.botDir, 'ok.md', 'still fine\n')
      await save()
      const files = await t.pushed()
      expect(files).toContain(from)
      expect(files).not.toContain(to)
      expect(files).toContain('agents/helperbot/ok.md')
      expect(t.told).toHaveLength(1)
      // Resolved: the move goes through.
      await put(t.brain, to, note)
      if (to.endsWith('.env')) await put(t.botDir, '.brain-allow', `${to}\n`)
      await save()
      expect(await t.pushed()).toContain(to)
      expect(await t.pushed()).not.toContain(from)
    })
    test(`${name}: let go after a day`, async () => {
      const t = await setup('agents/helperbot')
      await put(t.brain, from, note)
      await t.commitAll()
      await git(t.brain, 'push', '-q', 'origin', 'main')
      await rm(join(t.brain, from))
      await put(t.brain, to, `${note}${GITHUB}\n`)
      if (stage) await git(t.brain, 'add', '-A')
      let clock = 1_000_000
      const save = () => autosync(t.ctx, makeLogger(join(t.ctx.stateDir, 'log.txt')), () => clock)
      await save()
      expect(await t.pushed()).toContain(from)
      clock += 25 * 3600_000
      await save()
      const files = await t.pushed()
      expect(files).not.toContain(from)
      expect(files).not.toContain(to)
    })
  }

  test('an image moved to shared and edited', async () => {
    const t = await setup('agents/helperbot')
    await put(t.botDir, 'pic.png', 'v1')
    await t.commitAll()
    await git(t.brain, 'push', '-q', 'origin', 'main')
    await rm(join(t.botDir, 'pic.png'))
    await put(t.brain, 'shared/pic.png', 'v2')
    await t.sync()
    await put(t.botDir, 'ok.md', 'fine\n')
    await t.sync()
    expect(await t.pushed()).toContain('agents/helperbot/pic.png')
  })

  test('deleting an ordinary note goes through while another file is held, though they share frontmatter', async () => {
    const t = await setup()
    const front = '---\nname: a\nmetadata:\n  type: feedback\n---\n'
    await put(t.botDir, 'memory/old.md', `${front}about one thing\n`)
    await t.commitAll()
    await git(t.brain, 'push', '-q', 'origin', 'main')
    await rm(join(t.botDir, 'memory/old.md'))
    await put(t.botDir, 'memory/new.md', `${front}${GITHUB}\n`)
    await t.sync()
    expect(await t.pushed()).not.toContain('memory/old.md')
  })
})

describe('who hears about a held file', () => {
  const HOUR = 3600_000
  async function rig(o: { agent?: boolean; steward?: boolean } = {}) {
    const t = await setup('helperbot')
    const mail: string[] = [], steward: string[] = []
    let now = 1_800_000_000_000
    Object.assign(t.ctx.notice, {
      tellAgent: async (s: string, m: string) => { if (o.agent === false) return false; mail.push(`${s}\n${m}`); return true },
      tellSteward: async (t: { title: string; what: string }) => { if (o.steward === false) return false; steward.push(`${t.title}\n${t.what}`); return true },
    })
    const log = makeLogger(join(t.brain, '..', 'log.txt'))
    return { ...t, mail, steward, later: async (hours: number) => { now += hours * HOUR; await autosync(t.ctx, log, () => now) } }
  }

  test('a picture: the agent at once, the Steward once when it is still there a day later, never the owner', async () => {
    const t = await rig()
    for (let i = 0; i < 5; i++) await put(t.botDir, `work/${i}.png`, 'x')
    await t.later(0)
    expect(t.mail).toHaveLength(1)
    expect(t.mail[0]).toContain('5 files'); expect(t.mail[0]).toContain('and 2 more')
    await t.later(23)
    expect([t.mail.length, t.steward.length]).toEqual([1, 0])
    await put(t.botDir, 'work/new.png', 'x')
    await t.later(2)
    // The new one is news for the agent; the Steward hears of the five old ones.
    expect(t.mail).toHaveLength(2); expect(t.mail[1]).toContain('1 file left out')
    expect(t.steward).toHaveLength(1); expect(t.steward[0]).toContain('5 files of helperbot')
    await t.later(2)
    expect([t.mail.length, t.steward.length, t.told]).toEqual([2, 1, []])
  })

  test('moved within the day: nobody else hears of it, and a file that comes back starts over', async () => {
    const t = await rig()
    await put(t.botDir, 'pic.png', 'x'); await t.later(0)
    await rm(join(t.botDir, 'pic.png')); await put(t.botDir, 'n.md', 'x\n'); await t.later(30)
    await put(t.botDir, 'pic.png', 'x'); await t.later(1); await t.later(20)
    expect([t.mail.length, t.steward, t.told]).toEqual([2, [], []])
  })

  test('a secret goes to the owner, with the picture beside it to the agent', async () => {
    const t = await rig()
    await put(t.botDir, 'note.md', GITHUB); await put(t.botDir, 'pic.png', 'x')
    await t.later(0); await t.later(25)
    expect(t.told).toHaveLength(1); expect(t.told[0]).toContain('note.md (GitHub token)'); expect(t.told[0]).not.toContain('pic.png')
    expect(t.mail).toHaveLength(1); expect(t.mail[0]).not.toContain('note.md')
    expect(t.steward).toHaveLength(1); expect(t.steward[0]).not.toContain('note.md')
  })

  test('an agent that cannot be asked: the Steward at once; no Steward either: the owner, once', async () => {
    const t = await rig({ agent: false })
    await put(t.botDir, 'pic.png', 'x'); await t.later(0); await t.later(25)
    expect([t.steward.length, t.told]).toEqual([1, []])
    const alone = await rig({ agent: false, steward: false })
    await put(alone.botDir, 'pic.png', 'x'); await alone.later(0); await alone.later(25)
    expect(alone.told).toHaveLength(1)
    const noSteward = await rig({ steward: false })
    await put(noSteward.botDir, 'pic.png', 'x'); await noSteward.later(0)
    expect(noSteward.told).toEqual([])
    await noSteward.later(25); await noSteward.later(25)
    expect(noSteward.told).toHaveLength(1); expect(noSteward.told[0]).toContain('for over a day')
  })

  test('its own avatar is nobody\'s work', async () => {
    const t = await rig()
    await put(t.botDir, 'avatar.vrm', 'x'.repeat(6 * 1024 * 1024)); await t.later(0); await t.later(25)
    expect((await currentHeld(t.ctx)).map(h => h.own)).toEqual(['avatar'])
    expect([t.mail, t.steward, t.told]).toEqual([[], [], []])
  })
})

describe('a secret stays to be told until the owner heard of it', () => {
  const T0 = 1_800_000_000_000, MIN = 60_000
  async function rig() {
    const t = await setup('helperbot')
    const ok = { owner: false }
    let tries = 0
    t.ctx.notice.notify = async m => { tries++; if (ok.owner) t.told.push(m); return ok.owner }
    const log = makeLogger(join(t.brain, '..', 'log.txt'))
    const ticks = async (from: number, to: number, step = 10) => { for (let m = from; m <= to; m += step) await autosyncIfDue(t.ctx, log, () => T0 + m * MIN) }
    return { ...t, ok, ticks, tries: () => tries }
  }

  test('a held one, and one in a commit: told once the owner can be reached, then never again', async () => {
    const t = await rig()
    await put(t.botDir, 'memory/note.md', 'one\n')
    await t.commitAll()
    await put(t.botDir, '.env', 'A=1\n')
    await put(t.botDir, 'memory/note.md', `one\n${AWS}\n`)
    await t.ticks(0, 20)
    expect(t.tries()).toBeGreaterThan(3)
    t.ok.owner = true
    await t.ticks(30, 40)
    await t.ticks(100, 100)
    expect(t.told).toHaveLength(2)
    expect(t.told.join()).toContain('.env (env file)')
    expect(t.told.join()).toContain('memory/note.md (AWS key)')
    expect(t.told.join()).not.toContain(AWS)
  })

  test('told although the file was taken away before the owner could be reached', async () => {
    const t = await rig()
    await put(t.botDir, '.env', 'A=1\n')
    await t.ticks(0, 0)
    await rm(join(t.botDir, '.env'))
    t.ok.owner = true
    await t.ticks(10, 20)
    expect(t.told).toHaveLength(1)
  })

  test('a record that is empty or damaged is told of, and one from the future counts for nothing', async () => {
    const t = await rig()
    t.ok.owner = true
    const file = join(t.ctx.stateDir, 'SECRETS_FOR_OWNER')
    await put(t.botDir, '.env', 'A=1\n')
    await t.ticks(0, 0)
    expect(t.told).toHaveLength(1)
    await writeFile(file, '')
    await t.ticks(70, 70)
    expect(t.told.slice(1).join()).toContain('.env (env file)')
    expect(t.told.slice(1).join()).toContain('could not be read')
    const before = t.told.length
    await t.ticks(-50_000, -50_000)
    expect(t.told).toHaveLength(before + 1)
  })

  test('it cannot be written down: a secret in an edit is not committed, a held one is told now and then', async () => {
    const t = await rig()
    t.ok.owner = true
    await put(t.botDir, 'memory/note.md', 'one\n')
    await t.commitAll()
    await mkdir(join(t.ctx.stateDir, 'SECRETS_FOR_OWNER'))
    await put(t.botDir, '.env', 'A=1\n')
    // The clock alone says when: the first minute it does, and one it does not.
    let say = 0
    while (!mayRepeat(T0 + say * MIN)) say++
    const held = () => t.told.filter(m => m.includes('.env (env file)')).length
    await t.ticks(say, say)
    expect(held()).toBe(1)
    await put(t.botDir, 'memory/note.md', `one\n${AWS}\n`)
    await t.ticks(say + 5, say + 5)
    expect(held()).toBe(1)
    expect(await git(t.brain, 'show', 'HEAD:helperbot/memory/note.md')).toBe('one')
    await rm(join(t.ctx.stateDir, 'SECRETS_FOR_OWNER'), { recursive: true })
    await t.ticks(say + 6, say + 7, 1)
    expect(held()).toBe(2)
    expect(t.told.filter(m => m.includes('memory/note.md (AWS key)'))).toHaveLength(1)
    expect(await git(t.brain, 'show', 'HEAD:helperbot/memory/note.md')).toContain(AWS)
  })

  test('nobody reachable, or nothing to write in: tried again, never every minute', async () => {
    const env: Held = { path: '.env', reason: 'a secret by its name: env file', secret: 'env file' }
    for (const writable of [true, false]) {
      const stateDir = await mkdtemp(join(tmpdir(), 'syai-secret-told-'))
      temps.push(stateDir)
      if (!writable) await mkdir(join(stateDir, 'SECRETS_FOR_OWNER'))
      let tries = 0
      for (let m = 0; m < 6 * 60; m++) {
        await tellSecrets({ stateDir, now: T0 + m * MIN, log: async () => {}, sharedTold: new Set(), held: { all: [env], isShared: () => false }, tellOwner: async () => { tries++; return !writable } })
      }
      expect(tries).toBeGreaterThan(5)
      expect(tries).toBeLessThan(40)
    }
  })

  test.skipIf(process.getuid?.() === 0)('a record that is there and cannot be read is told of, never written over in silence', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'syai-secret-told-'))
    temps.push(stateDir)
    await noteEdits(stateDir, [{ path: 'a.md', kind: 'AWS key' }], T0)
    await chmod(join(stateDir, 'SECRETS_FOR_OWNER'), 0)
    expect(await secretWaits(stateDir, T0)).toBe(true)
    await noteEdits(stateDir, [{ path: 'b.md', kind: 'AWS key' }], T0)
    const told: string[] = []
    await tellSecrets({ stateDir, now: T0, log: async () => {}, sharedTold: new Set(), tellOwner: async (_i, m) => { told.push(m); return true } })
    expect(told.join()).toContain('could not be read')
    expect(told.join()).toContain('b.md')
  })

  test('many at once: none is lost', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'syai-secret-told-'))
    temps.push(stateDir)
    const told: string[] = []
    const tell = (now: number) => tellSecrets({ stateDir, now, log: async () => {}, sharedTold: new Set(), tellOwner: async (_i, m) => { told.push(m); return true } })
    for (let i = 0; i < 40; i++) {
      const now = T0 + i * 20 * MIN
      await Promise.all([noteEdits(stateDir, [{ path: `a${i}.md`, kind: 'AWS key' }], now), tell(now), noteEdits(stateDir, [{ path: `b${i}.md`, kind: 'AWS key' }], now)])
      await tell(now + 11 * MIN)
      for (const f of [`a${i}.md`, `b${i}.md`]) expect([f, told.join().includes(f)]).toEqual([f, true])
    }
  })

  test('one noted while the message for another goes out is not lost', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'syai-secret-told-'))
    temps.push(stateDir)
    const told: string[] = []
    const tell = (now: number, during?: () => Promise<unknown>) => tellSecrets({ stateDir, now, log: async () => {}, sharedTold: new Set(), tellOwner: async (_i, m) => { await during?.(); told.push(m); return true } })
    await noteEdits(stateDir, [{ path: 'a.md', kind: 'AWS key' }], T0)
    await tell(T0, () => noteEdits(stateDir, [{ path: 'b.md', kind: 'AWS key' }], T0))
    await tell(T0 + 11 * MIN)
    expect(told).toHaveLength(2)
    expect(told[1]).toContain('b.md')
  })
})

describe('deletions beside a held file', () => {
  const card = (n: number) => `# Card\nstatus: open\nowner: helperbot\npriority: low\nitem ${n}\n`

  test('unrelated ones go through, however alike the texts are, a tracked secret among them', async () => {
    const t = await setup()
    for (let i = 0; i < 5; i++) await put(t.botDir, `tasks/${i}.md`, card(i))
    await put(t.botDir, 'old/prod.env', 'A=1\n')
    await put(t.botDir, 'old/empty.md', '')
    await t.commitAll()
    for (const d of ['tasks', 'old']) await rm(join(t.botDir, d), { recursive: true })
    await put(t.botDir, 'tasks/new.md', `${card(9)}${GITHUB}\n`)
    await put(t.botDir, 'new/other.env', 'B=2\n')
    await put(t.botDir, 'new/.env', '')
    await t.sync()
    expect((await t.pushed()).filter(f => /^(tasks|old|new)\//.test(f))).toEqual([])
    expect((await currentHeld(t.ctx)).map(h => h.path).sort()).toEqual(['new/.env', 'new/other.env', 'tasks/new.md'])
  })

  test('a kept deletion is counted and named once', async () => {
    const t = await setup()
    await put(t.botDir, 'a/note.md', 'one\n')
    await t.commitAll()
    await rm(join(t.botDir, 'a/note.md'))
    await put(t.botDir, 'b/note.md', GITHUB)
    await t.sync()
    expect((await currentHeld(t.ctx)).map(h => h.path).sort()).toEqual(['a/note.md', 'b/note.md'])
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('not committing 2 files to the brain (b/note.md (GitHub token), a/note.md)')
  })

  test('a clean staged move never leaves both copies', async () => {
    const t = await setup()
    await put(t.botDir, 'a/pic.png', 'v1')
    await put(t.botDir, 'a/note.md', card(1))
    await t.commitAll()
    await mkdir(join(t.botDir, 'b'))
    for (const f of ['pic.png', 'note.md']) await git(t.brain, 'mv', `a/${f}`, `b/${f}`)
    await put(t.botDir, 'c/pic.png', 'another')
    await put(t.botDir, 'c/note.md', `${card(1)}${GITHUB}\n`)
    await t.sync()
    expect((await t.pushed()).filter(f => /^[abc]\//.test(f))).toEqual(['b/note.md', 'b/pic.png'])
  })

  test('.brain-allow with the deleted path ends a kept deletion', async () => {
    const t = await setup()
    await put(t.botDir, 'a/note.md', 'one\n')
    await t.commitAll()
    await rm(join(t.botDir, 'a/note.md'))
    await put(t.botDir, 'b/note.md', GITHUB)
    await t.sync()
    expect(await t.pushed()).not.toContain('b/note.md')
    expect((await currentHeld(t.ctx)).map(h => h.path)).toContain('a/note.md')
    await put(t.botDir, '.brain-allow', 'a/note.md\n')
    await t.sync()
    const files = await t.pushed()
    expect(files).not.toContain('a/note.md')
    expect(files).not.toContain('b/note.md')
  })

  test('a link among the new files does not hide a plain move', async () => {
    const t = await setup()
    await put(t.botDir, 'a/pic.png', 'v1')
    await t.commitAll()
    await mkdir(join(t.botDir, 'b'))
    await rename(join(t.botDir, 'a/pic.png'), join(t.botDir, 'b/pic.png'))
    await symlink('nowhere', join(t.botDir, 'link'))
    await put(t.botDir, 'c/pic.png', 'another')
    await t.sync()
    expect((await t.pushed()).filter(f => /^[abc]\//.test(f))).toEqual(['b/pic.png'])
  })

  // Git writes one start line for each process it runs.
  async function gitCalls(run: () => Promise<unknown>): Promise<number> {
    const dir = await mkdtemp(join(tmpdir(), 'syai-trace-'))
    temps.push(dir)
    const file = join(dir, 'trace')
    process.env.GIT_TRACE2_EVENT = file
    try { await run() } finally { delete process.env.GIT_TRACE2_EVENT }
    return (await readFile(file, 'utf8')).split('\n').filter(l => l.includes('"event":"start"')).length
  }

  test('the number of git calls does not grow with the files deleted or held', async () => {
    const calls: number[] = []
    for (const [gone, held] of [[2, 1], [60, 1], [2, 40]] as const) {
      const t = await setup()
      for (let i = 0; i < gone; i++) await put(t.botDir, `tasks/${i}.md`, card(i))
      await t.commitAll()
      await rm(join(t.botDir, 'tasks'), { recursive: true })
      for (let i = 0; i < held; i++) await put(t.botDir, `new/${i}-new.md`, `${GITHUB} ${i}\n`)
      let found = 0
      calls.push(await gitCalls(async () => { found = (await computeGuard(t.ctx, [])).held.length }))
      expect(found).toBe(held)
    }
    expect(calls[0]).toBeGreaterThan(0)
    expect(calls).toEqual([calls[0]!, calls[0]!, calls[0]!])
  })
})

test('two agents tell the owner once about the same held shared file', async () => {
  const t = await setup('agents/helperbot')
  const botDir = join(t.brain, 'agents', 'otherbot')
  await put(botDir, 'README.md', 'x\n')
  await t.commitAll()
  const stateDir = join(botDir, '.watchdog')
  await mkdir(stateDir, { recursive: true })
  const other: SyncRun = { ...t.ctx, botName: 'otherbot', botDir, stateDir }
  const log = makeLogger(join(t.ctx.stateDir, 'log.txt'))
  await put(t.brain, 'shared/memory/note.md', GITHUB)
  await t.sync()
  await autosync(other, log)
  expect(t.told).toHaveLength(1)
  expect((await currentHeld(other)).map(h => h.path)).toEqual(['shared/memory/note.md'])
  // Gone, then back: news again.
  await rm(join(t.brain, 'shared/memory/note.md'))
  await put(t.brain, 'shared/ok.md', 'fine\n')
  await t.sync()
  await autosync(other, log)
  await put(t.brain, 'shared/memory/note.md', GITHUB)
  await autosync(other, log)
  await t.sync()
  expect(t.told).toHaveLength(2)
})

describe('OpenAI keys are found in linear time', () => {
  const OLD = /\bsk-(?!ant-)(?:(?:proj|svcacct|admin)-)?[A-Za-z0-9_-]*?[A-Za-z0-9]{16,}/g

  test('the same matches as the pattern it replaced', () => {
    const pieces = ['sk-', 'sk-', 'ant-', 'proj-', 'admin-', 'svcacct-', 'abcdefgh', 'ABCDEFGH12345678', 'qrstuvwxyzabcdef', 'x', '1', '-', '_', ' ', '.', '\n', 'sk', 'é']
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let matched = 0
    for (let i = 0; i < 5000; i++) {
      const s = Array.from({ length: 1 + next(12) }, () => pieces[next(pieces.length)]).join('')
      const old = Array.from(s.matchAll(OLD), m => m[0])
      matched += old.length
      expect([s, [...openAiKeys(s)]]).toEqual([s, old])
    }
    expect(matched).toBeGreaterThan(400)
  })

  test('5 MB of the starts of any kind of secret is quick', () => {
    const begin = ['-----BEGIN ', 'PRIVATE KEY-----'].join('')
    const starts = ['gho_a-', 'xai-', 'xai-a', '-AIza', 'eyJaaaaaaaaaa-', '-eyJaaaaaaaaaa.eyJaaaaaaaa', 'eyJaaaaaaaaaa.eyJaaaaaaa.x.', 'sk-ant-', 'sk-a-', 'ghp_a-', 'github_pat_-', 'xoxb-a ', 'sk_live_a-', 'AKIAAAAA', '1', '123456:AA-:', '$argon2id$v=1', begin, `${begin}a: `, `a: ${begin}\n`]
    for (const s of starts) {
      const text = s.repeat(Math.ceil(5 * 1024 * 1024 / s.length))
      const start = performance.now()
      sureSecretKinds(text)
      expect([s, performance.now() - start < 2000]).toEqual([s, true])
    }
  }, 60_000)

  test('a token is found wherever it starts and however long it is, as the plain pattern finds it', () => {
    const OLD = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{7,}\.[A-Za-z0-9_-]{16,}/
    const pieces = ['eyJ', 'a'.repeat(10), '-', '_', '.', '.eyJ', `eyJ${'a'.repeat(10)}`, `.eyJ${'b'.repeat(7)}.`, 'c'.repeat(16), ' ']
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let matched = 0
    for (let i = 0; i < 20_000; i++) {
      const s = Array.from({ length: 1 + next(9) }, () => pieces[next(pieces.length)]).join('')
      if (OLD.test(s)) matched++
      expect([s, [...jwts(s)].length > 0]).toEqual([s, OLD.test(s)])
    }
    expect(matched).toBeGreaterThan(200)
    expect(sureSecretKinds(`x-eyJ${'a1'.repeat(6000)}.eyJ${'b1'.repeat(20_000)}.${'c1'.repeat(20)}`)).toEqual(['JWT'])
  })

  test('a long run of sk- is quick', () => {
    for (const s of ['sk-'.repeat(200_000), 'sk-abcdefghijklmnop-'.repeat(20_000)]) {
      const start = performance.now()
      expect(sureSecretKinds(s)).toEqual([])
      expect(performance.now() - start).toBeLessThan(1000)
    }
  })
})
