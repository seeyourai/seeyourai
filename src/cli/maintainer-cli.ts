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
import { readBotNames, resolveBot } from '../lib/bot/bot-username.ts'
import { botRefs } from '../lib/bot/bot-roster.ts'
import { BrainReadError, listBrainFiles, readBrainFile } from '../lib/bot/agent-brain-read.ts'
import { DEFAULT_KEYS } from '../lib/bot/install-defaults.ts'
import { readDefaults } from '../commands/install-defaults.ts'
import { ensureMaintainer, ensureSays } from '../commands/maintainer.ts'
import { readProposals, PROPOSAL_TTL_MS } from '../commands/maintainer-proposals.ts'
import { bringUp } from '../commands/bot-lifecycle.ts'
import { daemonMachine, daemonPropose } from '../commands/ask-daemon.ts'
import { loginCheck } from '../commands/machine-check.ts'
import { DAEMON_PORT, die, lifecycle, say, SEEYOURAI_HOME, SELF_HARNESS } from './context.ts'
import { atTerminal } from './prompt.ts'
import type { Command } from './command.ts'

const USAGE = 'usage: seeyourai maintainer [status | settings | brain AGENT [--file PATH] | propose --thread T --set KEY=VALUE [--set …] [--why TEXT] | ensure | on | off]'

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

/** `maintainer brain <agent> [--file path]`: the agent's brain files, read-only: the list, or one file. */
async function brain(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['file'] })
  if (positionals.length !== 1) die('usage: seeyourai maintainer brain <agent> [--file memory/<note>.md]')
  const named = positionals[0]!
  const who = resolveBot(SEEYOURAI_HOME, named)
  const ref = (await botRefs({ seeyouraiHome: SEEYOURAI_HOME, includeDeclared: true })).find(r => r.name === (who?.name ?? named))
  if (!who || !ref) die(`no agent named ${named} (seeyourai agent list)`)
  try {
    if (values.file) {
      const f = await readBrainFile(ref.dir, values.file)
      say([`# ${who.name}: ${f.path}${f.cut ? ' (cut: longer than it shows)' : ''}`, f.text])
    } else {
      const files = await listBrainFiles(ref.dir)
      say([`${who.name}: ${files.length} brain files (read one with: seeyourai maintainer brain ${who.name} --file <path>)`, ...files.map(f => `  ${f}`), 'Its recent learning: seeyourai learn history --agent ' + who.name])
    }
  } catch (e) {
    if (e instanceof BrainReadError) die(e.message)
    throw e
  }
}

const maintainer: Command = {
  name: 'maintainer',
  startsDaemon: args => args[0] === 'propose' || args[0] === 'ensure' || args[0] === 'on',
  help: [
    "  seeyourai maintainer [status]        [whole computer] this computer's Maintainer: who it is, and the changes waiting for your answer",
    "  seeyourai maintainer settings        [whole computer] this computer's defaults, as the Maintainer reads them",
    "  seeyourai maintainer brain AGENT [--file PATH]",
    "                                       [whole computer] read-only: the files that make up what AGENT knows (instructions, memory, skills), or one of them",
    '  seeyourai maintainer propose --thread T --set KEY=VALUE [--set …] [--why TEXT]',
    '                                       [whole computer] put a Yes/No card for a change to the defaults in chat thread T;',
    '                                       the dashboard makes the change when the owner taps Yes (keys: model, effort,',
    '                                       permission-mode auto, remote-control, start-at-login, stop-account-sync, dreaming)',
    '  seeyourai maintainer ensure          [whole computer] make the Maintainer if this computer should have one and has none',
    '  seeyourai maintainer on|off          [whole computer] let seeyourai make the Maintainer, or never (off keeps one that is there)',
  ],
  run: async (args, daemon) => {
    const sub = args[0] ?? 'status'
    if (sub === 'status' && args.length <= 1) return status()
    if (sub === 'settings' && args.length === 1) return settings()
    if (sub === 'brain') return brain(args.slice(1))
    if (sub === 'propose') {
      const sets: string[] = []
      const rest: string[] = []
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--set') {
          const v = args[++i]
          if (v === undefined) die('--set needs KEY=VALUE')
          sets.push(v)
        } else rest.push(args[i]!)
      }
      const { positionals, values } = parseArgs(rest, { valueFlags: ['thread', 'why'] })
      if (positionals.length || !values.thread) die('usage: seeyourai maintainer propose --thread T --set KEY=VALUE [--set …] [--why TEXT]')
      let set: Record<string, unknown>
      try { set = parseSets(sets) } catch (e) { die(e instanceof Error ? e.message : String(e)) }
      const r = await daemonPropose(DAEMON_PORT, SEEYOURAI_HOME, { thread: values.thread, set, why: values.why ?? '' })
      if (!r) die('the dashboard could not be asked (is it running? seeyourai daemon status)')
      if (r.status !== 200) die(String(r.body.error ?? `the dashboard said ${r.status}`))
      say([`Asked in the chat: ${String(r.body.change)}`, 'It changes only when your owner taps Yes there.'])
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
