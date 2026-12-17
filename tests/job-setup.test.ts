// The parser for a repo's .seeyourai/job.json: pure over the file text.
import { describe, expect, test } from 'bun:test'
import { DEFAULT_SETUP_TIMEOUT_S, MAX_JOB_JSON_BYTES, parseJobSetup } from '../src/lib/jobs/job-setup.ts'

const ok = (o: unknown) => parseJobSetup(JSON.stringify(o))
const err = (o: unknown) => { const r = typeof o === 'string' ? parseJobSetup(o) : ok(o); if (r.ok) throw new Error('expected a refusal'); return r.error }

describe('parseJobSetup', () => {
  test('the smallest file: a command, default timeout of 15 minutes, no hosts', () => {
    const r = ok({ setup: { run: 'bun install' } })
    expect(r).toEqual({ ok: true, setup: { run: 'bun install', hosts: [], timeoutSec: DEFAULT_SETUP_TIMEOUT_S }, preview: null })
    expect(DEFAULT_SETUP_TIMEOUT_S).toBe(900)
  })
  test('everything given', () => {
    const r = ok({ setup: { run: 'bun install', cache: { key: ['bun.lock'], paths: ['node_modules', 'packages/a/node_modules'] }, hosts: ['Registry.Example.org'], timeout: '30m' } })
    expect(r).toEqual({ ok: true, setup: { run: 'bun install', cache: { key: ['bun.lock'], paths: ['node_modules', 'packages/a/node_modules'] }, hosts: ['registry.example.org'], timeoutSec: 1800 }, preview: null })
  })
  test('timeouts: seconds, minutes, hours, bare numbers; over 30 minutes and nonsense refused', () => {
    const t = (timeout: unknown) => ok({ setup: { run: 'x', timeout } })
    expect(t('90s')).toMatchObject({ setup: { timeoutSec: 90 } })
    expect(t('5m')).toMatchObject({ setup: { timeoutSec: 300 } })
    expect(t('120')).toMatchObject({ setup: { timeoutSec: 120 } })
    expect(t('1h')).toMatchObject({ ok: false })
    expect(t('31m')).toMatchObject({ ok: false })
    expect(t('0s')).toMatchObject({ ok: false })
    expect(t('soon')).toMatchObject({ ok: false })
    expect(t(600)).toMatchObject({ ok: false })
  })
  test('size cap: 8 KB', () => {
    const pad = ' '.repeat(MAX_JOB_JSON_BYTES)
    expect(err(`{"setup":{"run":"x"}}${pad}`)).toContain('larger than 8 KB')
    expect(parseJobSetup(`{"setup":{"run":"x"}}${' '.repeat(100)}`).ok).toBe(true)
  })
  test('not JSON, not an object, no setup', () => {
    expect(err('{nope')).toContain('not valid JSON')
    expect(err('[]')).toContain('JSON object')
    expect(err('null')).toContain('JSON object')
    expect(err({})).toContain('"setup" is required')
    expect(err({ setup: 'bun install' })).toContain('"setup" is required')
  })
  test('unknown keys refused at every level', () => {
    expect(err({ setup: { run: 'x' }, extra: 1 })).toContain('unknown key "extra"')
    expect(err({ setup: { run: 'x', env: {} } })).toContain('unknown key "env"')
    expect(err({ setup: { run: 'x', cache: { key: ['a'], paths: ['b'], ttl: 1 } } })).toContain('unknown key "ttl"')
  })
  test('run: required, non-empty, one line, under 1000 characters', () => {
    expect(err({ setup: {} })).toContain('setup.run is required')
    expect(err({ setup: { run: '   ' } })).toContain('setup.run is required')
    expect(err({ setup: { run: 5 } })).toContain('setup.run is required')
    expect(err({ setup: { run: 'a\nb' } })).toContain('single line')
    expect(err({ setup: { run: 'a'.repeat(1001) } })).toContain('1000 characters')
    expect(ok({ setup: { run: 'a'.repeat(1000) } }).ok).toBe(true)
  })
  test('cache paths: relative, no .., no absolute, no empty lists', () => {
    const c = (cache: unknown) => err({ setup: { run: 'x', cache } })
    expect(c({ key: ['a'], paths: ['/etc'] })).toContain('relative')
    expect(c({ key: ['a'], paths: ['~/x'] })).toContain('relative')
    expect(c({ key: ['a'], paths: ['../x'] })).toContain("'..'")
    expect(c({ key: ['a'], paths: ['a/../../x'] })).toContain("'..'")
    expect(c({ key: ['/abs'], paths: ['a'] })).toContain('setup.cache.key')
    expect(c({ key: [], paths: ['a'] })).toContain('non-empty list')
    expect(c({ key: ['a'] })).toContain('setup.cache.paths')
    expect(c('node_modules')).toContain('object')
    expect(c({ key: ['a'], paths: [''] })).toContain('non-empty string')
  })
  test('hosts go through the allowed-hosts validator', () => {
    expect(err({ setup: { run: 'x', hosts: ['localhost.local'] } })).toContain('setup.hosts')
    expect(err({ setup: { run: 'x', hosts: ['10.0.0.1'] } })).toContain('not a host name')
    expect(err({ setup: { run: 'x', hosts: 'github.com' } })).toContain('setup.hosts')
    expect(ok({ setup: { run: 'x', hosts: ['github.com', 'github.com'] } })).toMatchObject({ setup: { hosts: ['github.com'] } })
  })

  test('a preview alone, or with setup; it serves on a Unix socket only', () => {
    expect(ok({ preview: { run: 'node serve.js' } })).toEqual({ ok: true, setup: null, preview: { run: 'node serve.js' } })
    expect(ok({ preview: { run: 'node serve.js', listen: 'socket' } })).toEqual({ ok: true, setup: null, preview: { run: 'node serve.js' } })
    expect(ok({ setup: { run: 'bun install' }, preview: { run: 'x' } })).toMatchObject({ setup: { run: 'bun install' }, preview: { run: 'x' } })
  })

  test('no TCP form: listen "port" is refused, saying why', () => {
    expect(err({ preview: { run: 'bun run dev --port $PORT', listen: 'port' } })).toContain('cannot pin a TCP listener to loopback')
  })

  test('a bad preview is refused like a bad setup', () => {
    expect(err({ preview: 'bun run dev' })).toContain('"preview" must be an object')
    expect(err({ preview: {} })).toContain('preview.run is required')
    expect(err({ preview: { run: 'a\nb' } })).toContain('single line')
    expect(err({ preview: { run: 'x', listen: 'lan' } })).toContain('preview.listen')
    expect(err({ preview: { run: 'x', host: '0.0.0.0' } })).toContain('unknown key "host"')
  })
})
