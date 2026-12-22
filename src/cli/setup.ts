// `seeyourai setup`, `doctor` and `speech`: getting this machine ready for bots.

import { agentControl } from '../session/control.ts'
import { detectJobSandbox } from '../workers/app.ts'
import { parseArgs } from '../lib/core/args.ts'
import { botPath, declaredBot, declaredBots, cliOwnerRefusal } from '../agents/index.ts'
import { hasSession, serverPath } from '../lib/system/tmux.ts'
import { ensureDaemonRunning } from '../service/app.ts'
import { daemonMachine } from '../commands/ask-daemon.ts'
import { ClaudeLogin, signInEnv } from '../ai-setup/app.ts'
import { chatOf, replyAfter } from '../chat/index.ts'
import { MAX_WAIT_MS } from '../lib/core/hold-timeout.ts'
import { blocking, formatChecks, machineChecks, machineOk, noOllama } from '../commands/machine-check.ts'
import { afterUpdateText, checkChannels, checkText } from '../channels/app.ts'
import { DAEMON_PORT, die, SELF_HARNESS, SAY_IN, say, SEEYOURAI_HOME, SELF_RUN, type DaemonStart, lifecycle } from './context.ts'
import { askOnce, atTerminal } from './prompt.ts'
import type { Command } from './command.ts'
import { missing, setupSteps, throughSsh, type SetupCliDeps } from './setup-cli.ts'
import { speechSetup, speechStatus, type SpeechCliDeps } from '../voice/app.ts'
import { makeBot, reportReady } from './bot-manage.ts'
import { ensureMaintainer, ensureSays, inJobOrCopy } from '../host/app.ts'
import { channelsOn } from '../channels/index.ts'
import { isMaintainerBot } from '../host/index.ts'

/** `maintainer ensure`, said in a line or two; never fails setup. */
async function runMaintainerEnsure(daemon: DaemonStart): Promise<void> {
  if (inJobOrCopy(process.env)) return
  try {
    const r = await ensureMaintainer({ seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, bringUp: agentControl(lifecycle(daemon)).bringUp })
    if (r.made || r.why !== 'exists') say([ensureSays(r), ...(r.made && r.notStarted ? [`It is not started yet: ${r.notStarted}`] : [])])
  } catch (e) {
    say([`The Steward was not made: ${e instanceof Error ? e.message : String(e)}. The dashboard tries again on its own.`])
  }
}

/** Asks; Ctrl-C or Ctrl-D stops setup. */
const askHere = (question: string) => askOnce(question).catch(() => { throw new Error('stopped') })

