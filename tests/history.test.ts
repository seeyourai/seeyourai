// Conversation history in the bot's own repo (docs/SYNC.md): the shared layout and writer
// (src/lib/bot/history.ts), the Chat view's thread store moving into history/web, and the web
// and mail channel servers writing it, run for real. Temp homes and temp bot folders only.

import { describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  appendWhole, ATTACHMENT_MAX_BYTES, History, historyBotDir, historyEnabled, historyFile, importWebThreads, knownSecrets,
  markerFiles, readWebStore, scanSecrets, secretsFor, storeAttachment, writeWebStore, type Lock,
} from '../src/lib/bot/history.ts'
import { appendMessage, appendReaction, chatDir, createThread, listThreads, readThread, threadPath, threadsDir } from '../src/commands/chat.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { startChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

// Credential-shaped strings are built at run time, so this file never holds one a scanner would flag.
const fakeGh = () => ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2'].join('_')
const fakeTgToken = () => ['123456789', 'AAH' + 'x'.repeat(32)].join(':')

const BOT = 'helperbot'
const TS = '2026-11-15T10:00:00.000Z'

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'syai-history-'))
  const botDir = join(home, 'bot')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(botDir, { recursive: true })
  return { home, botDir }
}
const lines = (p: string): any[] => (existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [])
/** A lock that records that it was held, standing in for the repo's autosync lock. */
function spyLock() {
  const held: number[] = []
  let depth = 0
  const lock: Lock = async fn => {
    depth++
    held.push(depth)
    try {
      return await fn()
    } finally {
      depth--
    }
  }
  return { lock, held }
}

describe('settings', () => {
  test('opt-in: off unless HISTORY_TO_REPO says on, and only with an absolute BOT_DIR', () => {
    expect(historyEnabled({})).toBe(false)
    expect(historyEnabled({ HISTORY_TO_REPO: 'please' })).toBe(false)
    expect(historyEnabled({ HISTORY_TO_REPO: 'on' })).toBe(true)
    expect(historyBotDir({ HISTORY_TO_REPO: 'on', BOT_DIR: '/srv/helperbot' })).toBe('/srv/helperbot')
    expect(historyBotDir({ HISTORY_TO_REPO: 'on', BOT_DIR: 'relative' })).toBeNull()
    expect(historyBotDir({ HISTORY_TO_REPO: 'off', BOT_DIR: '/srv/helperbot' })).toBeNull()
  })

  test('the channels are told, both ways, whatever they inherited', async () => {
    const { home, botDir } = setup()
    for (const [value, want] of [['on', 'on'], ['', 'off']] as const) {
      const p = join(home, 'bots', `${BOT}.env`)
      writeFileSync(p, `BOT_DIR=${botDir}\nBOT_CMD=true\n${value ? `HISTORY_TO_REPO=${value}\n` : ''}`)
      const ctx = await resolveBotContext({
        selfHarnessDir: home, botEnvPath: p, botNameOverride: BOT,
        env: { SEEYOURAI_HOME: home, PATH: process.env.PATH, HISTORY_TO_REPO: want === 'on' ? 'off' : 'on' },
      })
      expect(ctx.childEnv.HISTORY_TO_REPO).toBe(want)
    }
  })
})

