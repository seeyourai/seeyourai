// Where the hook sends: only an http loopback TELEGRAM_API_ROOT is ever used, and the token is read
// from the state folder's .env the way the channel reads it.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { telegramOut, telegramTarget } from '../src/lib/channels/telegram-typed.ts'
import { mkdtempSync } from './tmp'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function state(envFile?: string): string {
  const d = mkdtempSync(join(tmpdir(), 'syai-tgtarget-'))
  dirs.push(d)
  mkdirSync(d, { recursive: true })
  if (envFile !== undefined) writeFileSync(join(d, '.env'), envFile)
  return d
}

const API = 'https://api.telegram.org'
const BAD = [
  'http://127.0.0.1.attacker.example', 'http://localhost@evil.com', 'http://localhost:80@evil.com/', 'http://127.0.0.1:1@evil.com',
  'http://[::1]@evil.com', 'http://[::1].evil.com', 'https://127.0.0.1', 'http://127.0.0.1#@evil.com', 'http://127.0.0.1?@evil.com',
  'http://127.0.0.1\\@evil.com', 'http://localhost\t.evil.com', 'http://local\thost.evil.com',
  'http://localhost\n.evil.com', 'http://[::ffff:7f00:1]', 'http://0x7f000001', 'http://127.1', 'HTTP://evil.com', 'http://localhost.', 'https://evil.example',
]
const GOOD = ['http://localhost/\\\\evil.com', 'http://127.0.0.1', 'http://127.0.0.1:8080', 'http://localhost:1/x', 'http://[::1]:9', 'http://localhost//x', 'http://127.0.0.1/\n@evil.com']

describe('telegramTarget', () => {
  test.each(BAD)('%j is ignored: the real API is used', root => {
    expect(telegramTarget({ TELEGRAM_STATE_DIR: state(), TELEGRAM_BOT_TOKEN: 'TOK', TELEGRAM_API_ROOT: root })!.root).toBe(API)
  })
  test.each(GOOD)('%j is used, and still reaches loopback', root => {
    const t = telegramTarget({ TELEGRAM_STATE_DIR: state(), TELEGRAM_BOT_TOKEN: 'TOK', TELEGRAM_API_ROOT: root })!
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(`${t.root}/botTOK/sendMessage`).hostname)
  })
  test('no override: the real API', () => {
    expect(telegramTarget({ TELEGRAM_STATE_DIR: state(), TELEGRAM_BOT_TOKEN: 'TOK' })!.root).toBe(API)
  })
  test('an ignored root is logged once', () => {
    const lines: string[] = []
    const was = telegramOut.log
    telegramOut.log = l => void lines.push(l)
    try {
      for (let i = 0; i < 3; i++) telegramTarget({ TELEGRAM_STATE_DIR: state(), TELEGRAM_BOT_TOKEN: 'TOK', TELEGRAM_API_ROOT: 'https://evil.example' })
    } finally {
      telegramOut.log = was
    }
    expect(lines.length).toBeLessThanOrEqual(1)
    expect(lines.join('')).not.toContain('evil.example')
  })
})

describe('the token from the state folder', () => {
  test('a multi-line .env with the token not on the first line, and none in the env', () => {
    const d = state('# comment\nOTHER=1\nTELEGRAM_BOT_TOKEN=123:from-file\nMORE=x\n')
    expect(telegramTarget({ TELEGRAM_STATE_DIR: d })!.token).toBe('123:from-file')
  })
  test('the env wins; no token anywhere is no target', () => {
    expect(telegramTarget({ TELEGRAM_STATE_DIR: state('TELEGRAM_BOT_TOKEN=file'), TELEGRAM_BOT_TOKEN: 'env' })!.token).toBe('env')
    expect(telegramTarget({ TELEGRAM_STATE_DIR: state('OTHER=1\n') })).toBeNull()
  })
})
