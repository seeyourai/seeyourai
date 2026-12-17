// `seeyourai maintainer …`: this computer's Maintainer (docs/MAINTAINER.md).

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { hostname } from 'node:os'
import { displayNameOf } from '../lib/bot/display-name.ts'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseArgs } from '../lib/core/args.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/bot/env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../lib/channels/operator.ts'
import { cliOwnerRefusal } from '../lib/bot/lead-bot.ts'
import { maintainerLabel, maintainerOff, MAINTAINER_SETTING } from '../lib/bot/maintainer-role.ts'
import { maintainerOf, maintainerRecordPath, readMaintainerRecord } from '../lib/bot/maintainer-store.ts'
import { readBotNames } from '../lib/bot/bot-username.ts'
import { DEFAULT_KEYS } from '../lib/bot/install-defaults.ts'
import { readDefaults } from '../commands/install-defaults.ts'
import { ensureMaintainer, ensureSays } from '../commands/maintainer.ts'
import { actsEnabled, readProposals, PROPOSAL_TTL_MS } from '../commands/maintainer-proposals.ts'
import { decisionLine, readDecisions } from '../commands/maintainer-actions.ts'
import { bringUp } from '../commands/bot-lifecycle.ts'
import { daemonMachine, daemonPropose } from '../commands/ask-daemon.ts'
import { loginCheck } from '../commands/machine-check.ts'
import { DAEMON_PORT, die, lifecycle, say, SEEYOURAI_HOME, SELF_HARNESS } from './context.ts'
import { atTerminal } from './prompt.ts'
import type { Command } from './command.ts'

const USAGE = 'usage: seeyourai maintainer [status | settings | history [--kind K] | propose|do (settings --set KEY=VALUE… | delete PATH… | agent-config AGENT KEY=VALUE… [--unset KEY] [--restart]) [--thread T] [--why TEXT] [--ask] | ensure | on | off]'
const ACTION_USAGE = 'usage: seeyourai maintainer propose|do delete <absolute path>… --why "…"   |   … agent-config <agent> KEY=VALUE… [--unset KEY] [--restart] --why "…"   |   … settings --set KEY=VALUE… [--why …]   (do: also --ask; all take --thread T, default main)'