/** What `setup` does (its words and help: ./table/setup.ts). */
export const setup: Command['run'] = async (args, given) => {
  if (args.length) die('usage: seeyourai setup')
  const login = new ClaudeLogin()
  const d: SetupCliDeps = {
    needs: async () => blocking(await machineChecks({ seeyouraiHome: SEEYOURAI_HOME, port: DAEMON_PORT, shell: true, ...noOllama })),
    login: {
      keychainNote: () => login.keychainNote(),
      // Over SSH Claude looks signed out whether it is or not; the dashboard can tell.
      status: () => throughSsh(login, () => daemonMachine(DAEMON_PORT, SEEYOURAI_HOME)),
    },
    signIn: async () => {
      const path = botPath((await serverPath().catch(() => null)) ?? process.env.PATH)
      const stay = () => {} // Ctrl-C ends the sign-in, not this
      process.on('SIGINT', stay)
      try {
        await Bun.spawn([Bun.which('claude', { PATH: path }) ?? 'claude', 'auth', 'login'], { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit', env: { ...signInEnv(process.env), PATH: path } }).exited
      } finally {
        process.off('SIGINT', stay)
      }
    },
    // Not the Steward, which the dashboard may have made already: setup is about the owner's own agents.
    bots: async () => (await declaredBots(SEEYOURAI_HOME, hasSession)).filter(b => !isMaintainerBot(SEEYOURAI_HOME, b.name)),
    brain: { home: SEEYOURAI_HOME },
  }
  if (!atTerminal()) {
    const lines = await missing(d)
    say(lines.length ? ['not set up yet:', ...lines.map(l => `  ${l}`), 'Run this at a terminal, or open /setup in the dashboard.'] : ['set up'])
    if (lines.length) process.exitCode = 1
    return
  }
  // Setup leaves the dashboard alone until someone is at the terminal; then it starts it itself.
  const daemon: DaemonStart = process.env.SEEYOURAI_TEST_SANDBOX !== '1' ? await ensureDaemonRunning({ port: DAEMON_PORT, selfRun: SELF_RUN }).catch(() => undefined) : given
  const wide = process.stdout.columns || 80
  const flags = await setupSteps(d, { ask: askHere, say: l => say([l]), progress: l => process.stdout.write(`\r${l.padEnd(wide - 1).slice(0, wide - 1)}\r`) })
  if (!flags) return
  // Before the first agent: do channels work here? Found out now, with no agent, so it starts the right way.
  if (flags && process.env.SEEYOURAI_TEST_SANDBOX !== '1') {
    say(['Checking whether Claude Code lets messages reach agents here (a few seconds)...'])
    say([`Claude Code channels: ${checkText(await checkChannels({ seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS }), Date.now())}`])
  }
  const made = await makeBot(flags, daemon)
  if (!made) return
  const { name } = made
  for (let { ready } = made; !ready;) {
    await askHere(`When that is done, or answered in its terminal (seeyourai agent attach ${name}), press Enter to look again: `)
    process.exitCode = 0
    ready = await reportReady((await declaredBot(SEEYOURAI_HOME, name))!)
  }
  // This computer's Steward, once there is a first agent (docs/STEWARD.md). A failure here leaves setup done.
  await runMaintainerEnsure(daemon)
  const text = (await askHere(`Say something to ${name}: (Enter: Hello! Who are you?) `)).trim() || 'Hello! Who are you?'
  await chatOf(SEEYOURAI_HOME, name).start(SAY_IN)
  const sent = await chatOf(SEEYOURAI_HOME, name).hear(SAY_IN, text)
  say([`Waiting for its answer.${flags.includes('ollama') ? ' The first one can take minutes on a model that runs here.' : ''}`])
  for (let i = 0; i < 5; i++) {
    const answer = replyAfter(await chatOf(SEEYOURAI_HOME, name).answers(SAY_IN, { after: sent.id, waitMs: MAX_WAIT_MS }), sent.id)
    if (answer) return say([`${name}: ${answer.text}`])
  }
  say([`No answer in five minutes. It may still come: http://localhost:${DAEMON_PORT}/talk?bot=${name}. Its terminal:  seeyourai agent attach ${name}`])
  process.exitCode = 2
}

/** What `doctor` does (its words and help: ./table/setup.ts). */
export const doctor: Command['run'] = async (args) => {
  const { bools } = parseArgs(args, { boolFlags: ['json'] })
  const checks = await machineChecks({ seeyouraiHome: SEEYOURAI_HOME, port: DAEMON_PORT, shell: true, askDaemon: () => daemonMachine(DAEMON_PORT, SEEYOURAI_HOME), jobSandbox: async () => (await detectJobSandbox()).state })
  process.stdout.write((bools.json ? JSON.stringify({ ok: machineOk(checks), checks }, null, 2) : formatChecks(checks)) + '\n')
  if (!machineOk(checks)) process.exitCode = 1
}

/** What `speech` does (its words and help: ./table/setup.ts). */
export const speech: Command['run'] = async (args) => {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['yes'] })
  const sub = positionals[0] ?? 'status'
  if (!['status', 'setup'].includes(sub) || positionals.length > 1) die('usage: seeyourai speech [status | setup [--yes]]')
  const stop = new AbortController()
  const deps: SpeechCliDeps = {
    out: text => void process.stdout.write(text),
    tty: !!process.stdout.isTTY,
    ask: atTerminal() ? question => askOnce(question).catch(() => '') : undefined, // left: no answer
    dashboard: async () => (await daemonMachine(DAEMON_PORT, SEEYOURAI_HOME))?.find(c => c.id === 'speech') ?? null,
    signal: stop.signal,
  }
  if (sub === 'status') { process.exitCode = await speechStatus(deps); return }
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => stop.abort())
  process.exit(await speechSetup({ yes: !!bools.yes }, deps))
}

/** What `delivery` does (its words and help: ./table/setup.ts). */
export const delivery: Command['run'] = async (args) => {
  const here = channelsOn(SEEYOURAI_HOME)
  const sub = args[0] ?? 'status'
  if (args.length > 1 || !['status', 'check', 'auto', 'channels', 'typed'].includes(sub)) die('usage: seeyourai delivery [check | auto | channels | typed]')
  if (sub === 'auto' || sub === 'channels' || sub === 'typed') {
    const refused = cliOwnerRefusal(process.env, atTerminal(), 'change how all agents on this computer get their messages')
    if (refused) die(refused)
    await here.setDelivery(sub)
    say([`All agents on this computer: ${sub}. Agents that set BOT_DELIVERY themselves keep it; the others follow this at their next start.`])
    return
  }
  if (sub === 'check') {
    const run = () => checkChannels({ seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS })
    // Run by `update`: quiet unless the owner has something to do. A variable, not a flag, so an older release still checks.
    if (process.env.SEEYOURAI_AFTER_UPDATE === '1') {
      const line = afterUpdateText(await run(), Date.now())
      if (line) say([line])
      return
    }
    say(['Asking Claude Code (a few seconds)...'])
    // What this check found, even when it learned nothing and the answer kept is an older one.
    say([checkText(await run(), Date.now())])
    return
  }
  say([`Claude Code channels: ${here.text()}`, `All agents on this computer: ${here.delivery()}`])
}
