import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  checkDescription,
  DESCRIPTION_KEY,
  DESCRIPTION_MAX,
  descriptionOf,
  INSTRUCTIONS_MAX_BYTES,
  readInstructions,
  readSection,
  writeInstructions,
  writeSection,
} from '../src/lib/bot/about.ts'
import { aboutRoutes } from '../src/commands/about-routes.ts'

function withTempHome(fn: (home: string, botDir: string) => Promise<void> | void): Promise<void> | void {
  const home = mkdtempSync(join(tmpdir(), 'sya-about-'))
  const botsDir = join(home, 'bots')
  const botDir = join(home, 'checkouts', 'helperbot')
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(botDir, { recursive: true })
  writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${botDir}\nTMUX_SESSION=helperbot\n`)
  const cleanup = () => rmSync(home, { recursive: true, force: true })
  try {
    const res = fn(home, botDir)
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(cleanup)
    }
    cleanup()
  } catch (e) {
    cleanup()
    throw e
  }
}

describe('description validation', () => {
  test('normalizes whitespace and rejects overlong descriptions', () => {
    expect(checkDescription('  Helps\n  with   the garden  ')).toEqual({ ok: true, description: 'Helps with the garden' })
    expect(checkDescription('   ')).toEqual({ ok: true, description: null })
    expect(checkDescription(null)).toEqual({ ok: true, description: null })
    expect(checkDescription(123)).toEqual({ ok: false, error: 'a description is text' })
    expect(checkDescription('x'.repeat(DESCRIPTION_MAX + 1))).toEqual({
      ok: false,
      error: `a description is at most ${DESCRIPTION_MAX} characters`,
    })
    expect(descriptionOf({ [DESCRIPTION_KEY]: '  Keeps  notes  ' })).toBe('Keeps notes')
  })
})

describe('section read / replace / create', () => {
  const sample = [
    '# Helperbot',
    '',
    '## Purpose',
    '',
    'Helps with garden tasks and reminders.',
    '',
    '### Details',
    'Watering schedule lives in memory.',
    '',
    '## Personality',
    '',
    'Warm, concise, practical.',
    '',
    '## Memory',
    '',
    '```md',
    '## Purpose',
    'Inside code fence — must not match.',
    '```',
    '',
    'Keep notes in memory/MEMORY.md.',
    '',
  ].join('\n')

  test('reads Purpose and Personality including subheadings, ignoring code fences', () => {
    expect(readSection(sample, 'purpose')).toBe(
      'Helps with garden tasks and reminders.\n\n### Details\nWatering schedule lives in memory.',
    )
    expect(readSection(sample, 'personality')).toBe('Warm, concise, practical.')
  })

  test('replaces only the targeted section and leaves the rest of the file byte-for-byte intact', () => {
    const updated = writeSection(sample, 'purpose', 'Tracks seedlings and frost dates.')
    expect(readSection(updated, 'purpose')).toBe('Tracks seedlings and frost dates.')
    expect(readSection(updated, 'personality')).toBe('Warm, concise, practical.')
    expect(updated).toContain('## Memory\n\n```md\n## Purpose\nInside code fence — must not match.\n```\n\nKeep notes in memory/MEMORY.md.\n')
  })

  test('creates missing section right after the first heading', () => {
    const minimal = '# Helperbot\n\n## Memory\n\nKeep notes.\n'
    const withPurpose = writeSection(minimal, 'purpose', 'Plans weekly chores.')
    expect(withPurpose).toBe('# Helperbot\n\n## Purpose\n\nPlans weekly chores.\n\n## Memory\n\nKeep notes.\n')

    const withBoth = writeSection(withPurpose, 'personality', 'Direct and calm.')
    expect(readSection(withBoth, 'purpose')).toBe('Plans weekly chores.')
    expect(readSection(withBoth, 'personality')).toBe('Direct and calm.')
    expect(withBoth).toContain('## Memory\n\nKeep notes.\n')
  })

  test('does not create an empty section when missing', () => {
    const minimal = '# Helperbot\n\n## Memory\n\nKeep notes.\n'
    expect(writeSection(minimal, 'purpose', '   ')).toBe(minimal)
  })
})

