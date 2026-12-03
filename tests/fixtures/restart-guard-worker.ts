// Worker script run INSIDE a real tmux session by launch-bot-restart.test.ts
// to exercise restartService()'s in-session refusal guard, which depends on
// process.env.TMUX + `tmux display-message -p '#S'` — both only meaningful
// when the process actually runs inside a tmux client, so this can't be
// verified from the outer (non-tmux) test process itself.

import { restartService } from '../../src/commands/restart.ts'
import { makeLogger } from '../../src/lib/core/log.ts'
import { makeTestCtx } from './test-ctx.ts'

const session = process.argv[2]!
const resultFile = process.argv[3]!
const logFile = process.argv[4]!

const ctx = makeTestCtx(session)
const log = makeLogger(logFile)

try {
  await restartService(ctx, { launchdLabel: 'seeyourai-test-guard-nonexistent' }, log)
  await Bun.write(resultFile, 'NOTHROW')
} catch (err) {
  await Bun.write(resultFile, `THREW:${err instanceof Error ? err.message : String(err)}`)
}
