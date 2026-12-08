// The migrations runner: dry run, once-only, failure, ordering. A temp home and an injected clock only.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brainFile, checkMigrations, describeResults, runMigrations, type Migration } from '../src/lib/core/migrations.ts'
import { MIGRATIONS } from '../src/migrations/index.ts'
import { mkdtempSync } from './tmp'

let home: string
beforeEach(() => { home = realpathSync(mkdtempSync(join(tmpdir(), 'syai-migrate-'))) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const ctx = () => ({ home, version: '2026.12.99' })
const now = () => new Date('2026-12-08T12:00:00Z')
const applied = () => (JSON.parse(readFileSync(brainFile(home), 'utf8')).applied as { id: string }[]).map(a => a.id)

function fake(id: string, log: string[], fail = false): Migration {
  return { id, description: id, dryRun: async () => [`would ${id}`], run: async () => { log.push(id); if (fail) throw new Error(`${id} broke`); return [`did ${id}`] } }
}

describe('migrations', () => {
  test('the shipped list is well formed and starts with 001', () => {
    checkMigrations(MIGRATIONS)
    expect(MIGRATIONS[0]!.id).toBe('001-record-brain-version')
  })

  test('a dry run reports and changes nothing', async () => {
    const log: string[] = []
    const r = await runMigrations([fake('001-a', log)], ctx(), { dry: true, now })
    expect(r).toEqual([{ id: '001-a', status: 'would-apply', lines: ['would 001-a'] }])
    expect(log).toEqual([])
    expect(readdirSync(home)).toEqual([])
    expect(describeResults(r, true).lines.at(-1)).toBe('Dry run: nothing was changed.')
  })

  test('a run applies once and records it; a second run is a no-op', async () => {
    const log: string[] = []
    const list = [fake('001-a', log)]
    expect((await runMigrations(list, ctx(), { now }))[0]!.status).toBe('applied')
    expect(JSON.parse(readFileSync(brainFile(home), 'utf8')).applied).toEqual([{ id: '001-a', at: '2026-12-08T12:00:00.000Z', version: '2026.12.99' }])
    expect(await runMigrations(list, ctx(), { now })).toEqual([])
    expect(log).toEqual(['001-a'])
  })

  test('a failure stops the run and is not recorded; the next run retries it', async () => {
    const log: string[] = []
    const r = await runMigrations([fake('001-a', log), fake('002-b', log, true), fake('003-c', log)], ctx(), { now })
    expect(r.map(x => x.status)).toEqual(['applied', 'failed'])
    expect(r[1]!.error).toBe('002-b broke')
    expect(applied()).toEqual(['001-a'])
    expect(describeResults(r, false).code).toBe(1)
    const again = await runMigrations([fake('001-a', log), fake('002-b', log), fake('003-c', log)], ctx(), { now })
    expect(again.map(x => x.id)).toEqual(['002-b', '003-c'])
    expect(applied()).toEqual(['001-a', '002-b', '003-c'])
  })

  test('migrations run in id order, and a misordered or repeated list is refused', async () => {
    const log: string[] = []
    await runMigrations([fake('001-a', log), fake('002-b', log), fake('010-c', log)], ctx(), { now })
    expect(log).toEqual(['001-a', '002-b', '010-c'])
    expect(() => checkMigrations([fake('002-b', []), fake('001-a', [])])).toThrow('listed after')
    expect(() => checkMigrations([fake('001-a', []), fake('001-a', [])])).toThrow('twice')
    expect(() => checkMigrations([fake('1-a', [])])).toThrow('NNN-name')
  })

  test('a brain.json that cannot be read is left alone and nothing runs', async () => {
    writeFileSync(brainFile(home), '{oops')
    const log: string[] = []
    await expect(runMigrations([fake('001-a', log)], ctx(), { now })).rejects.toThrow('not valid JSON')
    expect(log).toEqual([])
    expect(readFileSync(brainFile(home), 'utf8')).toBe('{oops')
  })

  test('the real 001 records itself and touches no other file', async () => {
    const r = await runMigrations(MIGRATIONS, ctx(), { now })
    expect(r[0]).toMatchObject({ id: '001-record-brain-version', status: 'applied' })
    expect(readdirSync(home)).toEqual(['brain.json'])
    expect(existsSync(brainFile(home))).toBe(true)
  })
})
