import { join } from 'node:path'
import type { BotContext } from '../../src/lib/bot/config.ts'

const scratch = '/tmp/syai-tests'

export function makeTestCtx(session: string, overrides: Partial<BotContext> = {}): BotContext {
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