describe('text', () => {
  test('masks the bot\'s own .env secrets, known token shapes, URL passwords and key blocks', () => {
    const tg = fakeTgToken()
    const known = [{ key: 'MY_SERVICE_TOKEN', value: 'plainword-but-secret' }]
    const pem = ['-----BEGIN OPENSSH PRIVATE', 'KEY-----\nabc\n-----END OPENSSH PRIVATE', 'KEY-----'].join(' ')
    const r = scanSecrets(`a plainword-but-secret b ${fakeGh()} c ${tg} d https://me:hunter22@example.com/x e ${pem} f Bearer abcdefghijklmnop1234`, known)
    expect(r.redacted).toBe(true)
    for (const leak of ['plainword-but-secret', fakeGh(), tg, 'hunter22', 'abc\n', 'abcdefghijklmnop1234']) expect(r.text).not.toContain(leak)
    expect(r.text).toContain('[secret: MY_SERVICE_TOKEN]')
    expect(scanSecrets('nothing to see here').redacted).toBe(false)
  })

  // Each: a real-looking secret that must be masked, and ordinary words near it that must not be.
  const join_ = (...p: string[]) => p.join('')
  const CASES: [string, string, string][] = [
    ['.env, any name', `STRIPE_KEY=${join_('rk_', 'live_', 'Zq8pW3nB7xK2mL9v')}`, 'the key is in the drawer'],
    ['.env mailgun', `MAILGUN_KEY=${join_('key', '-', '0123456789abcdef0123456789abcdef')}`, 'a key-shaped thing'],
    ['bare mailgun', `use ${join_('key', '-', '0123456789abcdef0123456789abcdef')} now`, 'the key-holder left'],
    ['quoted .env', 'API_KEY="abc def ghijkl"', 'Key: Value pairs'],
    ['yaml password', 'password: "hunter2hunter"', 'password reset link sent'],
    ['json camelCase', '"accessToken": "abcd1234efgh"', 'author: Christopher Robin'],
    ['credential', 'db_credential=s3cr3tvalue99', 'keyboard: mechanical-switches'],
    ['aws secret', `aws_secret_access_key = ${join_('wJalrXUtnFEMI/K7MDENG/', 'bPxRfiCYEXAMPLEKEY')}`, 'monkey=bananasbananas'],
    ['stripe sk_', `use ${join_('sk_', 'test_', '4eC39HqLyjWDarjtT1zdp7dc')} here`, 'my sk_ prefix notes'],
    ['stripe rk_ bare', `got ${join_('rk_', 'live_', 'Zq8pW3nB7xK2mL9v')}`, 'Authentication: successfully'],
    ['pgp', ['-----BEGIN PGP PRIVATE', 'KEY BLOCK-----\nlQOYBF\n-----END PGP PRIVATE', 'KEY BLOCK-----'].join(' '), 'my PGP key block is public'],
    ['huggingface', `HF ${join_('hf', '_', 'aBcDeFgHiJkLmNoPqRsTuVwXyZ012345')}`, 'hf_ is a prefix'],
    ['npm', `npm ${join_('npm', '_', 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789')}`, 'run npm_config later'],
  ]
  for (const [name, secret, plain] of CASES) {
    test(`secret scan: ${name}`, () => {
      const value = /[=:]\s*"?([^"\s][^"]*)"?$/.exec(secret)?.[1] ?? secret.split(' ').find(w => w.length >= 20) ?? secret
      const r = scanSecrets(`before ${secret} after`)
      expect(r.redacted).toBe(true)
      expect(r.text).not.toContain(value.includes('BEGIN') ? 'lQOYBF' : value)
      expect(r.text).toContain('before ')
      expect(scanSecrets(plain)).toEqual({ text: plain, redacted: false })
    })
  }

  test('the bot\'s own .env: any secret-looking name, never short or plain-setting values', () => {
    const raw = {
      SERVICE_PASS: 'pass-value-123', DB_PWD: 'pwd-value-1234', AUTH_HEADER: 'auth-value-123', MY_CREDENTIAL: 'cred-value-123',
      PRIVATE_THING: 'priv-value-123', OPENAI_API_KEY: 'api-value-12345', KEYRING_ID: 'keyring-val-123',
      AUTH_WATCH: 'off', IDLE_KEY: 'true', SHORT_TOKEN: 'abc', TOKEN_PORT: '12345678', KEY_DIR: '/home/x/keys', BOT_NAME: 'mybot-is-long',
    }
    expect(knownSecrets(raw).map(k => k.key).sort()).toEqual(
      ['AUTH_HEADER', 'DB_PWD', 'KEYRING_ID', 'MY_CREDENTIAL', 'OPENAI_API_KEY', 'PRIVATE_THING', 'SERVICE_PASS'],
    )
  })

})

