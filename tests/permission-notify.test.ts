// Telling the person when an agent asks to use a tool: what the notification says (and never says),
// who gets it, one per prompt, taken away when the prompt ends, where a tap goes, and the read-only
// fallback for an agent whose terminal holds a question the channel cannot carry.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatFeed, feedItemOfEvent, type FeedItem } from '../src/commands/chat-feed.ts'
import { createPermissionWatch, TERMINAL_LOOKS, type PermissionEvent } from '../src/commands/permission-watch.ts'
import { createPermissionRoutes } from '../src/commands/permission-routes.ts'
import { notifyRoutes } from '../src/commands/notify-routes.ts'
import { pushFor } from '../src/commands/push.ts'
import { appendPermissionLine } from '../src/lib/channels/permission-log.ts'
import { noticeHref, openedText, redact, shortPreview, terminalHref, terminalText } from '../src/lib/channels/permission-notice.ts'
import { maskSecrets } from '../src/lib/core/mask-secrets.ts'
import { terminalPrompt } from '../src/lib/bot/pane-prompt.ts'
import { askingItems } from '../src/ui/home-list.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { mkdtempSync } from './tmp'
import { createSession, digest, loadAuth, saveAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { pushRoutes } from '../src/commands/push-routes.ts'
import { sessionsOf } from '../src/commands/web-routes.ts'

const ASKED = '2026-12-02T14:53:00.000Z'
const at = (sec: number) => new Date(Date.parse(ASKED) + sec * 1000).toISOString()
const P1 = '0123456789abcdef0123456789abcdef'
const P2 = 'fedcba9876543210fedcba9876543210'
// Built in pieces: a made-up header that a secret scanner should not take for a real one.
const HDR = ['Authorization', ['Bearer', 'abcdefghijklmnop' + '1234'].join(' ')].join(': ')
const RULE = '─'.repeat(60)
// An agent that only TALKS about proceeding, sitting at its empty input box: it has the words, not a dialog.
const IDLE_PROSE = `⏺ The branch is merged. Would you like to proceed with the merge?\n  Do you want to proceed?\n\n${RULE}\n❯ \n${RULE}\n  ? for shortcuts\n`
const cmd = (c: string) => JSON.stringify({ command: c, description: 'Run it' })

// ---- what the notification says

describe('the words of a notification', () => {
  test('"<agent> wants to use <tool>" and one short line of what it would run', () => {
    const t = openedText('helperbot', 'Bash', shortPreview(cmd('tail -n 50 ~/garden/sensor-log.csv')))
    expect(t).toEqual({ title: 'helperbot wants to use Bash', body: 'tail -n 50 ~/garden/sensor-log.csv' })
  })

  test('never the whole command: one line, cut short, however long or many-lined', () => {
    const long = `echo ${'word '.repeat(80)}`
    const p = shortPreview(cmd(long))
    expect(p.length).toBeLessThanOrEqual(80)
    expect(p.endsWith('…')).toBe(true)
    const multi = shortPreview(cmd('first line\nsecond line holds more\nthird'))
    expect(multi).toBe('first line')
    expect(openedText('helperbot', 'Write', shortPreview(JSON.stringify({ file_path: '/work/report.md', content: 'x'.repeat(5000) }))).body).toBe('/work/report.md')
  })

  test('credentials are taken out of the line, each way a command line carries one', () => {
    const cases: [string, string[], string?][] = [
      [`curl -H "${HDR}" https://demo-host.example.com/api`, ['abcdefghijklmnop1234']],
      ['export API_KEY=hunter2hunter2 && run', ['hunter2hunter2']],
      ['git clone https://user:s3cretpass@demo-host.example.com/repo.git', ['s3cretpass'], 'https://[redacted]@demo-host.example.com'],
      ['deploy --token sk-abcdefghijklmnopqrstuvwx', ['sk-abc']],
      ['echo ghp_abcdefghijklmnopqrstuvwxyz0123456789', ['ghp_']],
      [`echo ${'f0'.repeat(24)}`, ['f0f0f0f0f0']],
      ['login --password "correct horse battery" now', ['correct horse']],
      ['login --password=hunter2 now', ['hunter2']],
      ['login --password hunter2 now', ['hunter2']],
      ['mysql -u root -phunter2 shop', ['hunter2']],
      ['mysql -u root -p hunter2 shop', ['hunter2']],
      ['sshpass -p hunter2 ssh a@demo-host', ['hunter2']],
      ['sshpass -p "hun ter2" ssh a@demo-host', ['hun ter2']],
      [`curl ${'-u'} bob${':'}hunter2 https://demo-host.example.com`, ['hunter2']],
      [`curl ${'--user'} bob${':'}hunter2 https://demo-host.example.com`, ['hunter2']],
      ['echo hunter2 | sudo -S systemctl restart x', ['hunter2'], '| sudo -S'],
      ['docker login -u me -p hunter2 demo-host:5000', ['hunter2'], 'docker login -u me'],
      ['redis-cli -h demo-host -a hunter2 ping', ['hunter2'], 'redis-cli'],
      ['htpasswd -b users.txt me hunter2', ['hunter2'], 'users.txt me'],
      ['export DB_PASS=hunter2', ['hunter2'], 'DB_PASS='],
      ['export MY_PASSPHRASE=hunter2', ['hunter2']],
      ['export ADMIN_PWD=hunter2', ['hunter2']],
      ['export STRIPE_KEY=hunter2', ['hunter2']],
      ['deploy --key hunter2hunter2', ['hunter2']],
      [`echo ${'sk_'}${'live_'}abcdefgh12345678`, ['abcdefgh']],
      [`echo ${'sk_'}${'test_'}abcdefgh12345678`, ['abcdefgh']],
      [`curl https://api.demo-host.example.com/${'bot'}123456789:${'A'.repeat(35)}/getMe`, ['AAAAAAAAAA'], '/bot[redacted]'],
      ['curl -d \'{"password":"hunter2"}\' https://demo-host.example.com', ['hunter2']],
      ['curl -d \'{"client_secret": "hunter2"}\' https://demo-host.example.com', ['hunter2']],
      ['npm config set //demo-host.example.com/:_authToken npm_hunter2hunter2', ['hunter2']],
      [`echo ${'xo'}${'xb'}-111111111-abcdefghij`, ['abcdefghij']],
      [`curl https://${'hooks.slack.com'}/services/T000/B000/abcdefghij`, ['abcdefghij']],
      ['curl https://demo-host.example.com/x?key=hunter2', ['hunter2'], 'x?key='],
      ['curl "https://demo-host.example.com/x?a=1&token=hunter2"', ['hunter2']],
      ['curl "https://demo-host.example.com/x?access_token=hunter2"', ['hunter2']],
      [`echo ${'aB3'.repeat(11)}`, ['aB3aB3aB3aB3']],
    ]
    for (const [c, bad, keep] of cases) {
      const p = shortPreview(cmd(c))
      for (const b of bad) expect(p).not.toContain(b)
      if (keep) expect(p).toContain(keep)
    }
    for (const keep of ['docker run -p 8080:80 demo-image', 'sort --key=2 f.txt', 'echo key=value', 'pnpm --filter key=x build', 'git checkout feat/permission-notify-with-a-long-branch-name-2', 'cat /work/some/long/path/to/a/deep/folder/file-v2/report.md']) {
      expect(maskSecrets(keep)).toBe(keep)
    }
    expect(shortPreview(cmd('git checkout feat/permission-notify-with-a-long-branch-name-2'))).toContain('feat/permission-notify-with-a-long-branch-name-2')
    expect(shortPreview(cmd('cat /work/some/long/path/to/a/deep/folder/file-v2/report.md'))).toContain('/work/some/long/path')
    expect(redact('plain words stay')).toBe('plain words stay')
    expect(shortPreview(cmd('mysql -p -e "select 1"'))).toContain('mysql -p')
  })

  test('the terminal notice goes through the same list', () => {
    expect(terminalText('helperbot', 'password=hunter2').body).not.toContain('hunter2')
  })

  test('hidden or direction-changing characters are made visible, not passed on', () => {
    expect(shortPreview(cmd('ls ‮gpj.txt'))).toContain('⍰')
  })

  test('a tool with no main value says where to look instead of showing the input', () => {
    expect(openedText('helperbot', 'Bash', '').body).toBe('Open its chat to see what it asks.')
  })

  test('a terminal question says so with no screen text in it', () => {
    const pane = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEnter to confirm · Esc to cancel\nrm -rf /secret-folder'
    const found = terminalPrompt(pane)!
    expect(found.kind).toBe('tool-permission')
    expect(terminalText('helperbot', found.summary).title).toBe('helperbot needs input in the terminal')
    expect(JSON.stringify(found)).not.toContain('secret-folder')
    expect(terminalPrompt('just a prompt box\n> ')).toBeNull()
    expect(terminalPrompt(IDLE_PROSE)).toBeNull()
    expect(terminalPrompt(null)).toBeNull()
  })

  test('a screen with no dialog shape gives no alarm, whichever agent drew it', () => {
    const codexTalk = "• I'll grant read access to the folder.\n  Do you want to proceed with step 2?\n\n› Ask anything\n  ctrl+c to quit"
    const numbered = 'Do you want to proceed with step 2?\n1. yes\n2. no\n› type here\n  Esc to cancel'
    const grant = "I'll grant read access to the folder.\n❯ 1. Yes\n  2. No\nEnter to confirm · Esc to cancel"
    expect(terminalPrompt(codexTalk)).toBeNull()
    expect(terminalPrompt(numbered)).toBeNull()
    expect(terminalPrompt(grant)).toBeNull()
    expect(terminalPrompt(' Bash command\n   rm -rf build\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Enter to confirm · Esc to cancel\n')?.kind).toBe('tool-permission')
    expect(terminalPrompt(' Claude wants to control your computer\n ❯ 1. Allow\n   2. Deny\n Esc to cancel\n')?.kind).toBe('computer-use-access')
    for (const q of ['Would you like to run this command?', 'Would you like to make this edit?', 'Would you like to apply these changes?', 'Allow command?', 'Allow this action?']) {
      expect(terminalPrompt(`  ${q}\n› 1. Yes\n  2. No\n  Enter to confirm · Esc to cancel\n`)?.kind).toBe('tool-permission')
    }
    const old = Array.from({ length: 30 }, () => 'output line').join('\n')
    expect(terminalPrompt(`Do you want to proceed?\n❯ 1. Yes\n  2. No\nEnter to confirm · Esc to cancel\n${old}\n`)).toBeNull()
  })

  test('where a tap goes: the chat for a prompt (its card is there), the terminal for a terminal question', () => {
    expect(noticeHref('permission', 'helperbot')).toBe('/talk?bot=helperbot')
    expect(noticeHref('permission-closed', 'helperbot')).toBe('/talk?bot=helperbot')
    expect(noticeHref('terminal', 'helperbot')).toBe('/terminal?bot=helperbot')
    expect(terminalHref('a b')).toBe('/terminal?bot=a%20b')
  })
})

// ---- the watch: one notice per prompt, closed when it ends

describe('the watch', () => {
  let home: string, projects: string, botDir: string, file: string
  let t = Date.parse(ASKED)
  let signIn = true
  const base = () => ({ home, botDir: async () => botDir, canAnswer: async () => signIn, now: () => t, projects, reconcileMs: 0 })
  const ask = (pid: string, input = cmd('ls -la'), tool = 'Bash') =>
    appendPermissionLine(file, { t: 'asked', pid, request_id: 'abcde', session: 's1', tool, description: 'List', input_preview: input, elided: false, askedAt: at(0) })
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-permnotify-'))
    projects = join(home, 'projects')
    botDir = join(home, 'folders', 'helperbot')
    mkdirSync(botDir, { recursive: true })
    mkdirSync(join(home, 'channels', 'helperbot', 'web'), { recursive: true })
    file = join(home, 'channels', 'helperbot', 'web', 'permissions.jsonl')
    t = Date.parse(ASKED)
    signIn = true
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  test('a new prompt is announced once, however often it is looked at', async () => {
    const w = createPermissionWatch(base())
    expect(await w.poll(['helperbot'])).toEqual([]) // the first look is the baseline
    ask(P1)
    const first = await w.poll(['helperbot'])
    expect(first).toMatchObject([{ kind: 'permission', bot: 'helperbot', pid: P1, tool: 'Bash' }])
    expect(await w.poll(['helperbot'])).toEqual([])
    expect(await w.poll(['helperbot'])).toEqual([])
    ask(P2)
    expect((await w.poll(['helperbot'])).map(e => e.pid)).toEqual([P2])
  })

  test('what was already waiting when the watch started is not announced again (a daemon restart), but is closed when it ends', async () => {
    ask(P1)
    const w = createPermissionWatch(base())
    expect(await w.poll(['helperbot'])).toEqual([])
    appendPermissionLine(file, { t: 'answer', pid: P1, behavior: 'allow', by: { surface: 'chat', at: at(5) } })
    expect(await w.poll(['helperbot'])).toMatchObject([{ kind: 'permission-closed', pid: P1 }])
    expect(await w.poll(['helperbot'])).toEqual([])
  })

  test('answered here, closed by a restart, or closed by the channel: the notice is closed once', async () => {
    const w = createPermissionWatch(base())
    await w.poll(['helperbot'])
    ask(P1); ask(P2)
    await w.poll(['helperbot'])
    appendPermissionLine(file, { t: 'answer', pid: P1, behavior: 'deny', by: { surface: 'chat', at: at(4) } })
    appendPermissionLine(file, { t: 'closed', pid: P2, reason: 'restarted', at: at(5) })
    const ended = await w.poll(['helperbot'])
    expect(ended.map(e => [e.kind, e.pid])).toEqual([['permission-closed', P1], ['permission-closed', P2]])
    appendPermissionLine(file, { t: 'sent', pid: P1, at: at(6) })
    expect(await w.poll(['helperbot'])).toEqual([])
  })

  test('answered in the terminal, with no page open: the watch itself reads the transcript and closes the notice', async () => {
    const w = createPermissionWatch(base())
    await w.poll(['helperbot'])
    ask(P1, cmd('ls -la'))
    expect((await w.poll(['helperbot']))[0]!.kind).toBe('permission')
    const dir = join(projects, escapeCwd(botDir))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'sess.jsonl'), [
      JSON.stringify({ type: 'assistant', timestamp: at(-1), message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls -la', description: 'Run it' } }] } }),
      JSON.stringify({ type: 'user', timestamp: at(8), message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'total 0', is_error: false }] } }),
    ].join('\n') + '\n')
    t += 60_000
    expect(await w.poll(['helperbot'])).toMatchObject([{ kind: 'permission-closed', pid: P1 }])
  })

  test('where nobody could answer (sign-in off) nothing is announced', async () => {
    signIn = false
    const w = createPermissionWatch(base())
    await w.poll(['helperbot'])
    ask(P1)
    expect(await w.poll(['helperbot'])).toEqual([])
    signIn = true
    expect(await w.poll(['helperbot'])).toEqual([]) // and it is not announced late either
  })

  describe('an agent whose terminal holds a question the channel cannot carry', () => {
    const DIALOG = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEnter to confirm · Esc to cancel'
    test('told after it is seen twice in a row, once, read only; closed when the screen moves on', async () => {
      let screen: string | null = DIALOG
      const looked: string[] = []
      const w = createPermissionWatch({ ...base(), relays: async () => false, paneMs: 0, pane: async b => { looked.push(b); return screen } })
      const seen: PermissionEvent[] = []
      for (let i = 0; i < TERMINAL_LOOKS - 1; i++) seen.push(...await w.poll(['helperbot']))
      expect(seen).toEqual([])
      const told = await w.poll(['helperbot'])
      expect(told).toMatchObject([{ kind: 'terminal', bot: 'helperbot' }])
      expect(JSON.stringify(told)).not.toContain('Do you want')
      expect(await w.poll(['helperbot'])).toEqual([])
      screen = 'back at its prompt\n> '
      expect(await w.poll(['helperbot'])).toMatchObject([{ kind: 'terminal-closed', bot: 'helperbot' }])
      expect(looked.every(b => b === 'helperbot')).toBe(true)
    })

    test('a prompt the channel carries is not announced a second time as a terminal one', async () => {
      const w = createPermissionWatch({ ...base(), relays: async () => false, paneMs: 0, pane: async () => DIALOG })
      await w.poll(['helperbot'])
      ask(P1)
      const all: PermissionEvent[] = []
      for (let i = 0; i < 4; i++) all.push(...await w.poll(['helperbot']))
      expect(all.map(e => e.kind)).toEqual(['permission'])
    })

    test('an idle screen whose last reply says "Would you like to proceed" is never announced, however long it sits', async () => {
      const w = createPermissionWatch({ ...base(), relays: async () => false, paneMs: 0, pane: async () => IDLE_PROSE })
      const all: PermissionEvent[] = []
      for (let i = 0; i < 6; i++) all.push(...await w.poll(['helperbot']))
      expect(all).toEqual([])
    })

    test('an agent whose harness relays its prompts gets no terminal notice, even with a dialog on screen', async () => {
      const w = createPermissionWatch({ ...base(), relays: async () => true, paneMs: 0, pane: async () => DIALOG })
      const all: PermissionEvent[] = []
      for (let i = 0; i < 6; i++) all.push(...await w.poll(['helperbot']))
      expect(all).toEqual([])
    })

    test('one look is not enough, and a screen that is gone (null) is nothing', async () => {
      let n = 0
      const w = createPermissionWatch({ ...base(), relays: async () => false, paneMs: 0, pane: async () => (n++ === 0 ? DIALOG : null) })
      expect(await w.poll(['helperbot'])).toEqual([])
      expect(await w.poll(['helperbot'])).toEqual([])
      expect(await w.poll(['helperbot'])).toEqual([])
    })
  })
})

