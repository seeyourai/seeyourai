// Skill-use counting, archive/restore and tidy (skills/usage.ts, skill-archive.ts, `seeyourai skills tidy`).
// Temp homes, invented transcripts, an injected clock.

import { describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runSkills } from '../src/skills/command.ts'
import { skillUsageCheck } from '../src/skills/usage-check.ts'
import { archiveSkill, restoreSkill } from '../src/skills/archive.ts'
import { newSkill, patchSkill } from '../src/skills/write.ts'
import { skillSourcesOf } from '../src/skills/sources.ts'
import { usageText } from '../src/skills/view.ts'
import { countSkillUsage, readUsage } from '../src/skills/usage.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { mkdtemp } from './tmp'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-11T12:00:00Z')

const use = (name: string, input: Record<string, unknown>, ts: string) =>
  JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', name, input }] } }) + '\n'
let nextId = 0
const skillCall = (skill: string, ts: string, id = `toolu_${nextId++}`) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }] } }) + '\n'
const readCall = (path: string, ts: string) => use('Read', { file_path: path }, ts)

function mkSkill(dir: string, name: string, ageDays = 0): void {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} skill\n---\n`)
  const t = (NOW - ageDays * DAY) / 1000
  utimesSync(join(dir, name, 'SKILL.md'), t, t)
}

async function rig(fn: (r: { home: string; bot: string; projects: string; transcript: (file: string, text: string) => string; env: Record<string, string> }) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'syai-skillusage-'))
  const home = join(root, 'home'); const bot = join(root, 'brain', 'agents', 'helperbot'); const projects = join(root, 'projects')
  mkdirSync(join(home, 'bots'), { recursive: true }); mkdirSync(bot, { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${bot}\nBOT_CMD=true\n`)
  const dir = join(projects, escapeCwd(realpathSync(bot)))
  mkdirSync(dir, { recursive: true })
  const transcript = (file: string, text: string) => { mkdirSync(join(dir, file, '..'), { recursive: true }); appendFileSync(join(dir, file), text); return join(dir, file) }
  await fn({ home, bot, projects, transcript, env: { SEEYOURAI_BRAIN_ROOT: join(root, 'brain') } })
}

