// Old builds in <home>/runtime/: the plan keeps current, the newest 3, builds in use and linked ones; removal only on confirm. Temp homes only.

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { provisionSkills } from '../src/commands/bot-folder.ts'
import { markCurrent } from '../src/lib/core/runtime-current.ts'
import { applyPrune, buildsLinkedFrom, planPrune } from '../src/lib/system/runtime-prune.ts'
import { runtimeRoute } from '../src/commands/runtime-routes.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtemp } from './tmp'

const NAMES = ['2026.12.50-a1', '2026.12.51-b2', '2026.12.52-c3', '2026.12.53-d4', '2026.12.54-e5', '2026.12.55-f6', '2026.12.56-g7']

async function build(home: string, name: string): Promise<void> {
  const dir = join(home, 'runtime', name)
  await mkdir(join(dir, '.agents', 'skills', 'seeyourai'), { recursive: true })
  await writeFile(join(dir, '.agents', 'skills', 'seeyourai', 'SKILL.md'), `---\nname: seeyourai\ndescription: x\n---\n${name}\n`)
  await writeFile(join(dir, 'blob'), 'x'.repeat(1000))
  await writeFile(join(dir, '.complete'), `${name}\n`)
}

async function rig(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'syai-prune-'))
  for (const n of NAMES) await build(home, n)
  markCurrent(home, NAMES[6]!)
  return home
}

describe('old builds', () => {
  test('the plan keeps current + 3 newest, and in-use and linked builds; the rest can go', async () => {
    const home = await rig()
    const plan = await planPrune({ home, inUse: new Set(['2026.12.50-a1']), linked: new Set(['2026.12.51-b2']) })
    expect(plan.keep.map(k => k.build).sort()).toEqual(['2026.12.50-a1', '2026.12.51-b2', '2026.12.54-e5', '2026.12.55-f6', '2026.12.56-g7'])
    expect(plan.remove.map(b => b.build).sort()).toEqual(['2026.12.52-c3', '2026.12.53-d4'])
    expect(plan.removeBytes).toBeGreaterThan(2000)
  })

  test('a plan alone removes nothing; applying it removes only the listed builds, never current', async () => {
    const home = await rig()
    const plan = await planPrune({ home, inUse: new Set(), linked: new Set() })
    expect(plan.remove).toHaveLength(4)
    expect(existsSync(join(home, 'runtime', NAMES[0]!))).toBe(true)
    const r = await applyPrune(home, plan)
    expect(r.removed).toHaveLength(4)
    expect(existsSync(join(home, 'runtime', NAMES[0]!))).toBe(false)
    expect(existsSync(join(home, 'runtime', NAMES[6]!, '.complete'))).toBe(true)
    expect(existsSync(join(home, 'runtime', 'current', '.complete'))).toBe(true)
  })

  test('a build an agent link still targets is found, and an update swap moves every agent without touching it', async () => {
    const home = await rig()
    const dirs: string[] = []
    for (const name of ['helperbot', 'demobot']) {
      const botDir = join(home, 'folders', name)
      await mkdir(botDir, { recursive: true })
      await provisionSkills(makeTestCtx(name, { seeyouraiHome: home, botDir, harnessDir: join(home, 'runtime', NAMES[6]!), raw: {} }))
      dirs.push(join(botDir, '.claude', 'skills'))
    }
    // old-style link in demobot, as an older release made it
    await symlink(join(home, 'runtime', NAMES[0]!, '.agents', 'skills', 'old'), join(dirs[1]!, 'old'))
    expect([...(await buildsLinkedFrom(home, dirs))]).toEqual([NAMES[0]!])
    // an update: current moves; the links through current follow without a relaunch
    await build(home, '2026.12.57-h8')
    markCurrent(home, '2026.12.57-h8')
    const text = await Bun.file(join(dirs[0]!, 'seeyourai', 'SKILL.md')).text()
    expect(text).toContain('2026.12.57-h8')
    expect(await Bun.file(join(dirs[1]!, 'seeyourai', 'SKILL.md')).text()).toContain('2026.12.57-h8')
  })

  test('the route removes only on {confirm:true} from the owner', async () => {
    const home = await rig()
    const url = new URL('http://x/api/runtime/old-builds')
    const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as never
    const full = { access: 'full', via: 'session', signIn: true, scope: 'full' } as never
    const post = (ctx: never, body: unknown) => runtimeRoute(new Request(url.href, { method: 'POST', body: JSON.stringify(body) }), url, ctx, { seeyouraiHome: home, inUse: new Set() })
    expect((await post(owner, {}))!.status).toBe(400)
    expect((await post(full, { confirm: true }))!.status).toBe(403)
    expect(existsSync(join(home, 'runtime', NAMES[0]!))).toBe(true)
    const shown = await (await runtimeRoute(new Request(url.href), url, owner, { seeyouraiHome: home, inUse: new Set() }))!.json() as { count: number }
    expect(shown.count).toBe(4)
    expect((await post(owner, { confirm: true }))!.status).toBe(200)
    expect(existsSync(join(home, 'runtime', NAMES[0]!))).toBe(false)
    expect(existsSync(join(home, 'runtime', NAMES[6]!))).toBe(true)
  })
})