describe('instruction file IO, conflict detection, and size limit', () => {
  test('prefers AGENTS.md over CLAUDE.md, falls back to CLAUDE.md', async () => {
    await withTempHome(async (_home, botDir) => {
      writeFileSync(join(botDir, 'CLAUDE.md'), '# Helper\n\n## Purpose\n\nFrom CLAUDE.\n')
      const claudeSnap = await readInstructions(botDir)
      expect(claudeSnap.file).toBe('CLAUDE.md')
      expect(claudeSnap.purpose).toBe('From CLAUDE.')

      writeFileSync(join(botDir, 'AGENTS.md'), '# Helper\n\n## Purpose\n\nFrom AGENTS.\n')
      const agentsSnap = await readInstructions(botDir)
      expect(agentsSnap.file).toBe('AGENTS.md')
      expect(agentsSnap.purpose).toBe('From AGENTS.')
    })
  })

  test('refuses write with 409 when file changed on disk since loaded', async () => {
    await withTempHome(async (_home, botDir) => {
      const file = join(botDir, 'AGENTS.md')
      writeFileSync(file, '# Helper\n\n## Purpose\n\nOriginal.\n')
      const snap = await readInstructions(botDir)
      writeFileSync(file, '# Helper\n\n## Purpose\n\nEdited externally.\n')

      await expect(
        writeInstructions(botDir, snap.hash!, { kind: 'section', section: 'purpose', value: 'Mine.' }),
      ).rejects.toMatchObject({ status: 409 })
      expect(readFileSync(file, 'utf8')).toContain('Edited externally.')
    })
  })

  test('marks files over 256 KB as read-only and refuses writes', async () => {
    await withTempHome(async (_home, botDir) => {
      const file = join(botDir, 'AGENTS.md')
      writeFileSync(file, '# Helper\n' + 'a'.repeat(INSTRUCTIONS_MAX_BYTES + 10))
      const snap = await readInstructions(botDir)
      expect(snap.tooLarge).toBe(true)
      expect(snap.content).toBeNull()
      expect(snap.hash).toBeNull()

      await expect(
        writeInstructions(botDir, 'any-hash', { kind: 'full', content: 'small' }),
      ).rejects.toMatchObject({ status: 413 })
    })
  })
})

describe('aboutRoutes', () => {
  const call = (home: string, method: string, path: string, body?: unknown, access: 'full' | 'login' = 'full') => {
    const url = new URL(`http://127.0.0.1${path}`)
    const req = new Request(url.toString(), {
      method,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    return aboutRoutes(req, url, { access }, { seeyouraiHome: home })
  }

  test('GET and POST description, section, and full instructions with access guard and conflict check', async () => {
    await withTempHome(async (home, botDir) => {
      const mdPath = join(botDir, 'AGENTS.md')
      writeFileSync(mdPath, '# Helperbot\n\n## Purpose\n\nInitial purpose.\n\n## Notes\n\nKeep this.\n')

      // Read-only device: GET allowed with canEdit=false, POST refused with 403
      const roGet = await call(home, 'GET', '/api/bot/helperbot/about', undefined, 'login')
      expect(roGet?.status).toBe(200)
      const roData = await roGet!.json() as { canEdit: boolean; instructions: { file: string; path: string; purpose: string; hash: string } }
      expect(roData.canEdit).toBe(false)
      expect(roData.instructions.file).toBe('AGENTS.md')
      expect(roData.instructions.path).toBe(mdPath)
      expect(roData.instructions.purpose).toBe('Initial purpose.')

      const roPost = await call(home, 'POST', '/api/bot/helperbot/about', { kind: 'description', description: 'Nope' }, 'login')
      expect(roPost?.status).toBe(403)

      // Full access: save description
      const descRes = await call(home, 'POST', '/api/bot/helperbot/about', { kind: 'description', description: 'Garden & household helper' })
      expect(descRes?.status).toBe(200)
      const descJson = await descRes!.json() as { description: string }
      expect(descJson.description).toBe('Garden & household helper')
      expect(readFileSync(join(home, 'bots', 'helperbot.env'), 'utf8')).toContain('BOT_DESCRIPTION=')

      // Save Personality section (creates it)
      const secRes = await call(home, 'POST', '/api/bot/helperbot/about', {
        kind: 'section',
        section: 'personality',
        value: 'Calm and practical.',
        hash: roData.instructions.hash,
      })
      expect(secRes?.status).toBe(200)
      const secJson = await secRes!.json() as { instructions: { personality: string; purpose: string; hash: string; content: string } }
      expect(secJson.instructions.personality).toBe('Calm and practical.')
      expect(secJson.instructions.purpose).toBe('Initial purpose.')
      expect(secJson.instructions.content).toContain('## Notes\n\nKeep this.')

      // Stale hash is rejected with 409
      const staleRes = await call(home, 'POST', '/api/bot/helperbot/about', {
        kind: 'instructions',
        content: '# Overwrite',
        hash: roData.instructions.hash,
      })
      expect(staleRes?.status).toBe(409)

      // Fresh hash succeeds
      const fullRes = await call(home, 'POST', '/api/bot/helperbot/about', {
        kind: 'instructions',
        content: '# Helperbot\n\n## Purpose\n\nUpdated whole file.\n',
        hash: secJson.instructions.hash,
      })
      expect(fullRes?.status).toBe(200)
      expect(readFileSync(mdPath, 'utf8')).toBe('# Helperbot\n\n## Purpose\n\nUpdated whole file.\n')

      // Unknown agent returns 404
      const missingRes = await call(home, 'GET', '/api/bot/nobody/about')
      expect(missingRes?.status).toBe(404)
    })
  })
})