describe('counting uses', () => {
  test('counts Skill calls and SKILL.md reads by the line\'s own day', async () => {
    await rig(async ({ home, bot, projects, transcript }) => {
      transcript('a.jsonl', skillCall('garden-log', '2026-12-10T09:00:00Z') + skillCall('garden-log', '2026-12-10T10:00:00Z')
        + readCall('/home/demo/helperbot/.agents/skills/weekly-plan/SKILL.md', '2026-12-11T08:00:00Z')
        + readCall('/home/demo/notes.md', '2026-12-11T08:01:00Z') + use('Bash', { command: 'ls' }, '2026-12-11T08:02:00Z') + 'not json\n')
      const r = await countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW })
      expect(r).toMatchObject({ uses: 3, complete: true })
      const u = await readUsage(home, 'helperbot', NOW)
      expect(u.bySkill.get('garden-log')).toEqual({ lastUsed: '2026-12-10', uses30d: 2 })
      expect(u.bySkill.get('weekly-plan')).toEqual({ lastUsed: '2026-12-11', uses30d: 1 })
      expect(u.coveredFrom).toBe('2026-12-10')
    })
  })

  test('the offset means nothing is counted twice, and a half-written last line waits', async () => {
    await rig(async ({ home, bot, projects, transcript }) => {
      const t = (n: number) => `2026-12-11T0${n}:00:00Z`
      const file = transcript('a.jsonl', skillCall('garden-log', t(1)))
      const go = () => countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW })
      expect((await go()).uses).toBe(1)
      expect((await go()).uses).toBe(0)
      const half = skillCall('garden-log', t(2))
      appendFileSync(file, half.slice(0, 40))
      expect((await go()).uses).toBe(0)
      appendFileSync(file, half.slice(40))
      expect((await go()).uses).toBe(1)
      expect((await readUsage(home, 'helperbot', NOW)).bySkill.get('garden-log')!.uses30d).toBe(2)
    })
  })

  test('a size cap: a pass reads at most maxBytes, the next finishes, and coverage waits for the end', async () => {
    await rig(async ({ home, bot, projects, transcript }) => {
      const line = skillCall('garden-log', '2026-12-11T01:00:00Z')
      transcript('a.jsonl', Array.from({ length: 10 }, () => skillCall('garden-log', '2026-12-11T01:00:00Z', `toolu_c${nextId++}`)).join(''))
      const go = () => countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW, maxBytes: line.length * 4 })
      const first = await go()
      expect(first).toMatchObject({ complete: false })
      expect(first.bytes).toBeLessThanOrEqual(line.length * 4)
      expect((await readUsage(home, 'helperbot', NOW)).coveredFrom).toBeNull()
      let total = first.uses
      for (let n = 0; n < 5; n++) total += (await go()).uses
      expect(total).toBe(10)
      expect((await readUsage(home, 'helperbot', NOW)).coveredFrom).not.toBeNull()
    })
  })

  test('the daemon tick counts Claude Code agents and skips others', async () => {
    await rig(async ({ home, bot, projects, transcript }) => {
      transcript('a.jsonl', skillCall('garden-log', '2026-12-11T01:00:00Z'))
      expect(await skillUsageCheck({ home, projectsDir: projects, now: () => NOW })).toBe(1)
      writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${bot}\nBOT_CMD=true\nBOT_HARNESS=codex\n`)
      transcript('a.jsonl', skillCall('garden-log', '2026-12-11T02:00:00Z'))
      expect(await skillUsageCheck({ home, projectsDir: projects, now: () => NOW })).toBe(0)
    })
  })

  test('the card data: lastUsed and uses30d per skill, absent for a tool that is not counted', async () => {
    await rig(async ({ home, bot, projects, transcript, env }) => {
      mkSkill(join(bot, '.agents', 'skills'), 'garden-log'); mkSkill(join(bot, '.agents', 'skills'), 'idle-one')
      transcript('a.jsonl', skillCall('garden-log', '2026-12-08T01:00:00Z') + skillCall('garden-log', '2026-12-09T01:00:00Z'))
      await countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW })
      const input = { bot: 'helperbot', botDir: bot, userHome: join(home, 'u'), seeyouraiHome: home, env, now: () => NOW }
      const r = await skillSourcesOf({ ...input, harness: 'claude-code' })
      const by = Object.fromEntries(r.skills.map(s => [s.name, s]))
      expect(by['garden-log']).toMatchObject({ lastUsed: '2026-12-09', uses30d: 2 })
      expect(by['idle-one']).toMatchObject({ lastUsed: null, uses30d: 0 })
      expect(usageText(by['garden-log']!, true, NOW)).toBe('last used 2 days ago, 2 uses in 30 days')
      expect(usageText(by['idle-one']!, true, NOW)).toBe('no use counted yet')
      const cli = await runSkills(['list', '--bot', 'helperbot'], { home, env, userHome: join(home, 'u'), now: () => NOW })
      expect(cli.text).toContain('last used 2 days ago')
      expect(usageText({ wins: false } as never, true, NOW)).toContain('not loaded')
      const codex = await skillSourcesOf({ ...input, harness: 'codex' })
      expect(codex.usage!.tracked).toBe(false)
      expect(codex.skills[0]!.lastUsed).toBeUndefined()
      expect(usageText(codex.skills[0]!, false, NOW)).toBe('')
    })
  })
})

describe('counting, the reviewed edges', () => {
  const go = (r: { home: string; bot: string; projects: string }, o: Record<string, unknown> = {}) => countSkillUsage({ home: r.home, bot: 'helperbot', botDir: r.bot, projectsDir: r.projects, now: () => NOW, ...o })

  test('sub-agent transcripts count, keyed by their own path', async () => {
    await rig(async r => {
      r.transcript('s1.jsonl', skillCall('garden-log', '2026-12-10T01:00:00Z'))
      r.transcript('s1/subagents/agent-1.jsonl', skillCall('garden-log', '2026-12-10T02:00:00Z'))
      r.transcript('s2/subagents/agent-1.jsonl', skillCall('weekly-plan', '2026-12-10T03:00:00Z'))
      expect((await go(r)).uses).toBe(3)
      expect((await go(r)).uses).toBe(0)
      const state = JSON.parse(readFileSync(join(r.home, 'data', 'helperbot', 'skill-usage-state.json'), 'utf8'))
      expect(Object.keys(state.offsets).sort()).toEqual(['s1.jsonl', 's1/subagents/agent-1.jsonl', 's2/subagents/agent-1.jsonl'])
    })
  })

  test('a tool call id already counted is not counted again, even in a copied transcript', async () => {
    await rig(async r => {
      r.transcript('a.jsonl', skillCall('garden-log', '2026-12-10T01:00:00Z', 'toolu_same'))
      await go(r)
      r.transcript('copy.jsonl', skillCall('garden-log', '2026-12-10T01:00:00Z', 'toolu_same'))
      expect((await go(r)).uses).toBe(0)
      expect((await readUsage(r.home, 'helperbot', NOW)).bySkill.get('garden-log')!.uses30d).toBe(1)
    })
  })

  test('the day comes from the parsed timestamp', async () => {
    await rig(async r => {
      r.transcript('a.jsonl', JSON.stringify({ type: 'assistant', note: '"timestamp":"2020-01-01T00:00:00Z"', timestamp: '2026-12-09T23:59:00Z', message: { content: [{ type: 'tool_use', id: 'x', name: 'Skill', input: { skill: 'garden-log' } }] } }) + '\n')
      await go(r)
      expect((await readUsage(r.home, 'helperbot', NOW)).bySkill.get('garden-log')!.lastUsed).toBe('2026-12-09')
    })
  })

  test('a gone transcript loses its offset; the ledger is one row per day and skill, 90 days kept; no state write when nothing moved', async () => {
    await rig(async r => {
      const f = r.transcript('a.jsonl', skillCall('garden-log', '2026-12-10T01:00:00Z') + skillCall('garden-log', '2026-12-10T02:00:00Z') + skillCall('old', '2026-08-01T01:00:00Z'))
      r.transcript('b.jsonl', skillCall('garden-log', '2026-12-10T03:00:00Z'))
      await go(r)
      const ledger = readFileSync(join(r.home, 'data', 'helperbot', 'skill-usage.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
      expect(ledger).toEqual([{ day: '2026-12-10', skill: 'garden-log', uses: 3 }])
      const statePath = join(r.home, 'data', 'helperbot', 'skill-usage-state.json')
      const before = utimesSync(statePath, 1, 1)
      void before
      await go(r)
      expect(readFileSync(statePath).length).toBeGreaterThan(0)
      expect(Math.round(Bun.file(statePath).lastModified / 1000)).toBe(1) // untouched: nothing moved
      require('node:fs').rmSync(f)
      await go(r)
      expect(Object.keys(JSON.parse(readFileSync(statePath, 'utf8')).offsets)).toEqual(['b.jsonl'])
    })
  })

  test('only the agent\'s own transcript folder is read: no suffix match', async () => {
    await rig(async r => {
      const other = join(r.projects, `x${escapeCwd(realpathSync(r.bot))}`)
      mkdirSync(other, { recursive: true })
      writeFileSync(join(other, 'a.jsonl'), skillCall('garden-log', '2026-12-10T01:00:00Z'))
      for (const f of readdirSync(join(r.projects, escapeCwd(realpathSync(r.bot))))) void f
      expect((await go(r)).uses).toBe(0)
    })
  })

  test('coverage is no earlier than today minus the cleanup period', async () => {
    await rig(async r => {
      r.transcript('a.jsonl', skillCall('garden-log', '2026-09-01T01:00:00Z'))
      await go(r, { cleanupDays: 20 })
      expect((await readUsage(r.home, 'helperbot', NOW)).coveredFrom).toBe('2026-11-21')
    })
  })
})

describe('archive and restore', () => {
  for (const at of ['skills-archived', 'skills-archived/.history', 'skills-archived/.history/garden-log']) test(`patch never saves the old text through a link (.agents/${at})`, async () => {
    await rig(async ({ bot }) => {
      const outside = join(bot, '..', 'outside'); mkdirSync(outside)
      mkdirSync(join(bot, '.agents')); await newSkill(bot, 'garden-log', 'Write the garden log.', '# Log\n', NOW)
      const link = join(bot, '.agents', at); mkdirSync(join(link, '..'), { recursive: true }); symlinkSync(outside, link)
      await expect(patchSkill(bot, 'garden-log', '# Other\n', NOW)).rejects.toThrow('link')
      expect(readdirSync(outside)).toEqual([])
      expect(readFileSync(join(bot, '.agents', 'skills', 'garden-log', 'SKILL.md'), 'utf8')).toContain('# Log')
    })
  })

  test('two real skills folders: an empty .agents/skills does not take the skill away from where the others are', async () => {
    await rig(async ({ bot }) => {
      mkdirSync(join(bot, '.claude', 'skills'), { recursive: true }); mkdirSync(join(bot, '.agents', 'skills'), { recursive: true })
      expect(await newSkill(bot, 'garden-log', 'Write the garden log.', '# Log\n', NOW)).toBe(join(bot, '.claude', 'skills', 'garden-log'))
      mkSkill(join(bot, '.agents', 'skills'), 'tidy')
      expect(await newSkill(bot, 'watering', 'Water the plants.', '# Water\n', NOW)).toBe(join(bot, '.agents', 'skills', 'watering'))
    })
  })

  for (const linked of [true, false]) test(`an older agent's own skills (${linked ? 'with a link to them' : 'only .claude/skills'}): written, patched, archived and restored where Claude Code reads them`, async () => {
    await rig(async ({ bot }) => {
      const real = join(bot, '.claude', 'skills'); mkdirSync(real, { recursive: true })
      if (linked) { mkdirSync(join(bot, '.agents')); symlinkSync(join('..', '.claude', 'skills'), join(bot, '.agents', 'skills')) }
      await newSkill(bot, 'garden-log', 'Write the garden log.', '# Log\n', NOW)
      expect(readFileSync(join(real, 'garden-log', 'SKILL.md'), 'utf8')).toContain('# Log')
      await patchSkill(bot, 'garden-log', '# Better log\n', NOW)
      await archiveSkill(bot, 'garden-log')
      expect(readdirSync(real)).toEqual([])
      await restoreSkill(bot, 'garden-log', NOW)
      expect(readFileSync(join(real, 'garden-log', 'SKILL.md'), 'utf8')).toContain('# Better log')
    })
  })

  test('a move out and back, never a delete', async () => {
    await rig(async ({ bot }) => {
      mkSkill(join(bot, '.agents', 'skills'), 'garden-log')
      const dest = await archiveSkill(bot, 'garden-log')
      expect(dest).toBe(join(bot, '.agents', 'skills-archived', 'garden-log'))
      expect(existsSync(join(bot, '.agents', 'skills', 'garden-log'))).toBe(false)
      expect(readFileSync(join(dest, 'SKILL.md'), 'utf8')).toContain('garden-log')
      await restoreSkill(bot, 'garden-log')
      expect(existsSync(join(bot, '.agents', 'skills', 'garden-log', 'SKILL.md'))).toBe(true)
      await expect(restoreSkill(bot, 'garden-log')).rejects.toThrow('no archived skill')
    })
  })

  test('refuses a link, a skill that is not its own, a bad name, traversal and a clash', async () => {
    await rig(async ({ home, bot }) => {
      mkSkill(join(home, 'library'), 'release-notes')
      mkdirSync(join(bot, '.agents', 'skills'), { recursive: true })
      symlinkSync(join(home, 'library', 'release-notes'), join(bot, '.agents', 'skills', 'release-notes'))
      await expect(archiveSkill(bot, 'release-notes')).rejects.toThrow('link')
      expect(existsSync(join(home, 'library', 'release-notes', 'SKILL.md'))).toBe(true)
      await expect(archiveSkill(bot, 'seeyourai')).rejects.toThrow('only its own')
      for (const bad of ['../skills', '..', 'a/b', '', '.hidden']) await expect(archiveSkill(bot, bad)).rejects.toThrow('plain skill name')
      mkSkill(join(bot, '.agents', 'skills-archived'), 'garden-log'); mkSkill(join(bot, '.agents', 'skills'), 'garden-log')
      await expect(archiveSkill(bot, 'garden-log')).rejects.toThrow('already exists')
    })
  })

  test('refuses when .agents/skills is a link that leaves the agent', async () => {
    await rig(async ({ home, bot }) => {
      mkSkill(join(home, 'elsewhere'), 'garden-log')
      mkdirSync(join(bot, '.agents'), { recursive: true })
      symlinkSync(join(home, 'elsewhere'), join(bot, '.agents', 'skills'))
      await expect(archiveSkill(bot, 'garden-log')).rejects.toThrow('outside')
      expect(existsSync(join(home, 'elsewhere', 'garden-log', 'SKILL.md'))).toBe(true)
    })
  })

  test('the command: archive then restore, and an unknown agent', async () => {
    await rig(async ({ home, bot, env }) => {
      mkSkill(join(bot, '.agents', 'skills'), 'garden-log')
      const d = { home, env, now: () => NOW }
      const a = await runSkills(['archive', '--bot', 'helperbot', 'garden-log'], d)
      expect(a.code).toBe(0)
      expect(a.text).toContain('nothing was deleted')
      expect((await runSkills(['restore', '--bot', 'helperbot', 'garden-log'], d)).code).toBe(0)
      expect((await runSkills(['archive', '--bot', 'nobody', 'x'], d)).code).toBe(1)
      expect((await runSkills(['archive', 'garden-log'], d)).code).toBe(1)
    })
  })
})

