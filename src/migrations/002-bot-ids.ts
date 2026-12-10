import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BOT_ID_KEY, newBotId } from '../lib/bot/bot-id.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/bot/env-file.ts'
import type { Migration } from '../lib/core/migrations.ts'

/** The declarations (bots/<name>.env) that have no BOT_ID yet. */
async function without(home: string): Promise<string[]> {
  const dir = join(home, 'bots')
  const files = (await readdir(dir).catch(() => [] as string[])).filter(f => f.endsWith('.env')).sort()
  const out: string[] = []
  for (const f of files) if (!parseEnvFile(await readFile(join(dir, f), 'utf8'))[BOT_ID_KEY]) out.push(f)
  return out
}

/**
 * Every bot gets a permanent, globally unique ID, kept as BOT_ID in its declaration. Only recorded: its folder,
 * mail box, tmux session, service and channel folders keep their names, and its username starts as its name.
 * Safe to run again: a bot that has an ID keeps it.
 */
export const botIds: Migration = {
  id: '002-bot-ids',
  description: 'Give every agent a permanent ID (BOT_ID in its declaration); nothing is moved or renamed',
  dryRun: async ctx => {
    const todo = await without(ctx.home)
    return todo.length ? todo.map(f => `would give ${f.slice(0, -4)} an ID`) : ['every agent has an ID already']
  },
  run: async ctx => {
    const done: string[] = []
    for (const f of await without(ctx.home)) {
      const file = join(ctx.home, 'bots', f)
      const text = await readFile(file, 'utf8')
      await writeFile(file, setLiveEnvLine(text, BOT_ID_KEY, newBotId())) // keeps the file's mode
      done.push(`gave ${f.slice(0, -4)} an ID`)
    }
    return done.length ? done : ['every agent has an ID already']
  },
}