describe('the layout and the writer', () => {
  test('one file per conversation per channel, under history/', () => {
    expect(historyFile('/b', 'web', 'main')).toBe('/b/history/web/main.jsonl')
    expect(historyFile('/b', 'mail', 'c0ffee12')).toBe('/b/history/mail/c0ffee12.jsonl')
    expect(historyFile('/b', 'telegram', '-1001')).toBe('/b/history/telegram/-1001.jsonl')
    expect(historyFile('/b', 'mail', '../../etc')).toBe('/b/history/mail/__.._etc.jsonl')
  })

  test('record: scanned, appended in order, under the lock, files listed as attachments', async () => {
    const { botDir } = setup()
    const spy = spyLock()
    const h = new History({ botDir, known: [{ key: 'HELPER_TOKEN', value: 'value-of-a-secret' }], lock: spy.lock })
    const pic = join(botDir, '..', 'pic.png')
    writeFileSync(pic, 'PNGDATA')
    await Promise.all([
      h.record('mail', 'c1', { id: 'm1', subject: `key ${fakeGh()}`, body: 'it is value-of-a-secret' }),
      h.record('mail', 'c1', { id: 'm2', body: 'plain' }, [{ path: pic }]),
    ])
    const got = lines(historyFile(botDir, 'mail', 'c1'))
    expect(got.map(l => l.id)).toEqual(['m1', 'm2'])
    expect(got[0]).toMatchObject({ redacted: true, body: 'it is [secret: HELPER_TOKEN]' })
    expect(got[0].subject).not.toContain(fakeGh())
    expect(got[1].redacted).toBeUndefined()
    expect(got[1].attachments).toEqual([{ name: 'pic.png', size: 7, sha256: expect.stringMatching(/^[0-9a-f]{64}$/), file: expect.stringMatching(/^attachments\/[0-9a-f]{64}\.png$/) }])
    expect(spy.held).toEqual([1, 1]) // each write held the lock, one at a time
  })

  test('attachments: one copy per content, and over the cap only a reference', () => {
    const { botDir, home } = setup()
    const a = join(home, 'a.jpg')
    const b = join(home, 'same-bytes.jpg')
    writeFileSync(a, 'same')
    writeFileSync(b, 'same')
    const one = storeAttachment(botDir, a)
    const two = storeAttachment(botDir, b)
    expect(two.file).toBe(one.file!)
    expect(readdirSync(join(botDir, 'history', 'attachments'))).toEqual([one.file!.split('/')[1]!])
    const big = join(home, 'big.bin')
    writeFileSync(big, Buffer.alloc(64))
    expect(storeAttachment(botDir, big, { maxBytes: 32 })).toEqual({ name: 'big.bin', size: 64, sha256: expect.any(String), skipped: 'too big' })
    expect(storeAttachment(botDir, join(home, 'gone.png'))).toMatchObject({ skipped: 'unreadable' })
    expect(ATTACHMENT_MAX_BYTES).toBe(10 * 1024 * 1024)
    expect(markerFiles('look\n[attached image: /a/b c.png]\n[attached file: /a/d.pdf]\nnot [attached image: /x.png]')).toEqual(['/a/b c.png', '/a/d.pdf'])
    // A marker that carries the original name and size names the same file.
    expect(markerFiles('[attached file: /a/b c/d.pdf | Q3 report.pdf | 20480 bytes]\n[attached image: /a/e.png | e.png | 5 bytes]')).toEqual(['/a/b c/d.pdf', '/a/e.png'])
  })

  test('a write that fails half way leaves the file as it was', () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-history-w-'))
    const f = join(dir, 'a.jsonl')
    writeFileSync(f, '{"id":"old"}\n')
    const halfThenFull = {
      write: (fd: number, data: Buffer, off: number) => {
        if (off > 0) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
        return require('node:fs').writeSync(fd, data, 0, Math.ceil(data.length / 2), null) as number
      },
    }
    expect(() => appendWhole(f, '{"id":"new1"}\n{"id":"new2"}\n', halfThenFull)).toThrow('ENOSPC')
    expect(readFileSync(f, 'utf8')).toBe('{"id":"old"}\n')
  })

  test('secretsFor: the bot\'s .env and its environment', () => {
    const { home } = setup()
    writeFileSync(join(home, 'bots', `${BOT}.env`), 'SERVICE_API_KEY=abcdefgh12345\nBOT_DIR=/x\n')
    expect(secretsFor(home, BOT, { TELEGRAM_BOT_TOKEN: fakeTgToken(), PATH: '/usr/bin' }).map(k => k.key).sort()).toEqual(['SERVICE_API_KEY', 'TELEGRAM_BOT_TOKEN'])
  })
})

