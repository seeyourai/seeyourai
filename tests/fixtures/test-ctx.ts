import { join } from 'node:path'
import { mkdtempSync } from '../tmp.ts'
import type { BotContext } from '../../src/lib/bot/config.ts'

/**
 * Every call gets its OWN empty scratch folder (removed after the test file by the preload),
 * so a log, state file or mailbox left by an earlier test or an earlier run can never satisfy
 * an assertion in this one.
 */
export function makeTestCtx(session: string, overrides: Partial<BotContext> = {}): BotContext {
  const scratch = mkdtempSync('/tmp/syai-tests-')
  const botDir = join(scratch, session)
  return {
    seeyouraiHome: scratch,
    botDir,
    harnessDir: scratch,
    botName: session,
    tmuxSession: session,
    branch: 'main',
    botCmd: 'claude',
    schedulesDir: join(botDir, 'schedules'),
    memoryDir: join(botDir, 'memory'),
    stateDir: join(botDir, '.watchdog'),
    logFile: join(botDir, '.watchdog', 'harness.log'),
    telegramStateDir: join(scratch, 'channels', session, 'telegram'),
    botMailDir: join(scratch, 'mail'),
    gitSync: 'off',
    harnessAutoUpdate: 'off',
    restricted: false,
    raw: {},
    childEnv: {},
    ...overrides,
  }
}
