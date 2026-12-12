// The brain folder card (stages.ts `brain-folder`, `brain-folder-missing`, `brain-where`): demo-host.
// Set up: BRAIN_ROOT=~/demo-brain, a git repo whose origin is https://github.com/example/demo-brain, two bots,
// one board and two skills in it. arg 'missing': nothing is set, so the default folder is used, and it is not
// there; helperbot's folder is ~/bots. arg 'where': nothing is set, the default folder is there and is not a
// git repo, and helperbot and notesbot live in ~/Development/example-brain, which is.

import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

function declare(botsDir: string, name: string, dir: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
  writeFileSync(join(botsDir, `${name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude'"].join('\n') + '\n')
}

function exampleMachine(root: string, host: string, arg?: string): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  if (arg === 'where') {
    mkdirSync(join(home, 'brain'), { recursive: true })
    const brain = join(root, 'Development', 'example-brain')
    mkdirSync(join(brain, '.git'), { recursive: true })
    writeFileSync(join(brain, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/example/example-brain\n')
    for (const name of ['helperbot', 'notesbot']) declare(botsDir, name, join(brain, 'agents', name))
  } else if (arg === 'missing') {
    declare(botsDir, 'helperbot', join(root, 'bots', 'helperbot'))
  } else {
    const brain = join(root, 'demo-brain')
    writeFileSync(join(home, 'config'), `BRAIN_ROOT=${brain}\n`)
    mkdirSync(join(brain, '.git'), { recursive: true })
    writeFileSync(join(brain, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/example/demo-brain\n')
    mkdirSync(join(brain, 'boards', 'default'), { recursive: true })
    for (const s of ['tidy-notes', 'weekly-summary']) {
      mkdirSync(join(brain, 'skills', s), { recursive: true })
      writeFileSync(join(brain, 'skills', s, 'SKILL.md'), `# ${s}\n`)
    }
    declare(botsDir, 'helperbot', join(brain, 'bots', 'helperbot'))
    declare(botsDir, 'gardenbot', join(brain, 'bots', 'gardenbot'))
  }
  const { sh } = standIns(root)
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.arg)
  // The Computers page also carries the macOS-only "agents answer for themselves" switch (arg `own-resp`: turned on).
  if (ctx.arg === 'own-resp') writeFileSync(join(ctx.root, '.seeyourai', 'computer-settings.json'), JSON.stringify({ agentsOwnResponsibility: true }))
  // arg `old-builds`: six example build folders (about 5 MB each) under runtime/, the newest one current.
  if (ctx.arg === 'old-builds') {
    const rt = join(ctx.root, '.seeyourai', 'runtime')
    const names = ['2026.12.51-aaaa1111', '2026.12.52-bbbb2222', '2026.12.53-cccc3333', '2026.12.54-dddd4444', '2026.12.55-eeee5555', '2026.12.56-ffff6666']
    for (const n of names) {
      mkdirSync(join(rt, n), { recursive: true })
      writeFileSync(join(rt, n, '.complete'), `${n}\n`)
      writeFileSync(join(rt, n, 'app.bin'), Buffer.alloc(5 * 1024 * 1024, 1))
    }
    symlinkSync(names[names.length - 1]!, join(rt, 'current'))
  }
  await startExample({ ctx, hasSession: () => true, botAdmin: { ownResponsibilityPlatform: 'darwin' } })
}