describe('secrets by name, from every bot on this computer', () => {
  const val = (...p: string[]) => p.join('')
  const OTHER_KEY = val('other-bots-', 'value-0001')
  const HOST_KEY = val('host-config-', 'value-0002')

  function fleet() {
    const { home, botDir } = setup()
    writeFileSync(join(home, 'bots', `${BOT}.env`), `HELPER_API_KEY=${val('own-bots-', 'value-0000')}\nBOT_DIR=${botDir}\n`)
    writeFileSync(join(home, 'bots', 'otherbot.env'), `OPENAI_API_KEY=${OTHER_KEY}\n`)
    writeFileSync(join(home, 'config'), `ADMIN_TOKEN='${HOST_KEY}'\n`)
    return { home, botDir }
  }

  test('another bot\'s .env and the host config are masked in this bot\'s history, by name', async () => {
    const { home, botDir } = fleet()
    const h = new History({ botDir, known: () => secretsFor(home, BOT), lock: spyLock().lock })
    await h.record('mail', 'c1', { id: 'm1', body: `use ${OTHER_KEY} and ${HOST_KEY} and ${val('own-bots-', 'value-0000')}` })
    const line = lines(historyFile(botDir, 'mail', 'c1'))[0]
    expect(line.body).toBe('use [secret: OPENAI_API_KEY] and [secret: ADMIN_TOKEN] and [secret: HELPER_API_KEY]')
    expect(line.redacted).toBe(true)
  })

  test('a value two keys share is named by the first: own .env, other bots A to Z, then the host config', () => {
    const { home } = setup()
    const shared = val('shared-', 'value-123456')
    writeFileSync(join(home, 'config'), `A_HOST_TOKEN=${shared}\n`)
    writeFileSync(join(home, 'bots', 'zbot.env'), `Z_TOKEN=${shared}\n`)
    writeFileSync(join(home, 'bots', 'abot.env'), `A_TOKEN=${shared}\n`)
    expect(secretsFor(home, 'nobody')).toEqual([{ key: 'A_TOKEN', value: shared }])
    writeFileSync(join(home, 'bots', `${BOT}.env`), `OWN_TOKEN=${shared}\n`)
    expect(secretsFor(home, BOT)).toEqual([{ key: 'OWN_TOKEN', value: shared }])
    rmSync(join(home, 'bots', 'abot.env'))
    rmSync(join(home, 'bots', `${BOT}.env`))
    expect(secretsFor(home, BOT)).toEqual([{ key: 'Z_TOKEN', value: shared }])
    rmSync(join(home, 'bots', 'zbot.env'))
    expect(secretsFor(home, BOT)).toEqual([{ key: 'A_HOST_TOKEN', value: shared }])
    expect(scanSecrets(`x ${shared}`, secretsFor(home, BOT)).text).toBe('x [secret: A_HOST_TOKEN]')
  })

  test('a changed .env is seen on the next call; an unchanged one is not read again', () => {
    const { home } = setup()
    const p = join(home, 'bots', 'otherbot.env')
    const at = (sec: number) => utimesSync(p, sec, sec)
    writeFileSync(p, `OPENAI_API_KEY=${val('first-', 'value-1234567')}\n`)
    at(1_000)
    expect(secretsFor(home, BOT).map(k => k.value)).toEqual([val('first-', 'value-1234567')])
    writeFileSync(p, `OPENAI_API_KEY=${val('other-', 'value-7654321')}\n`) // same size
    at(2_000)
    expect(secretsFor(home, BOT).map(k => k.value)).toEqual([val('other-', 'value-7654321')])
    // Not read again while the file is as it was: put the old text back with the old stamp and size.
    writeFileSync(p, `OPENAI_API_KEY=${val('third-', 'value-1111111')}\n`)
    at(2_000)
    expect(secretsFor(home, BOT).map(k => k.value)).toEqual([val('other-', 'value-7654321')])
    writeFileSync(join(home, 'bots', 'newbot.env'), `NEW_BOT_TOKEN=${val('newbot-', 'value-999')}\n`) // a new file
    expect(secretsFor(home, BOT).map(k => k.key).sort()).toEqual(['NEW_BOT_TOKEN', 'OPENAI_API_KEY'])
  })

  test('a long-lived channel asks again for every line', async () => {
    const { home, botDir } = fleet()
    const h = new History({ botDir, known: () => secretsFor(home, BOT), lock: spyLock().lock })
    const later = val('added-later-', 'value-55')
    expect((await h.record('mail', 'c2', { id: '1', body: later })).body).toBe(later)
    writeFileSync(join(home, 'bots', 'otherbot.env'), `OPENAI_API_KEY=${OTHER_KEY}\nNEW_SECRET=${later}\n`)
    expect((await h.record('mail', 'c2', { id: '2', body: later })).body).toBe('[secret: NEW_SECRET]')
  })

  test('patterns are named by kind, and a NAME=value keeps its name', () => {
    const t = (s: string) => scanSecrets(s).text
    expect(t(val('sk-', 'ant-', 'api03abcdefghij'))).toBe('[redacted: Anthropic key]')
    expect(t(val('sk-', 'abcdefghijklmnopqrstuv'))).toBe('[redacted: OpenAI key]')
    expect(t(fakeGh())).toBe('[redacted: GitHub token]')
    expect(t(val('xoxb-', '1234567890-abcdef'))).toBe('[redacted: Slack token]')
    expect(t(val('AKIA', 'ABCDEFGHIJKLMNOP'))).toBe('[redacted: AWS key]')
    expect(t(fakeTgToken())).toBe('[redacted: Telegram bot token]')
    expect(t(val('eyJhbGciOiJIUzI1', 'NiJ9.eyJzdWIiOiIxMjM0NTY3.abcdef12345'))).toBe('[redacted: JWT]')
    expect(t(val('$argon2', 'id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aGFzaGhhc2hoYXNoaGFzaA'))).toBe('[redacted: password hash]')
    expect(t(['-----BEGIN RSA PRIVATE', 'KEY-----\nabc\n-----END RSA PRIVATE', 'KEY-----'].join(' '))).toBe('[redacted: private key]')
    expect(t('git clone https://me:hunter22@example.com/x.git')).toBe('git clone https://[redacted: password in URL]@example.com/x.git')
    expect(t('DB_PASSWORD=hunter22hunter')).toBe('DB_PASSWORD=[redacted]')
    expect(t('"apiKey": "abcd1234efgh"')).toBe('"apiKey": "[redacted]"')
  })

  test('a named mask is not masked again as a NAME=value', () => {
    const known = [{ key: 'OPENAI_API_KEY', value: val('named-', 'value-1234') }]
    expect(scanSecrets(`OPENAI_API_KEY=${val('named-', 'value-1234')}`, known).text).toBe('OPENAI_API_KEY=[secret: OPENAI_API_KEY]')
    expect(scanSecrets(`{"api_key": "${val('named-', 'value-1234')}"}`, known).text).toBe('{"api_key": "[secret: OPENAI_API_KEY]"}')
  })

  test('values never reach a log or an error, even from files that cannot be read', () => {
    const { home } = fleet()
    mkdirSync(join(home, 'bots', 'adir.env')) // a folder where a file should be
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map(m => spyOn(console, m).mockImplementation(() => {}))
    const err = spyOn(process.stderr, 'write').mockImplementation(() => true)
    const out = spyOn(process.stdout, 'write').mockImplementation(() => true)
    let got: unknown
    try {
      got = secretsFor(home, BOT, { PATH: '/usr/bin' })
      scanSecrets(`${OTHER_KEY}`, got as never)
    } finally {
      for (const s of spies) s.mockRestore()
      err.mockRestore()
      out.mockRestore()
    }
    expect(spies.every(s => s.mock.calls.length === 0)).toBe(true)
    expect(err.mock.calls.length + out.mock.calls.length).toBe(0)
    expect((got as { key: string }[]).map(k => k.key).sort()).toEqual(['ADMIN_TOKEN', 'HELPER_API_KEY', 'OPENAI_API_KEY'])
    expect(secretsFor(join(home, 'nowhere'), BOT)).toEqual([])
  })
})