describe('tidy', () => {
  test('says "not enough data" before 30 days of counts, and moves nothing', async () => {
    await rig(async ({ home, bot, projects, transcript, env }) => {
      mkSkill(join(bot, '.agents', 'skills'), 'old-one', 90)
      transcript('a.jsonl', skillCall('garden-log', '2026-12-05T01:00:00Z'))
      await countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW })
      const r = await runSkills(['tidy', '--bot', 'helperbot'], { home, env, now: () => NOW })
      expect(r.text).toContain('not enough data yet')
      expect(r.text).toContain('since 2026-12-05')
      expect(existsSync(join(bot, '.agents', 'skills', 'old-one'))).toBe(true)
      expect((await runSkills(['tidy', '--bot', 'helperbot'], { home, env, now: () => NOW })).code).toBe(0)
    })
  })

  test('with 30 days covered: dry run lists, a real run archives only the stale own skills', async () => {
    await rig(async ({ home, bot, projects, transcript, env }) => {
      const skills = join(bot, '.agents', 'skills')
      mkSkill(skills, 'stale-one', 90); mkSkill(skills, 'used-lately', 90); mkSkill(skills, 'brand-new', 3); mkSkill(skills, 'used-long-ago', 90)
      mkSkill(join(home, 'library'), 'linked'); symlinkSync(join(home, 'library', 'linked'), join(skills, 'linked'))
      transcript('a.jsonl', skillCall('used-long-ago', '2026-10-20T01:00:00Z') + skillCall('used-lately', '2026-12-01T01:00:00Z'))
      await countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW })
      const d = { home, env, now: () => NOW }
      const dry = await runSkills(['tidy', '--bot', 'helperbot', '--dry-run'], d)
      expect(dry.text).toContain('stale-one')
      expect(dry.text).toContain('used-long-ago')
      expect(dry.text).toContain('last used 2026-10-20')
      expect(dry.text).not.toContain('linked ')
      expect(dry.text).toContain('Dry run: nothing moved')
      expect(existsSync(join(skills, 'stale-one'))).toBe(true)
      const real = await runSkills(['tidy', '--bot', 'helperbot'], d)
      expect(real.code).toBe(0)
      expect(existsSync(join(skills, 'stale-one'))).toBe(false)
      expect(existsSync(join(bot, '.agents', 'skills-archived', 'used-long-ago', 'SKILL.md'))).toBe(true)
      for (const kept of ['used-lately', 'brand-new', 'linked']) expect(existsSync(join(skills, kept))).toBe(true)
    })
  })

  test('a restored skill gets 30 days of grace before tidy may archive it again', async () => {
    await rig(async ({ home, bot, projects, transcript, env }) => {
      const skills = join(bot, '.agents', 'skills')
      mkSkill(skills, 'stale-one', 90)
      transcript('a.jsonl', skillCall('other', '2026-10-01T01:00:00Z'))
      await countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW })
      const d = { home, env, now: () => NOW }
      await runSkills(['archive', '--bot', 'helperbot', 'stale-one'], d)
      await runSkills(['restore', '--bot', 'helperbot', 'stale-one'], d)
      expect((await runSkills(['tidy', '--bot', 'helperbot'], d)).text).not.toContain('stale-one:')
      expect(existsSync(join(skills, 'stale-one'))).toBe(true)
      const later = { home, env, now: () => NOW + 31 * DAY }
      await runSkills(['tidy', '--bot', 'helperbot', '--dry-run'], later)
      expect((await runSkills(['tidy', '--bot', 'helperbot', '--dry-run'], later)).text).toContain('stale-one')
    })
  })

  test('the 30-day edge: used 29 days ago is kept, 30 days ago is stale; coverage from day 30 judges, day 29 does not', async () => {
    for (const [coverDay, usedDay, judged, stale] of [['2026-11-11', '2026-11-12', true, false], ['2026-11-11', '2026-11-11', true, true], ['2026-11-12', '2026-11-13', false, false]] as const) {
      await rig(async ({ home, bot, projects, transcript, env }) => {
        mkSkill(join(bot, '.agents', 'skills'), 'edge-one', 90)
        transcript('a.jsonl', skillCall('other', `${coverDay}T01:00:00Z`) + skillCall('edge-one', `${usedDay}T01:00:00Z`))
        await countSkillUsage({ home, bot: 'helperbot', botDir: bot, projectsDir: projects, now: () => NOW })
        const t = (await runSkills(['tidy', '--bot', 'helperbot', '--dry-run'], { home, env, now: () => NOW })).text
        expect(t.includes('not enough data')).toBe(!judged)
        expect(t.includes('edge-one ')).toBe(stale)
      })
    }
  })
})

