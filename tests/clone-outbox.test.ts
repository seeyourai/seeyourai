import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloneNoteWithFiles } from '../src/lib/jobs/clone-files.ts'
import { instanceArgs, instanceHeader } from '../src/lib/jobs/instance.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'outbox-'))
  const outbox = join(base, 'i-aaaaaaaa.outbox')
  const out = join(base, 'elsewhere')
  const att = join(base, 'att')
  for (const d of [outbox, out, att]) mkdirSync(d)
  return { base, outbox, out, att }
}
const send = (s: ReturnType<typeof setup>, files: string[]) => cloneNoteWithFiles({ attachmentsDir: s.att, thread: 't1', text: 'chart', files, roots: [s.outbox], outbox: s.outbox })

describe('clone outbox', () => {
  test('a picture in the outbox is sent', () => {
    const s = setup(); const f = join(s.outbox, 'chart.png'); writeFileSync(f, PNG)
    expect(send(s, [f]).copies.length).toBe(1)
  })
  test('a file outside is refused with a message naming the outbox', () => {
    const s = setup(); const f = join(s.out, 'chart.png'); writeFileSync(f, PNG)
    expect(() => send(s, [f])).toThrow(s.outbox)
    expect(() => send(s, [f])).toThrow('send again')
  })
  test('a link in the outbox pointing outside is refused', () => {
    const s = setup(); const f = join(s.out, 'secret.png'); writeFileSync(f, PNG)
    const l = join(s.outbox, 'link.png'); symlinkSync(f, l)
    expect(() => send(s, [l])).toThrow(s.outbox)
  })
  test('the header, the launch flags and the tool text name the outbox', async () => {
    const h = instanceHeader({ id: 'i-aaaaaaaa', agent: 'helperbot', task: 'x', base: 'abc', address: 'helperbot+i-aaaaaaaa' }, undefined, undefined, undefined, '/demo/i-aaaaaaaa.outbox')
    expect(h).toContain('/demo/i-aaaaaaaa.outbox')
    const a = instanceArgs({ bin: 'claude', headerFile: '/h', toolServer: { command: 'x', args: [] }, outbox: '/demo/i-aaaaaaaa.outbox' })
    // Pre-trusted as a settings folder (no "trust this directory?" prompt), exactly this one, and not as `--add-dir`.
    expect(a).not.toContain('--add-dir')
    expect(JSON.parse(a[a.indexOf('--settings') + 1]!).permissions.additionalDirectories).toEqual(['/demo/i-aaaaaaaa.outbox'])
    const own = instanceArgs({ bin: 'claude', botCmd: `claude --settings '{"permissions":{"deny":["Bash"],"additionalDirectories":["/demo/shared"]}}'`, headerFile: '/h', toolServer: { command: 'x', args: [] }, outbox: '/demo/i-aaaaaaaa.outbox', stopHook: '{"hooks":{"Stop":[{"hooks":[]}]}}' })
    const merged = JSON.parse(own[own.indexOf('--settings') + 1]!)
    expect(merged.permissions).toEqual({ deny: ['Bash'], additionalDirectories: ['/demo/shared', '/demo/i-aaaaaaaa.outbox'] })
    expect(merged.hooks.Stop).toHaveLength(1)
    expect(own.filter(x => x === '--settings')).toHaveLength(1)
    expect(await Bun.file(join(import.meta.dir, '../src/commands/job-tools-server.ts')).text()).toContain('saved in your outbox folder')
  })
})
