// The sign-in page as another device opens it, on a computer with a PIN that only its own browser may type. ctx.arg:
//   main             a main computer, with an agent and a signed-in owner
//   worker           a worker for another computer, with nothing of its own and nobody signed in
//   worker-agents    the same, with an agent of its own
// The main computer's address is an example one in the tailnet range; nothing is ever sent to it.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { authDir, createSession, hashPassword, updateAuth } from '../../../src/access/auth-store.ts'
import { hostStandIns, standIns, startExample, type StageCtx } from '../lib/serve-kit.ts'

export async function serve(ctx: StageCtx): Promise<void> {
  const home = join(ctx.root, '.seeyourai')
  mkdirSync(join(home, 'bots'), { recursive: true })
  const { sh } = standIns(ctx.root)
  hostStandIns(sh, ctx.host)
  if (ctx.arg !== 'worker') {
    const dir = join(ctx.root, 'bots', 'helperbot')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\n`)
  }
  if (ctx.arg !== 'main') {
    mkdirSync(join(home, 'worker'), { recursive: true })
    writeFileSync(join(home, 'worker', 'primary.json'), JSON.stringify({
      url: 'https://100.64.0.2:4303', pin: 'sha256-example', cert: 'example', token: 'example', privateKey: 'example', primaryNodeId: 'n-example', name: ctx.host, joinedAt: ctx.now,
    }))
    // Paused: nothing here calls the example address.
    writeFileSync(join(home, 'worker', 'paused'), '')
  }
  const pinHash = await hashPassword('482917')
  await updateAuth(authDir(home), s => ({ ...s, profile: 'locked', enforce: true, pinHash }))
  if (ctx.arg === 'main') await createSession(authDir(home), 'PIN')
  await startExample({ ctx, hasSession: () => false })
}