describe('the Chat view\'s store', () => {
  test('off: threads stay where they always were, written as before', async () => {
    const { home } = setup()
    expect(threadsDir(home, BOT)).toBe(join(home, 'channels', BOT, 'web', 'threads'))
    const m = await appendMessage(home, BOT, 'main', 'in', `here: ${fakeGh()}`)
    expect(m.text).toContain(fakeGh()) // no scan when history is off
    expect(lines(threadPath(home, BOT, 'main')).map(l => l.id)).toEqual([m.id])
  })

  test('on: the store IS history/web; the Chat view reads and writes it there, scanned, files kept', async () => {
    const { home, botDir } = setup()
    writeWebStore(chatDir(home, BOT), botDir)
    expect(threadsDir(home, BOT)).toBe(join(botDir, 'history', 'web'))
    await createThread(home, BOT, 'trip')
    const pic = join(chatDir(home, BOT), 'attachments', 'trip-1.jpg')
    mkdirSync(join(pic, '..'), { recursive: true })
    writeFileSync(pic, 'JPEGBYTES')
    const m = await appendMessage(home, BOT, 'trip', 'in', `look\n[attached image: ${pic}]\ntoken ${fakeGh()}`)
    await appendReaction(home, BOT, 'trip', { target: m.id, emoji: '👍', by: 'human' })
    const file = join(botDir, 'history', 'web', 'trip.jsonl')
    const raw = lines(file)
    expect(raw[0]).toMatchObject({ id: m.id, direction: 'in', redacted: true })
    expect(raw[0].text).not.toContain(fakeGh())
    expect(raw[0].attachments[0]).toMatchObject({ name: 'trip-1.jpg', size: 9, file: expect.stringMatching(/^attachments\//) })
    expect(raw[1]).toMatchObject({ kind: 'reaction', target: m.id })
    expect((await readThread(home, BOT, 'trip')).map(x => x.id)).toEqual([m.id])
    expect((await listThreads(home, BOT)).map(t => t.id)).toEqual(['trip'])
    expect(existsSync(join(home, 'channels', BOT, 'web', 'threads', 'trip.jsonl'))).toBe(false)
  })

  test('the note: only an absolute folder counts; removing it goes back to today\'s store', () => {
    const { home, botDir } = setup()
    const dir = chatDir(home, BOT)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'store.json'), JSON.stringify({ botDir: 'relative/path' }))
    expect(readWebStore(dir)).toBeNull()
    writeWebStore(dir, botDir)
    expect(readWebStore(dir)).toBe(botDir)
    writeWebStore(dir, null)
    expect(threadsDir(home, BOT)).toBe(join(dir, 'threads'))
  })

  test('the one-time import: copies each thread (scanned), adds only what is missing, and again adds nothing', async () => {
    const { home, botDir } = setup()
    const old = join(chatDir(home, BOT), 'threads')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'main.jsonl'), [
      { direction: 'in', text: `key ${fakeGh()}`, ts: TS, id: 'a1' },
      { direction: 'out', text: 'ok', ts: TS, id: 'a2' },
      { kind: 'reaction', target: 'a2', emoji: '👍', by: 'human', ts: TS, text: '' },
    ].map(l => JSON.stringify(l) + '\n').join(''))
    writeFileSync(join(botDir, 'placeholder'), '')
    const h = new History({ botDir, lock: spyLock().lock })
    expect(await importWebThreads(old, h)).toEqual({ copied: ['main'], merged: [] })
    const file = join(botDir, 'history', 'web', 'main.jsonl')
    const first = readFileSync(file, 'utf8')
    expect(lines(file).map(l => l.id ?? l.kind)).toEqual(['a1', 'a2', 'reaction'])
    expect(first).not.toContain(fakeGh())
    expect(await importWebThreads(old, h)).toEqual({ copied: [], merged: [] })
    expect(readFileSync(file, 'utf8')).toBe(first)
    // A line written to the old store later is brought over once.
    writeFileSync(join(old, 'main.jsonl'), readFileSync(join(old, 'main.jsonl'), 'utf8') + JSON.stringify({ direction: 'in', text: 'late', ts: TS, id: 'a3' }) + '\n')
    expect(await importWebThreads(old, h)).toEqual({ copied: [], merged: ['main'] })
    expect(await importWebThreads(old, h)).toEqual({ copied: [], merged: [] })
    expect(lines(file).map(l => l.id ?? l.kind)).toEqual(['a1', 'a2', 'reaction', 'a3'])
  })
})

