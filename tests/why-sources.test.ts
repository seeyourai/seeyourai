// /why: the Sources block an agent ends an answer with (lib/bot/why-parse.ts), the check of each source against an invented
// agent folder (lib/bot/why-verify.ts), and the caps that keep the chips out of a member's chat.

import { describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseWhySources } from '../src/lib/bot/why-parse.ts'
import { verifyWhySources } from '../src/lib/bot/why-verify.ts'
import { FULL_CAPS, MEMBER_CAPS, withCaps } from '../src/ui/chat-caps.ts'
import { mkdtemp } from './tmp'

const good = `We read the numbers from the web analytics dashboard.

Sources:
- memory: memory/web-analytics-access.md
- skill: report-helper
- instruction: CLAUDE.md ('Reports go out on Mondays')
- chat: 2026-12-01 'use the weekly view'
- guess: (no source; my own reasoning)
`

describe('parseWhySources', () => {
  test('a good block: body without it, every kind', () => {
    const b = parseWhySources(good)!
    expect(b.body).toBe('We read the numbers from the web analytics dashboard.')
    expect(b.skipped).toBe(0)
    expect(b.sources).toEqual([
      { kind: 'memory', path: 'memory/web-analytics-access.md' },
      { kind: 'skill', name: 'report-helper' },
      { kind: 'instruction', file: 'CLAUDE.md', quote: 'Reports go out on Mondays' },
      { kind: 'chat', date: '2026-12-01', quote: 'use the weekly view' },
      { kind: 'guess' },
    ])
  })
  test('no block: null', () => {
    expect(parseWhySources('Just an answer.')).toBeNull()
    expect(parseWhySources('')).toBeNull()
  })
  test('text after the block means it is not the end of the message: null', () => {
    expect(parseWhySources('Hi\n\nSources:\n- guess: (x)\n\nAnything else?')).toBeNull()
  })
  test('malformed lines are skipped and counted; none usable: null', () => {
    const b = parseWhySources('A\nSources:\n- memory: memory/a.md\n- banana: nope\n- skill:\n- chat: 2026-12-01')!
    expect(b.sources).toEqual([{ kind: 'memory', path: 'memory/a.md' }])
    expect(b.skipped).toBe(3)
    expect(parseWhySources('A\nSources:\n- banana: nope')).toBeNull()
    expect(parseWhySources('A\nSources:\n')).toBeNull()
  })
  test('only a guess, with a bold heading and CRLF', () => {
    const b = parseWhySources('A\r\n\r\n**Sources:**\r\n- guess: (no source; my own reasoning)\r\n')!
    expect(b.sources).toEqual([{ kind: 'guess' }])
    expect(b.body).toBe('A')
  })
  test('curly quotes and a bare instruction file', () => {
    const b = parseWhySources('A\nSources:\n- instruction: AGENTS.md\n- chat: 2026-12-02 “said so”')!
    expect(b.sources).toEqual([{ kind: 'instruction', file: 'AGENTS.md' }, { kind: 'chat', date: '2026-12-02', quote: 'said so' }])
  })
})

describe('verifyWhySources', () => {
  test('one real note, one missing; skill, instruction and quote checks', async () => {
    const dir = await mkdtemp('why-')
    await mkdir(join(dir, 'memory'), { recursive: true })
    await writeFile(join(dir, 'memory', 'web-analytics-access.md'), '---\nname: x\n---\nUse the weekly view.\n')
    await writeFile(join(dir, 'CLAUDE.md'), 'You are helperbot.\nReports go out\n  on Mondays.\n')
    const r = await verifyWhySources([
      { kind: 'memory', path: 'memory/web-analytics-access.md' },
      { kind: 'memory', path: 'memory/made-up.md' },
      { kind: 'memory', path: 'memory/../CLAUDE.md' },
      { kind: 'memory', path: '/etc/hosts' },
      { kind: 'memory', path: 'CLAUDE.md' },
      { kind: 'skill', name: 'report-helper' },
      { kind: 'skill', name: 'ghost' },
      { kind: 'instruction', file: 'CLAUDE.md', quote: 'reports go out on mondays' },
      { kind: 'instruction', file: 'CLAUDE.md', quote: 'Never on Sundays' },
      { kind: 'instruction', file: 'AGENTS.md' },
      { kind: 'instruction', file: 'memory/web-analytics-access.md' },
      { kind: 'chat', date: '2026-12-01', quote: 'hi' },
      { kind: 'guess' },
    ], { dir, skills: new Set(['report-helper']) })
    expect(r.map(s => s.verified)).toEqual([true, false, false, false, false, true, false, true, false, false, false, null, null])
  })
  test('a link out of the folder is not followed', async () => {
    const dir = await mkdtemp('why-')
    const out = await mkdtemp('why-out-')
    await writeFile(join(out, 'secret.md'), 'outside')
    await mkdir(join(dir, 'memory'), { recursive: true })
    const { symlink } = await import('node:fs/promises')
    await symlink(join(out, 'secret.md'), join(dir, 'memory', 'link.md'))
    const r = await verifyWhySources([{ kind: 'memory', path: 'memory/link.md' }], { dir, skills: new Set() })
    expect(r[0]!.verified).toBe(false)
  })
})

describe('caps', () => {
  test('the owner sees sources, a member does not', () => {
    expect(FULL_CAPS.sources).toBe(true)
    expect(MEMBER_CAPS.sources).toBe(false)
    expect(withCaps({ sources: false }).sources).toBe(false)
  })
})