// ---- the feed: who receives the notices

describe('who receives the notices', () => {
  const events: PermissionEvent[] = [
    { kind: 'permission', bot: 'helperbot', pid: P1, tool: 'Bash', inputPreview: cmd('ls -la'), at: ASKED },
    { kind: 'permission-closed', bot: 'helperbot', pid: P1, at: at(5) },
  ]
  const feedWith = (modes: Record<string, 'off' | 'urgent'> = {}) => {
    let queue: PermissionEvent[] = []
    const feed = createChatFeed({
      bots: async () => ['helperbot', 'otherbot'], dirOf: () => join(tmpdir(), 'syai-nope-feed'), watch: () => null,
      setTimer: () => 0, clearTimer: () => {}, modes: () => modes, labelOf: b => (b === 'helperbot' ? 'Helper' : b),
      permissions: { poll: async () => { const q = queue; queue = []; return q } },
    })
    return Object.assign(feed, { arm: () => { queue = [...events] } })
  }
  const read = async (feed: ReturnType<typeof feedWith>, kinds: boolean) => {
    const first = await feed.read({})
    feed.arm()
    await feed.scan()
    return (await feed.read({ cursor: first.cursor, kinds })).items
  }

  test('only a reader that asks (the owner\'s signed-in session) gets them; every other reader never sees one', async () => {
    expect((await read(feedWith(), false))).toEqual([])
    const items = await read(feedWith(), true)
    expect(items.map(i => [i.kind, i.pid, i.botLabel, i.href])).toEqual([
      ['permission', P1, 'Helper', '/talk?bot=helperbot'],
      ['permission-closed', P1, 'Helper', '/talk?bot=helperbot'],
    ])
    expect(items[0]!.text).toBe('ls -la')
    expect(items[0]!.text).not.toContain('Run it') // not the description, not the whole input
  })

  test('the agent\'s notify setting holds: off gives none (neither the notice nor its closing), urgent-only lets them through', async () => {
    expect(await read(feedWith({ helperbot: 'off' }), true)).toEqual([])
    expect((await read(feedWith({ helperbot: 'urgent' }), true)).map(i => i.kind)).toEqual(['permission', 'permission-closed'])
  })

  test('the route gives them only to an owner\'s signed-in session, not to the network alone or a limited device', async () => {
    const seen: (boolean | undefined)[] = []
    const feed = { read: async (q: { kinds?: boolean }) => { seen.push(q.kinds); return { cursor: 'e.1', items: [] } } } as never
    const call = async (ctx: Record<string, unknown>, kinds = 'permission') => {
      const req = new Request(`http://demo-host:4300/api/notify/feed?cursor=e.1&kinds=${kinds}`)
      await notifyRoutes(req, new URL(req.url), ctx as never, { feed })
    }
    await call({ access: 'full', via: 'session', signIn: true })
    await call({ access: 'full', via: 'session', signIn: false })
    await call({ access: 'full', via: 'perimeter', signIn: false })
    await call({ access: 'full', via: 'session', signIn: true, scope: 'chat' })
    await call({ access: 'full', via: 'session', signIn: true, scope: 'no-terminal' })
    await call({ access: 'full', via: 'session', signIn: true, scope: 'full' })
    await call({ access: 'full', via: 'session', signIn: true, scope: 'owner' })
    await call({ access: 'full', via: 'session', signIn: true }, 'anything')
    expect(seen).toEqual([true, false, false, false, false, true, true, false])
  })
})

