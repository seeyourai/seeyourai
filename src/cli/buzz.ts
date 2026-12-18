// `seeyourai buzz status | on | off`: which agents the Buzz chat app may reach (lib/buzz).

import { parseArgs } from '../lib/core/args.ts'
import { readFile } from 'node:fs/promises'
import { capturePane, hasSession } from '../lib/system/tmux.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botEnvPath, sessionOf } from '../lib/bot/bot-roster.ts'
import { cliOwnerRefusal } from '../lib/bot/lead-bot.ts'
import { atTerminal } from './prompt.ts'
import { restartOneBot } from './bot-manage.ts'
import { buzzStatus, setBuzz, setReadOthers, type ApplyResult, type BuzzDeps, type BuzzStatus, type RestartMode } from '../lib/buzz/apply.ts'
import { BOTS_DIR, die, harnessVersion, SEEYOURAI_HOME, SELF_HARNESS } from './context.ts'
import type { Command } from './command.ts'

const buzz: Command = {
  name: 'buzz',
  startsDaemon: false,
  help: [
    '  seeyourai buzz status                [whole computer] which agents Buzz may reach, and whether each has the channel running',
    '  seeyourai buzz on [--all | AGENT…] [--no-restart]  [whole computer] let Buzz reach all agents (also ones made later) or just these; a running one is restarted (once between turns) to load it',
    '  seeyourai buzz read-others on|off AGENT  [whole computer] let this agent read what other people wrote in a thread when you call it (off by default; they can then influence what it does); who can call it does not change; turning it on needs you at your own terminal, or the dashboard',
    '  seeyourai buzz off AGENT… [--no-restart]           [whole computer] take Buzz off these agents (a running one is restarted to unload it)',
  ],
  run: cmdBuzz,
}

export const buzzDeps = (): BuzzDeps => ({ home: SEEYOURAI_HOME, botsDir: BOTS_DIR, harnessDir: SELF_HARNESS, hasSession, version: harnessVersion() })

const sessionFor = async (agent: string): Promise<string> => sessionOf(agent, parseEnvFile(await readFile(botEnvPath(BOTS_DIR, agent), 'utf8')))

/** The deps for a change that restarts the agents it changes, one at a time, waiting up to two minutes for each to finish its turn. */
const restartingDeps = (): BuzzDeps => ({
  ...buzzDeps(),
  idleWaitMs: 120_000,
  restart: async agent => {
    try {
      await restartOneBot(agent)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  },
  running: async agent => hasSession(await sessionFor(agent)),
  paneOf: async agent => capturePane(await sessionFor(agent)),
  beforeRestart: agent => process.stdout.write(`${agent}: restarting for the Buzz channel…\n`),
})

export function formatStatus(st: BuzzStatus): string {
  const who = st.config.agents === 'all' ? 'all agents' : st.config.agents.length ? st.config.agents.join(', ') : 'none'
  const w = Math.max(5, ...st.agents.map(a => a.agent.length))
  const rows = st.agents.map(a => {
    const state = a.refusal && a.wanted ? `not possible: ${a.refusal}` : a.on ? (a.listening ? 'on, channel running' : a.restartNeeded ? 'on, restart needed' : 'on') : a.wanted ? 'wanted, not applied (seeyourai buzz on)' : a.partly ? 'partly on (seeyourai buzz off)' : 'off'
    return `  ${a.agent.padEnd(w)}  ${state}`
  })
  const mode = st.config.agents === 'all' ? 'all agents (every agent here, and any made later)' : st.config.agents.length ? 'picked agents only' : 'no agents (none picked yet)'
  return [`Buzz mode: ${mode}`, `Buzz may reach: ${who}`, `Plugin: ${st.listener ? 'connected (listening)' : 'not connected'}`, ...rows, ''].join('\n')
}

export function formatResults(results: readonly ApplyResult[]): string {
  const out: string[] = []
  for (const r of results) {
    if (r.skipped) out.push(`${r.agent}: skipped, ${r.skipped}`)
    else out.push(`${r.agent}: Buzz ${r.on ? 'on' : 'off'}${r.changed ? '' : ' (already so)'}${r.restarted ? ', restarted' : ''}`, ...r.lines.map(l => `  ${l}`))
    if (r.restartError) out.push(`  not restarted: ${r.restartError}`)
  }
  const restart = results.filter(r => r.restartNeeded).map(r => r.agent)
  if (restart.length) out.push('', `Restart to load the channel: ${restart.map(a => `seeyourai agent restart ${a}`).join('; ')}`)
  return out.length ? out.join('\n') + '\n' : 'nothing to change\n'
}

async function cmdBuzz(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['all', 'no-restart'] })
  const sub = positionals[0] ?? 'status'
  const agents = positionals.slice(1)
  const mode: RestartMode = bools['no-restart'] ? 'none' : 'wait'
  const deps = mode === 'none' ? buzzDeps() : restartingDeps()
  try {
    switch (sub) {
      case 'status': case 'list':
        process.stdout.write(formatStatus(await buzzStatus(deps)))
        return
      case 'on': {
        if (bools.all && agents.length) die('buzz on: pass --all or agent names, not both')
        if (!bools.all && !agents.length) die('usage: seeyourai buzz on --all | <agent>…')
        if (bools.all) {
          process.stdout.write(formatResults((await setBuzz(deps, { mode: 'all' }, { restart: mode })).results))
          return
        }
        const all: ApplyResult[] = []
        for (const agent of agents) all.push(...(await setBuzz(deps, { agent, on: true }, { restart: mode })).results)
        process.stdout.write(formatResults(all))
        return
      }
      case 'read-others': {
        const [onOff, agent, ...extra] = agents
        if ((onOff !== 'on' && onOff !== 'off') || !agent || extra.length) die('usage: seeyourai buzz read-others on|off <agent>')
        // Only the owner widens what reaches an agent, never an agent for itself; anyone may turn it off.
        const refused = onOff === 'on' ? cliOwnerRefusal(process.env, atTerminal(), 'let an agent read what others wrote') : null
        if (refused) die(refused)
        const st = await setReadOthers(buzzDeps(), agent, onOff === 'on')
        process.stdout.write(`${agent}: reading what others wrote is ${onOff}${onOff === 'on' ? '. Their words can now influence what it does when you call it.' : '.'} (${st.agents.find(a => a.agent === agent)?.readOthers ? 'on' : 'off'} in the setting)\n`)
        return
      }
      case 'off': {
        if (!agents.length) die('usage: seeyourai buzz off <agent>…')
        const all: ApplyResult[] = []
        if ((await buzzStatus(deps)).config.agents === 'all') {
          process.stdout.write('Buzz was set to all agents: switching to picked agents, with every other agent kept on.\n')
        }
        for (const agent of agents) all.push(...(await setBuzz(deps, { agent, on: false }, { restart: mode })).results)
        process.stdout.write(formatResults(all))
        return
      }
    }
  } catch (e) {
    die(e instanceof Error ? e.message : String(e))
  }
  die(`buzz: unknown subcommand '${sub}' (status|on|off|read-others)`)
}

export const buzzCommands: Command[] = [buzz]
