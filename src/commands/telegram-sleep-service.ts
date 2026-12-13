// The daemon's Telegram watch for sleeping agents, wired to the real files (lib/channels/telegram-sleep-watch.ts).

import { botsDirOf, readDeclared } from '../lib/bot/bot-roster.ts'
import { usesOwnTelegram } from '../lib/bot/channel-flags.ts'
import { declaredBotDir, telegramStateDirOf } from '../lib/bot/config.ts'
import { hasWakeRequest, requestWake, sleepStateOf } from '../lib/bot/sleep-state.ts'
import { createTelegramSleepWatch, telegramLockDir, type AccessView, type SleepWatchDeps, type WatchAgent } from '../lib/channels/telegram-sleep-watch.ts'
import { accessFileOf, readAccessState } from './access.ts'

/** Agents that use the built-in Telegram channel and have a token. A sleeping one is watched; the rest are skipped by state. */
export async function telegramSleepAgents(home: string, botsDir: string = botsDirOf(home)): Promise<WatchAgent[]> {
  const declared = (await readDeclared(botsDir, { sort: true, unreadable: 'skip' })) ?? []
  const out: WatchAgent[] = []
  for (const d of declared) {
    const token = (d.env.TELEGRAM_BOT_TOKEN ?? '').trim()
    if (!token || !usesOwnTelegram(d.env.BOT_CMD || 'claude')) continue
    out.push({ name: d.name, botDir: declaredBotDir(home, d.name, d.env), token, stateDir: telegramStateDirOf(home, d.name, d.env) })
  }
  return out
}

export function realTelegramSleepWatch(home: string, o: { botsDir?: string; log?: (l: string) => void } & Partial<SleepWatchDeps> = {}) {
  return createTelegramSleepWatch({
    agents: () => telegramSleepAgents(home, o.botsDir),
    sleepState: sleepStateOf,
    hasWakeRequest,
    requestWake,
    readAccess: async stateDir => (await readAccessState(accessFileOf(stateDir))) as AccessView,
    lockDir: telegramLockDir(home),
    log: o.log ?? (l => console.error(`daemon: ${l}`)),
    ...o,
  })
}