// ---- the web push message

describe('the web push message', () => {
  const item = (e: PermissionEvent): FeedItem => ({ ...feedItemOfEvent(e), seq: 1, botLabel: 'Helper' })
  test('a prompt: title, short preview, one tag per prompt, a tap opens the chat; no buttons, no command beyond the preview', () => {
    const secret = `curl -H "${HDR}" ${'x'.repeat(200)}`
    const m = pushFor(item({ kind: 'permission', bot: 'helperbot', pid: P1, tool: 'Bash', inputPreview: cmd(secret), at: ASKED }))!
    expect(m).toMatchObject({ title: 'Helper wants to use Bash', url: '/talk?bot=helperbot', kind: 'permission', tag: `perm-${P1}`, priority: 'urgent' })
    expect(m.body.length).toBeLessThanOrEqual(80)
    expect(JSON.stringify(m)).not.toContain('abcdefghijklmnop1234')
    expect(JSON.stringify(m)).not.toContain('actions')
    expect(Object.keys(m).sort()).toEqual(['body', 'bot', 'id', 'kind', 'priority', 'tag', 'thread', 'title', 'url'])
  })

  test('closing and terminal ones: the same tag replaces or removes; the terminal one links to its terminal', () => {
    const open = pushFor(item({ kind: 'permission', bot: 'helperbot', pid: P1, tool: 'Bash', inputPreview: cmd('ls'), at: ASKED }))!
    const closed = pushFor(item({ kind: 'permission-closed', bot: 'helperbot', pid: P1, at: at(5) }))!
    expect(closed.tag).toBe(open.tag)
    expect(closed).toMatchObject({ kind: 'permission-closed', body: '' })
    expect(closed.priority).toBeUndefined()
    const term = pushFor(item({ kind: 'terminal', bot: 'helperbot', pid: 'helperbot:abc', summary: 'It is waiting for your Allow or Deny on its screen.', at: ASKED }))!
    expect(term).toMatchObject({ title: 'Helper needs input in the terminal', url: '/terminal?bot=helperbot', kind: 'terminal' })
  })

  test('an item with no id or a link that leaves the dashboard is not pushed', () => {
    const e: PermissionEvent = { kind: 'permission', bot: 'helperbot', pid: P1, tool: 'Bash', inputPreview: cmd('ls'), at: ASKED }
    expect(pushFor({ ...item(e), href: '//elsewhere.example.com' })).toBeNull()
    expect(pushFor({ ...item(e), pid: undefined })).toBeNull()
  })
})

