// The Package tab: helperbot with instructions, two skills of its own (one with front matter keys the packer takes
// out, one it leaves out), a memory note, an MCP server with a token in its settings (never shown), and a shared
// tier. The owner is signed in. All invented.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { authDir, loadAuth, saveAuth } from '../../../src/access/auth-store.ts'
import { digest } from '../../../src/lib/core/secrets.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

const BOT = 'helperbot'
export const PACKAGE_OWNER_TOKEN = 'media-package-owner-token'

function exampleMachine(root: string, host: string): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const agents = join(root, 'agents')
  const dir = join(agents, BOT)
  mkdirSync(join(dir, 'memory'), { recursive: true })
  mkdirSync(join(dir, '.claude', 'skills', 'garden-log'), { recursive: true })
  mkdirSync(join(dir, '.claude', 'skills', 'weekly-plan'), { recursive: true })
  mkdirSync(join(dir, '.claude', 'skills', 'seed-order'), { recursive: true })
  mkdirSync(join(agents, 'shared', 'memory'), { recursive: true })
  writeFileSync(join(dir, 'CLAUDE.md'), `# ${BOT}\nI help with the demo garden: what to plant, when to water, and what to order.\n`)
  writeFileSync(join(dir, 'memory', 'MEMORY.md'), '- [Watering rules](watering-rules.md): how often\n- [Bed layout](bed-layout.md): where things grow\n')
  writeFileSync(join(dir, 'memory', 'bed-layout.md'), '---\nname: Bed layout\ndescription: which crops sit in which of the four raised beds\n---\n# Bed layout\n\nFour raised beds, one crop family each:\n\n| Bed | Crop |\n| --- | --- |\n| 1 | Tomatoes |\n| 2 | Herbs |\n| 3 | Beans |\n| 4 | Resting |\n\n- Rotate beds **every spring**\n- Notes live in the [demo garden guide](https://example.com/garden)\n')
  writeFileSync(join(dir, 'memory', 'watering-rules.md'), '---\nname: Watering rules\ndescription: how often each bed is watered\npackage: always\n---\nTomatoes every second day; herbs when the top of the soil is dry.\n')
  writeFileSync(join(dir, '.claude', 'skills', 'garden-log', 'SKILL.md'), '---\nname: garden-log\ndescription: Keep a short log of what was planted and watered.\nmetadata: demo\nallowed-tools: Bash\nhooks:\n  PreToolUse: demo\n---\nWrite one line per task.\n')
  writeFileSync(join(dir, '.claude', 'skills', 'weekly-plan', 'SKILL.md'), '---\nname: weekly-plan\ndescription: Plan the week on Monday morning.\n---\nList the beds and what each needs.\n')
  writeFileSync(join(dir, '.claude', 'skills', 'seed-order', 'SKILL.md'), '---\nname: [unclosed\n---\nOrder seeds.\n')
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { 'garden-shop': { command: 'demo-shop-server', args: ['--api-key', 'demo-not-a-real-key'], env: { SHOP_TOKEN: 'demo-not-a-real-token' } } } }))
  writeFileSync(join(agents, 'shared', 'memory', 'MEMORY.md'), '# Shared\n- [House style](house-style.md): how we write\n')
  writeFileSync(join(agents, 'shared', 'memory', 'house-style.md'), '---\nname: House style\ndescription: how we write\n---\nPlain words.\n')
  writeFileSync(join(botsDir, `${BOT}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host)
  await startExample({ ctx, hasSession: () => true })
  // The owner, signed in: the package holds the agent's files, so only the owner reads it.
  const aDir = authDir(join(ctx.root, '.seeyourai'))
  const state = await loadAuth(aDir)
  await saveAuth(aDir, { ...state, enforce: true, sessions: { ...state.sessions, [await digest(PACKAGE_OWNER_TOKEN)]: { label: 'Owner laptop', scope: 'owner', createdAt: ctx.now - 3_600_000, expiresAt: ctx.now + 86_400_000 } } })
}