describe('the channels write the shared layout (servers run for real)', () => {
  test('web: turned on, the threads move in, the dashboard is told, and a reply lands in history/web', async () => {
    const { home, botDir } = setup()
    const m = await appendMessage(home, BOT, 'main', 'in', 'hello')
    await writeFile(join(chatDir(home, BOT), '.server-state.json'), JSON.stringify({ processed: { main: 1 } }))
    const s = startChannelServer('channels/web/server.ts', { BOT_NAME: BOT, SEEYOURAI_HOME: home, BOT_DIR: botDir, HISTORY_TO_REPO: 'on' })
    try {
      await s.handshake()
      await s.logged('web channel: up as')
      expect(readWebStore(chatDir(home, BOT))).toBe(botDir)
      await s.call('tools/call', { name: 'reply', arguments: { thread: 'main', text: `done; key ${fakeGh()}` } })
      const got = lines(join(botDir, 'history', 'web', 'main.jsonl'))
      expect(got.map(l => l.direction)).toEqual(['in', 'out'])
      expect(got[0].id).toBe(m.id)
      expect(got[1]).toMatchObject({ redacted: true })
      expect(got[1].text).not.toContain(fakeGh())
      // The Chat view reads the same file, and the old message was not delivered again.
      expect((await readThread(home, BOT, 'main')).map(x => x.direction)).toEqual(['in', 'out'])
      await s.settled()
      expect(s.delivered()).toEqual([])
    } finally {
      await s.stop()
    }
  })

  test('web: off, it writes today\'s store and removes a note left from before', async () => {
    const { home, botDir } = setup()
    writeWebStore(chatDir(home, BOT), botDir)
    const s = startChannelServer('channels/web/server.ts', { BOT_NAME: BOT, SEEYOURAI_HOME: home, BOT_DIR: botDir, HISTORY_TO_REPO: 'off' })
    try {
      await s.handshake()
      await s.logged('web channel: up as')
      expect(readWebStore(chatDir(home, BOT))).toBeNull()
      await s.call('tools/call', { name: 'reply', arguments: { thread: 'main', text: 'hi' } })
      expect(lines(join(home, 'channels', BOT, 'web', 'threads', 'main.jsonl')).map(l => l.text)).toEqual(['hi'])
      expect(existsSync(join(botDir, 'history'))).toBe(false)
    } finally {
      await s.stop()
    }
  })

  test('mail: what it sends and what it is delivered, in history/mail/<conversation>', async () => {
    const { home, botDir } = setup()
    const mailRoot = join(home, 'mail')
    for (const d of [`${BOT}/inbox`, `${BOT}/seen`, 'peerbot/inbox']) await mkdir(join(mailRoot, d), { recursive: true })
    const s = startChannelServer('channels/mail/server.ts', { BOT_NAME: BOT, BOT_MAIL_DIR: mailRoot, SEEYOURAI_HOME: home, BOT_DIR: botDir, HISTORY_TO_REPO: 'on' })
    try {
      await s.handshake()
      await s.logged('mail: up as')
      await s.call('tools/call', { name: 'send_mail', arguments: { to: 'peerbot', subject: 'plan', body: 'shall we?', conversation_id: 'conv1' } })
      const tmp = join(mailRoot, BOT, 'inbox', '.1-in000001.json.tmp')
      await writeFile(tmp, JSON.stringify({ from: 'peerbot', to: BOT, subject: 'Re: plan', body: `yes; key ${fakeGh()}`, text: 'yes', id: 'in000001', ts: TS, hops: 2, conversation_id: 'conv1' }))
      await rename(tmp, join(mailRoot, BOT, 'inbox', '1-in000001.json'))
      await s.until(() => s.delivered().length, 'the mail')
      const file = join(botDir, 'history', 'mail', 'conv1.jsonl')
      // Written beside delivery, not on its path, by a real server process: there is no event to
      // wait on, so poll the file against a deadline. Counting round trips (as this once did) does
      // not bound the time, and on a loaded machine they all finish before the write lands. The
      // wait ends the moment the line is there; the generous deadline only matters when it fails.
      const deadline = Date.now() + 30_000
      while (lines(file).length < 2 && Date.now() < deadline) {
        await s.settled()
        await Bun.sleep(5)
      }
      const got = lines(file)
      expect(got.map(l => [l.from, l.to, l.subject])).toEqual([[BOT, 'peerbot', 'plan'], ['peerbot', BOT, 'Re: plan']])
      expect(got[1]).toMatchObject({ id: 'in000001', redacted: true })
      expect(got[1].body).not.toContain(fakeGh())
    } finally {
      await s.stop()
    }
  })
  test('the import copies archives as they are, never overwrites one, and merges only the live file', async () => {
    const { home, botDir } = setup()
    const old = join(chatDir(home, BOT), 'threads')
    mkdirSync(join(old, 'main.archive'), { recursive: true })
    const month = [{ direction: 'in', text: 'old month', ts: TS, id: 'o1' }, { direction: 'out', text: 'ok', ts: TS, id: 'o2' }].map(l => JSON.stringify(l) + '\n').join('')
    writeFileSync(join(old, 'main.archive', '2026-11.jsonl'), month)
    writeFileSync(join(old, 'main.archive', '2026-11.meta.json'), JSON.stringify({ messages: 2, firstTs: TS, lastTs: TS, title: 'old month', bytes: Buffer.byteLength(month) }))
    const secret = [{ direction: 'in', text: `key ${fakeGh()}`, ts: TS, id: 'o3' }].map(l => JSON.stringify(l) + '\n').join('')
    writeFileSync(join(old, 'main.archive', '2026-12.jsonl'), secret)
    writeFileSync(join(old, 'main.archive', '2026-12.meta.json'), JSON.stringify({ messages: 1, firstTs: TS, lastTs: TS, title: 't', bytes: Buffer.byteLength(secret) }))
    writeFileSync(join(old, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'live', ts: TS, id: 'l1' }) + '\n')
    // A thread with only an archive.
    mkdirSync(join(old, 'solo.archive'), { recursive: true })
    writeFileSync(join(old, 'solo.archive', '2026-11.jsonl'), month)
    writeFileSync(join(botDir, 'placeholder'), '')
    const h = new History({ botDir, lock: spyLock().lock })
    expect((await importWebThreads(old, h)).copied.sort()).toEqual(['main', 'solo'])
    const dest = join(botDir, 'history', 'web')
    expect(readFileSync(join(dest, 'main.archive', '2026-11.jsonl'), 'utf8')).toBe(month) // byte for byte
    expect(readFileSync(join(dest, 'main.archive', '2026-11.meta.json'), 'utf8')).toBe(readFileSync(join(old, 'main.archive', '2026-11.meta.json'), 'utf8'))
    const scanned = readFileSync(join(dest, 'main.archive', '2026-12.jsonl'), 'utf8')
    expect(scanned).not.toContain(fakeGh()) // the secret scan still applies
    expect(existsSync(join(dest, 'main.archive', '2026-12.meta.json'))).toBe(false)
    expect(existsSync(join(dest, 'solo.archive', '2026-11.jsonl'))).toBe(true)
    expect(existsSync(join(dest, 'solo.jsonl'))).toBe(false)
    // An archive that is there is left alone; only the live file takes new lines.
    writeFileSync(join(dest, 'main.archive', '2026-11.jsonl'), 'kept\n')
    writeFileSync(join(old, 'main.jsonl'), readFileSync(join(old, 'main.jsonl'), 'utf8') + JSON.stringify({ direction: 'in', text: 'later', ts: TS, id: 'l2' }) + '\n')
    expect(await importWebThreads(old, h)).toEqual({ copied: [], merged: ['main'] })
    expect(readFileSync(join(dest, 'main.archive', '2026-11.jsonl'), 'utf8')).toBe('kept\n')
    expect(lines(join(dest, 'main.jsonl')).map(l => l.id)).toEqual(['l1', 'l2'])
  })
  test('the import after the source rolled: lines the destination already has in its live file are not copied again, and a second run changes nothing', async () => {
    const { home, botDir } = setup()
    const old = join(chatDir(home, BOT), 'threads')
    mkdirSync(old, { recursive: true })
    const rec = (id: string) => JSON.stringify({ direction: 'in', text: `text ${id}`, ts: TS, id }) + '\n'
    writeFileSync(join(old, 'main.jsonl'), rec('p1') + rec('p2'))
    writeFileSync(join(botDir, 'placeholder'), '')
    const h = new History({ botDir, lock: spyLock().lock })
    expect((await importWebThreads(old, h)).copied).toEqual(['main'])
    // The source then rolls: p1 p2 p3 go to an archive, a new live file starts with p4.
    mkdirSync(join(old, 'main.archive'), { recursive: true })
    writeFileSync(join(old, 'main.archive', '2026-12.jsonl'), rec('p1') + rec('p2') + rec('p3'))
    writeFileSync(join(old, 'main.jsonl'), rec('p4'))
    await importWebThreads(old, h)
    const dest = join(botDir, 'history', 'web')
    const ids = () => [...lines(join(dest, 'main.jsonl')), ...lines(join(dest, 'main.archive', '2026-12.jsonl'))].map(l => l.id).sort()
    expect(ids()).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(lines(join(dest, 'main.archive', '2026-12.jsonl')).map(l => l.id)).toEqual(['p3'])
    const before = [readFileSync(join(dest, 'main.jsonl'), 'utf8'), readFileSync(join(dest, 'main.archive', '2026-12.jsonl'), 'utf8')]
    expect(await importWebThreads(old, h)).toEqual({ copied: [], merged: [] })
    expect([readFileSync(join(dest, 'main.jsonl'), 'utf8'), readFileSync(join(dest, 'main.archive', '2026-12.jsonl'), 'utf8')]).toEqual(before)
    // An archive whose every line is already there is not written at all.
    writeFileSync(join(old, 'main.archive', '2026-11.jsonl'), rec('p1') + rec('p2'))
    await importWebThreads(old, h)
    expect(existsSync(join(dest, 'main.archive', '2026-11.jsonl'))).toBe(false)
    expect(ids()).toEqual(['p1', 'p2', 'p3', 'p4'])
  })
})