// ---- the card for a terminal question (read only) and Home on another computer

describe('the read-only card and the strip', () => {
  let home: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-permterm-'))
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(join(home, 'folders', 'helperbot'), { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'folders', 'helperbot')}\nBOT_CMD=true\n`)
    mkdirSync(join(home, 'channels', 'helperbot', 'web'), { recursive: true })
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  const DIALOG = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\nEnter to confirm · Esc to cancel'
  let relays = false
  const get = async (pane: (b: string) => Promise<string | null>) => {
    const r = createPermissionRoutes({ seeyouraiHome: home, botsDir: join(home, 'bots'), now: () => new Date(ASKED), pane, relays: async () => relays })
    const req = new Request('http://demo-host:4300/api/bot/helperbot/permissions', { headers: { host: 'demo-host:4300' } })
    return (await (await r(req, new URL(req.url), { access: 'full', via: 'session', signIn: true, peerIp: '100.64.0.9' }))!.json()) as { pending: unknown[]; terminal?: { summary: string; href: string } }
  }

  test('a question in its terminal comes with a link to the terminal and nothing to answer, no screen text', async () => {
    const j = await get(async () => DIALOG)
    expect(j.pending).toEqual([])
    expect(j.terminal).toEqual({ summary: 'It is waiting for your Allow or Deny on its screen.', href: '/terminal?bot=helperbot' })
    expect(JSON.stringify(j)).not.toContain('Do you want')
  })

  test('an agent that relays its prompts has no terminal card (the pane is not even read)', async () => {
    relays = true
    let read = 0
    const j = await get(async () => { read++; return DIALOG })
    expect(j.terminal).toBeUndefined()
    expect(read).toBe(0)
    relays = false
  })

  test('an idle screen that only talks about proceeding gives no card', async () => {
    expect((await get(async () => IDLE_PROSE)).terminal).toBeUndefined()
  })

  test('no such question, no field; and a relayed prompt is its own card, not a terminal one', async () => {
    expect((await get(async () => '> ')).terminal).toBeUndefined()
    appendPermissionLine(join(home, 'channels', 'helperbot', 'web', 'permissions.jsonl'), { t: 'asked', pid: P1, request_id: 'abcde', session: 's1', tool: 'Bash', description: '', input_preview: cmd('ls'), elided: false, askedAt: ASKED })
    expect((await get(async () => DIALOG)).terminal).toBeUndefined()
  })

  test('another computer\'s agent shows "needs input on <computer>" with a link and no Allow', () => {
    const bots = [
      { bot: 'helperbot', permissionsWaiting: 1 },
      { bot: 'far@demo-mac', permissionsWaiting: 1, remote: { host: 'demo-mac', bot: 'far', reachable: true } },
      { bot: 'gone@demo-linux', permissionsWaiting: 1, remote: { host: 'demo-linux', bot: 'gone', reachable: false } },
    ]
    const items = askingItems(bots, b => `/talk?bot=${encodeURIComponent(b)}`)
    expect(items.map(i => i.title)).toEqual(['helperbot is asking to use a tool', 'far needs input on demo-mac'])
    expect(items[1]).toMatchObject({ action: { label: 'Open', href: '/talk?bot=far%40demo-mac' } })
    expect(items[1]!.detail).not.toMatch(/Allow or Deny\./)
  })
})

// ---- which session a subscription belongs to, and what that session is now

describe('a push subscription remembers its session', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-permsess-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const withSession = async (meta: Record<string, unknown> = {}) => {
    await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
    const token = (await createSession(dir, 'test', { meta: meta as never }))!
    return { token, key: await digest(token) }
  }

  test('the gate names the session by a digest, never the token', async () => {
    const { token, key } = await withSession()
    const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [] }, verifyHost: async () => ({ kind: 'unknown' }), tokenOf: () => token, logRefusal: () => {}, log: () => {}, now: () => Date.now() })
    const req = new Request('http://localhost:4300/api/fleet', { headers: { host: 'localhost:4300' } })
    const r = await gate(req, new URL(req.url), '127.0.0.1')
    expect(r).toMatchObject({ via: 'session', sessionKey: key })
    expect(JSON.stringify(r)).not.toContain(token)
  })

  test('subscribing stores the route\'s session key, not anything the browser sends', async () => {
    const got: (string | undefined)[] = []
    const push = { publicKey: () => 'k', subscribe: (_s: unknown, _h?: string | null, k?: string) => { got.push(k); return true }, notifyHandles: async () => 0, countHandles: () => 0, unsubscribe: () => true, count: () => 0, dropSessions: () => 0, deliver: async () => {}, start() {}, stop() {} }
    const body = JSON.stringify({ subscription: { endpoint: 'https://push.example.com/x', keys: { p256dh: 'p', auth: 'a' }, session: 'forged' } })
    const req = new Request('http://demo-host:4300/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    await pushRoutes(req, new URL(req.url), { access: 'full', via: 'session', signIn: true, sessionKey: 'digest-1' }, { push })
    expect(got).toEqual(['digest-1'])
  })

  test('what the session is now: Full and Owner answer; Chat and No Terminal do not; revoked or expired is not live', async () => {
    const a = await withSession({ scope: 'full' })
    const b = await withSession({ scope: 'chat' })
    const c = await withSession({ scope: 'no-terminal' })
    const d = await withSession()
    const look = sessionsOf(dir)!
    expect(await look(a.key)).toEqual({ live: true, answers: true })
    expect(await look(d.key)).toEqual({ live: true, answers: true }) // no scope = owner
    expect(await look(b.key)).toEqual({ live: true, answers: false })
    expect(await look(c.key)).toEqual({ live: true, answers: false })
    expect(await look('nobody')).toEqual({ live: false, answers: false })
    await updateAuth(dir, s => ({ ...s, sessions: Object.fromEntries(Object.entries(s.sessions).map(([k, v]) => [k, k === a.key ? { ...v, expiresAt: Date.now() - 1 } : v])) }))
    expect(await look(a.key)).toEqual({ live: false, answers: false })
    await updateAuth(dir, s => ({ ...s, sessions: {} })) // sign-out-all
    expect(await look(d.key)).toEqual({ live: false, answers: false })
  })

  test('where sign-in is off no session answers', async () => {
    const a = await withSession({ scope: 'full' })
    await updateAuth(dir, s => ({ ...s, enforce: false }))
    expect((await sessionsOf(dir)!(a.key)).answers).toBe(false)
  })
})

// ---- a new prompt reaches the feed without waiting for the sweep

describe('a prompt is noticed when its file changes', () => {
  test('the folder is watched; a change polls the prompts at once, with no timer running', async () => {
    const watching: Record<string, (name: string | null) => void> = {}
    let polls = 0
    let queue: PermissionEvent[] = []
    const feed = createChatFeed({
      bots: async () => ['helperbot'], dirOf: () => join(tmpdir(), 'syai-nope-threads'), permDirOf: b => `perm:${b}`,
      watch: (dir, onChange) => { watching[dir] = onChange; return { close() {} } },
      setTimer: () => 0, clearTimer: () => {}, modes: () => ({}), labelOf: b => b,
      permissions: { poll: async () => { polls++; const q = queue; queue = []; return q } },
    })
    const first = await feed.read({})
    expect(Object.keys(watching)).toContain('perm:helperbot')
    const base = polls
    queue = [{ kind: 'permission', bot: 'helperbot', pid: P1, tool: 'Bash', inputPreview: cmd('ls'), at: ASKED }]
    watching['perm:helperbot']!('permissions.jsonl')
    await new Promise(r => setImmediate(r))
    expect(polls).toBeGreaterThan(base)
    expect((await feed.read({ cursor: first.cursor, kinds: true })).items.map(i => i.kind)).toEqual(['permission'])
    // another file in that folder is not about prompts
    const seen = polls
    watching['perm:helperbot']!('web.sock')
    await new Promise(r => setImmediate(r))
    expect(polls).toBe(seen)
    feed.stop()
  })
})
