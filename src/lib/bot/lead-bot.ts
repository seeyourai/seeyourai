// The lead bot: the one bot on an install that is the owner's main point of contact. Zero or one, chosen by
// the owner and changeable any time. It is one line, LEAD_BOT=<bot id>, in the install-wide config
// (~/.seeyourai/config, lib/channels/operator.ts), so there is one source of truth and no per-bot flag to
// drift. Missing = no lead; a lead that no longer exists is no lead (nothing is cleaned up, naming it
// again or choosing another just works). It is never a gate: every bot can still be talked to directly.
// Part of the dashboard's sources only through the plain `lead` flag on the bot list, so this imports no UI.
//
// Full scope is a SEPARATE grant, the owner's alone: LEAD_BOT_FULL_SCOPE=<bot id>, beside LEAD_BOT. It names
// the bot it was given to, so it holds only while that bot is the lead: choosing another lead (or editing
// LEAD_BOT by hand) never carries it over, and setLeadBot takes the line away. What it allows is in
// commands/fleet-change.ts (model, effort and restart for this computer's bots, each change on the owner's OK).
// Who may grant it: commands/bot-lead.ts (a signed-in dashboard session) and `seeyourai bot lead --full-scope`
// (the owner at a terminal, never inside a bot's session).

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { isMaintainerEnv } from './maintainer-role.ts'
import { botEnvPath } from './bot-roster.ts'
import { parseEnvFile, setLiveEnvLine } from './env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../channels/operator.ts'

export const LEAD_KEY = 'LEAD_BOT'
export const LEAD_SCOPE_KEY = 'LEAD_BOT_FULL_SCOPE'

export class LeadError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** The lead bot's ID as the config names it ('' = none), whether or not that bot still exists. */
export const leadNamed = (seeyouraiHome: string): string => (loadGlobalConfig(seeyouraiHome)[LEAD_KEY] ?? '').trim()

/** The lead bot's ID, or null: none chosen, or the one named is gone. */
export function leadBot(seeyouraiHome: string, botsDir: string): string | null {
  const id = leadNamed(seeyouraiHome)
  return id && !id.startsWith('.') && !/[/\\@]/.test(id) && existsSync(botEnvPath(botsDir, id)) ? id : null
}

/** Does the lead bot have full scope? Only when the grant names the bot that is the lead now. */
export function leadHasFullScope(seeyouraiHome: string, botsDir: string): boolean {
  const lead = leadBot(seeyouraiHome, botsDir)
  return !!lead && (loadGlobalConfig(seeyouraiHome)[LEAD_SCOPE_KEY] ?? '').trim() === lead
}

async function writeConfig(seeyouraiHome: string, change: (text: string) => string): Promise<string> {
  const p = globalConfigPath(seeyouraiHome)
  const text = existsSync(p) ? await readFile(p, 'utf8') : ''
  const next = change(text)
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, next, { mode: 0o600 })
  return next
}

/**
 * Make `id` the lead bot, or (null) clear it. Changes that line of the config, and takes away a full-scope
 * grant that does not name the new lead (so it never moves to another bot). Answers the lead now.
 */
export async function setLeadBot(seeyouraiHome: string, botsDir: string, id: string | null): Promise<string | null> {
  if (id !== null) {
    if (!id || id.startsWith('.') || /[/\\]/.test(id)) throw new LeadError('invalid agent name', 400)
    if (!existsSync(botEnvPath(botsDir, id))) throw new LeadError(`unknown agent: ${id}`, 404)
    // The Maintainer looks after this computer; it is never the lead.
    if (isMaintainerEnv(parseEnvFile(readFileSync(botEnvPath(botsDir, id), 'utf8')))) throw new LeadError(`${id} is this computer's Maintainer, which is never the lead agent`, 400)
  }
  const next = await writeConfig(seeyouraiHome, text => {
    const lead = setLiveEnvLine(text, LEAD_KEY, id)
    const scope = (parseEnvFile(lead)[LEAD_SCOPE_KEY] ?? '').trim()
    return scope && scope !== id ? setLiveEnvLine(lead, LEAD_SCOPE_KEY, null) : lead
  })
  return id === null ? null : (parseEnvFile(next)[LEAD_KEY] ?? null)
}

/**
 * Give the lead bot full scope (or take it away). The CALLER has made sure this is the owner's own hand
 * (commands/bot-lead.ts, cli/bot-config.ts); taking it away is anyone's. Answers whether it has it now.
 */
export async function setLeadFullScope(seeyouraiHome: string, botsDir: string, on: boolean): Promise<boolean> {
  const lead = leadBot(seeyouraiHome, botsDir)
  if (on && !lead) throw new LeadError('there is no lead agent: choose one first', 409)
  await writeConfig(seeyouraiHome, text => setLiveEnvLine(text, LEAD_SCOPE_KEY, on ? lead : null))
  return leadHasFullScope(seeyouraiHome, botsDir)
}

/**
 * Why the terminal may not do something only the owner does (give the lead bot full scope, approve a
 * fleet change), or null. Never inside a bot's session (its commands carry BOT_NAME), and never with
 * nobody at a terminal to type the confirmation (a bot's tool calls have none). The same rule as
 * turning permission checks off (commands/bot-permissions.ts cliBypassRefusal).
 */
export function inAgentSession(env: Readonly<Record<string, string | undefined>>): boolean {
  return Boolean(env.BOT_NAME || env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT || env.CODEX_SANDBOX || env.GEMINI_CLI)
}

export function cliOwnerRefusal(env: Readonly<Record<string, string | undefined>>, atTerminal: boolean, what: string): string | null {
  if (!env.BOT_NAME && inAgentSession(env)) return `This runs inside an agent's session, and only you can ${what}. Do it on your signed-in dashboard, or run this in your own terminal.`
  if (env.BOT_NAME) return `This runs inside an agent's session (${env.BOT_NAME}), and only you can ${what}. Do it on your signed-in dashboard, or run this in your own terminal.`
  if (!atTerminal) return `Only you can ${what}, and it needs you at a terminal to confirm it. Do it on your signed-in dashboard, or run this in your own terminal.`
  return null
}