/** The body of POST /api/maintainer/propose|do for `delete`, `agent-config` and `settings`, from the words after the verb. Throws what is wrong. */
export function parseAction(args: readonly string[], verb: 'propose' | 'do'): Record<string, unknown> {
  const flags: Record<string, string[]> = { set: [], unset: [], thread: [], why: [] }
  const bools = new Set<string>()
  const words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a === '--ask' || a === '--restart') {
      if (a === '--ask' && verb !== 'do') throw new Error('--ask is for `do` (propose always asks)')
      bools.add(a.slice(2))
    } else if (a === '--set' || a === '--unset' || a === '--thread' || a === '--why') {
      const v = args[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      flags[a.slice(2)]!.push(v)
    } else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`)
    else words.push(a)
  }
  const kind = words[0] && ['settings', 'delete', 'agent-config'].includes(words[0]) ? words.shift()! : (flags.set!.length && !words.length ? 'settings' : '')
  if (!kind) throw new Error(ACTION_USAGE)
  const body: Record<string, unknown> = { kind, thread: flags.thread!.at(-1) ?? 'main', why: flags.why!.at(-1) ?? '', ...(bools.has('ask') ? { ask: true } : {}) }
  if (kind === 'settings') {
    if (words.length) throw new Error(ACTION_USAGE)
    body.set = parseSets(flags.set!)
  } else if (kind === 'delete') {
    if (!words.length || flags.set!.length || flags.unset!.length || bools.has('restart')) throw new Error(ACTION_USAGE)
    body.paths = words
  } else {
    const agent = words.shift()
    if (!agent || flags.set!.length) throw new Error(ACTION_USAGE)
    const set: Record<string, string> = {}
    for (const w of words) {
      const at = w.indexOf('=')
      if (at < 1) throw new Error(`${w}: KEY=VALUE`)
      set[w.slice(0, at)] = w.slice(at + 1)
    }
    Object.assign(body, { agent, set, unset: flags.unset, restart: bools.has('restart') })
  }
  return body
}


/** `--set` names, as typed, to the defaults' own names. */
const KEYS: Record<string, keyof typeof DEFAULT_KEYS> = {
  model: 'model', effort: 'effort', 'permission-mode': 'permissionMode', 'remote-control': 'remoteControl',
  'start-at-login': 'startAtLogin', 'stop-account-sync': 'stopAccountSync', dreaming: 'dreaming',
}
const BOOLEAN = new Set<string>(['remoteControl', 'startAtLogin', 'stopAccountSync', 'dreaming'])

/** `--set effort=high` pairs as the Settings page's patch; `default` puts one back to not set. Throws what is wrong. */
export function parseSets(sets: readonly string[]): Record<string, unknown> {
  if (!sets.length) throw new Error('say what to change: --set KEY=VALUE (keys: ' + Object.keys(KEYS).join(', ') + ')')
  const out: Record<string, unknown> = {}
  for (const s of sets) {
    const at = s.indexOf('=')
    const key = KEYS[(at < 0 ? s : s.slice(0, at)).trim().replace(/([a-z])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase()]
    if (at < 0 || !key) throw new Error(`--set ${s}: KEY=VALUE, where KEY is one of ${Object.keys(KEYS).join(', ')}`)
    const raw = s.slice(at + 1).trim()
    if (raw.toLowerCase() === 'default' || raw === '') out[key] = null
    else if (BOOLEAN.has(key)) {
      const v = raw.toLowerCase()
      if (['on', 'true', 'yes'].includes(v)) out[key] = true
      else if (['off', 'false', 'no'].includes(v)) out[key] = false
      else throw new Error(`--set ${s}: on, off or default`)
    } else out[key] = raw
  }
  return out
}

async function setConfigLine(key: string, value: string | null): Promise<void> {
  const p = globalConfigPath(SEEYOURAI_HOME)
  const text = existsSync(p) ? readFileSync(p, 'utf8') : ''
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, setLiveEnvLine(text, key, value), { mode: 0o600 })
}

/** How the Maintainer is shown: its display name if the owner set one, else `<username>@<computer>`. */
export function maintainerShown(home: string, computer: string): string | null {
  const there = maintainerOf(home)
  if (!there) return null
  const names = readBotNames(home).find(b => b.name === there.name)
  let shown = ''
  try { shown = displayNameOf(parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), there.name), 'utf8'))) } catch { /* none */ }
  return shown || maintainerLabel(names?.username ?? there.name, computer)
}

function status(): void {
  const there = maintainerOf(SEEYOURAI_HOME)
  const off = maintainerOff(loadGlobalConfig(SEEYOURAI_HOME))
  const rec = readMaintainerRecord(SEEYOURAI_HOME)
  const now = Date.now()
  const open = readProposals(SEEYOURAI_HOME).filter(p => p.state === 'open' && now - p.at <= PROPOSAL_TTL_MS)
  say([
    there ? `Maintainer: ${maintainerShown(SEEYOURAI_HOME, hostname().split('.')[0] || hostname())}` : rec && !readBotNames(SEEYOURAI_HOME).some(b => b.id === rec.id) ? `Maintainer: none (${rec.name} was removed; it is not made again until: seeyourai maintainer on)` : 'Maintainer: none yet',
    `Made by seeyourai: ${off ? 'off' : 'on'}`,
    ...(there ? [actsEnabled(SEEYOURAI_HOME, there.name) ? 'Act on its own: on, the default (do applies at once within the rules; the owner can turn it off in Settings)' : 'Act on its own: off (do asks first, like propose; the owner turned it off and can turn it on in its Settings)'] : []),
    ...(open.length ? ['Waiting for your answer in the chat:', ...open.map(p => `  ${p.question}${p.why ? ` (${p.why})` : ''}`)] : []),
  ])
}

function settings(): void {
  const d = readDefaults(SEEYOURAI_HOME)
  const v = (x: string | boolean | null) => (x === null ? 'not set' : x === true ? 'on' : x === false ? 'off' : x)
  say([
    "This computer's defaults (every agent follows them unless it sets its own):",
    ...Object.entries(KEYS).map(([typed, k]) => `  ${typed.padEnd(18)} ${v(d[k])}`),
    'To change one, propose it: seeyourai maintainer propose --thread <thread> --set effort=high --why "…"',
  ])
}

const maintainer: Command = {
  name: 'maintainer',
  startsDaemon: args => args[0] === 'propose' || args[0] === 'do' || args[0] === 'ensure' || args[0] === 'on',
  help: [
    "  seeyourai maintainer [status]        [whole computer] this computer's Maintainer: who it is, and the changes waiting for your answer",
    "  seeyourai maintainer settings        [whole computer] this computer's defaults, as the Maintainer reads them",
    '  seeyourai maintainer propose --thread T --set KEY=VALUE [--set …] [--why TEXT]',
    '                                       [whole computer] put a Yes/No card for a change to the defaults in chat thread T;',
    '                                       the dashboard makes the change when the owner taps Yes (keys: model, effort,',
    '                                       permission-mode auto, remote-control, start-at-login, stop-account-sync, dreaming)',
    '  seeyourai maintainer propose delete PATH… [--why TEXT]   |   propose agent-config AGENT KEY=VALUE… [--unset KEY] [--restart] [--why TEXT]',
    '                                       [whole computer] the same for cleanup (moved to the trash, kept 7 days) and one agent\'s config',
    '  seeyourai maintainer do <the same words> [--ask]',
    '                                       [whole computer] with "Act on its own" on (owner setting, on by default) and every rule passing, the dashboard does it AT ONCE',
    '                                       and posts a receipt with Undo; otherwise it asks as propose does',
    '  seeyourai maintainer history [--kind K]  [whole computer] what was done, undone or declined here: check it before acting',
    '  seeyourai maintainer ensure          [whole computer] make the Maintainer if this computer should have one and has none',
    '  seeyourai maintainer on|off          [whole computer] let seeyourai make the Maintainer, or never (off keeps one that is there)',
  ],
  run: async (args, daemon) => {
    const sub = args[0] ?? 'status'
    if (sub === 'status' && args.length <= 1) return status()
    if (sub === 'settings' && args.length === 1) return settings()
    if (sub === 'history') {
      const { positionals, values } = parseArgs(args.slice(1), { valueFlags: ['kind'] })
      if (positionals.length) die('usage: seeyourai maintainer history [--kind settings|delete|agent-config]')
      const all = readDecisions(SEEYOURAI_HOME, values.kind || undefined)
      say(all.length ? ['What was done, undone or declined here (newest last). Ask instead of acting when the owner undid or declined something like it:', ...all.slice(-50).map(decisionLine)] : ['Nothing has been proposed or done yet.'])
      return
    }
    if (sub === 'propose' || sub === 'do') {
      let body: Record<string, unknown>
      try { body = parseAction(args.slice(1), sub) } catch (e) { die(e instanceof Error ? e.message : String(e)) }
      const r = await daemonPropose(DAEMON_PORT, SEEYOURAI_HOME, body, {}, sub)
      if (!r) die('the dashboard could not be asked (is it running? seeyourai daemon status)')
      if (r.status !== 200) die(String(r.body.error ?? `the dashboard said ${r.status}`))
      if (sub === 'do' && r.body.done === true) say([`Done: ${String(r.body.change)}`, 'A receipt with an Undo button is in the chat.'])
      else say([`Asked in the chat: ${String(r.body.change)}`, ...(r.body.asked ? [`(It asks first because ${String(r.body.asked)}.)`] : []), 'It changes only when your owner taps Yes there.'])
      return
    }
    if (sub === 'ensure' && args.length === 1) {
      const r = await ensureMaintainer({
        seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS,
        newBotDeps: { signedIn: () => loginCheck({ seeyouraiHome: SEEYOURAI_HOME, askDaemon: () => daemonMachine(DAEMON_PORT, SEEYOURAI_HOME) }) },
        bringUp: (name, service, o) => bringUp(name, service, lifecycle(daemon), o),
      })
      if (!r.made) say([ensureSays(r)])
      else say([...r.started, ...(r.notStarted ? [`${r.name} is made, but not started: ${r.notStarted}`, `Start it with: seeyourai agent start ${r.name}`] : [])])
      return
    }
    if ((sub === 'on' || sub === 'off') && args.length === 1) {
      const refused = cliOwnerRefusal(process.env, atTerminal(), sub === 'on' ? 'turn the Maintainer on' : 'turn the Maintainer off')
      if (refused) die(refused)
      if (sub === 'off') {
        await setConfigLine(MAINTAINER_SETTING, 'off')
        const there = maintainerOf(SEEYOURAI_HOME)
        say([`No Maintainer will be made on this computer.${there ? ` ${there.name} is still here; to remove it: seeyourai agent remove ${there.name}` : ''}`])
        return
      }
      await setConfigLine(MAINTAINER_SETTING, null)
      // A removed one is forgotten, so it is made again.
      const rec = readMaintainerRecord(SEEYOURAI_HOME)
      if (rec && !readBotNames(SEEYOURAI_HOME).some(b => b.id === rec.id)) rmSync(maintainerRecordPath(SEEYOURAI_HOME), { force: true })
      const r = await ensureMaintainer({
        seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS,
        bringUp: (name, service, o) => bringUp(name, service, lifecycle(daemon), o),
      })
      say([ensureSays(r), ...(r.made ? r.started : [])])
      return
    }
    die(USAGE)
  },
}

export const maintainerCommands: Command[] = [maintainer]