describe('agents write and patch their own skills', () => {
  test('new, patch with history, never outside, shown as agent-written', async () => {
    await rig(async r => {
      const run = (args: string[], text = '') => runSkills(args, { home: r.home, env: r.env, userHome: join(r.home, 'u'), now: () => NOW, readStdin: async () => text })
      const own = join(r.home, '..', 'brain', 'agents', 'helperbot', '.agents', 'skills')
      const made = await run(['new', '--bot', 'helperbot', 'deploy-notes', '--description', 'Deploy the demo site'], '# Deploy\n\n1. build\n')
      expect(made.code).toBe(0)
      const text = readFileSync(join(own, 'deploy-notes', 'SKILL.md'), 'utf8')
      expect(text).toContain('origin: agent')
      expect(text).toContain('written: 2026-12-11')
      expect((await run(['new', '--bot', 'helperbot', 'deploy-notes', '--description', 'x'], 'again')).code).toBe(1)
      expect((await run(['new', '--bot', 'helperbot', '../evil', '--description', 'x'], 'x')).code).toBe(1)

      const p = await run(['patch', '--bot', 'helperbot', 'deploy-notes'], '# Deploy\n\n1. build\n2. check the logs\n')
      expect(p.code).toBe(0)
      const now = readFileSync(join(own, 'deploy-notes', 'SKILL.md'), 'utf8')
      expect(now).toContain('check the logs')
      expect(now).toContain('origin: agent')
      expect(now).toContain('patched: 2026-12-11')
      const h = await run(['history', '--bot', 'helperbot', 'deploy-notes', '--json'])
      const versions = JSON.parse(h.text) as { path: string }[]
      expect(versions).toHaveLength(1)
      expect(readFileSync(versions[0]!.path, 'utf8')).not.toContain('check the logs')

      // links and missing skills are refused; nothing is deleted
      mkdirSync(join(r.home, 'lib', 'linked'), { recursive: true })
      writeFileSync(join(r.home, 'lib', 'linked', 'SKILL.md'), '---\nname: linked\n---\n')
      symlinkSync(join(r.home, 'lib', 'linked'), join(own, 'linked'))
      expect((await run(['patch', '--bot', 'helperbot', 'linked'], 'x')).code).toBe(1)
      expect((await run(['patch', '--bot', 'helperbot', 'nope'], 'x')).code).toBe(1)
      expect(readFileSync(join(r.home, 'lib', 'linked', 'SKILL.md'), 'utf8')).toBe('---\nname: linked\n---\n')

      const src = await skillSourcesOf({ bot: 'helperbot', botDir: join(own, '..', '..'), userHome: join(r.home, 'u'), seeyouraiHome: r.home, harness: 'claude-code', env: r.env } as never)
      expect(src.skills.find(s => s.name === 'deploy-notes')?.agentWritten).toEqual({ written: '2026-12-11', patched: '2026-12-11' })
    })
  })
})
