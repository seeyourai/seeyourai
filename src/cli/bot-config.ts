// `seeyourai bot status|info|config|provider|access` and `idle-fit`: how a bot is set up, and
// changing it.

import { formatStaleLinks, staleRuntimeLinks } from '../lib/bot/skill-links-check.ts'
import { agentChecks, builtInSkills, formatFindings } from '../lib/bot/skill-checks.ts'
import { harnessSkillsDir } from '../lib/bot/skills-dir.ts'
import { stableHarnessDir } from '../lib/core/runtime-current.ts'
import { SleepRefusedError } from '../lib/bot/sleep-rules.ts'
import { readFile } from 'node:fs/promises'
import { trackedGenerated } from '../lib/harness/assemble-instructions.ts'
import { join, relative } from 'node:path'
import { parseArgs } from '../lib/core/args.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botEnvPath } from '../lib/bot/bot-roster.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { providerProjectsRoot } from '../lib/bot/provider.ts'
import { botDelivery } from '../commands/delivery.ts'
import { FsMemoryStore } from '../lib/bot/memory-store.ts'
import { parseJournalConfig } from '../lib/talk/talk-journal.ts'
import { collectBotStatus, formatFleetStatus } from '../commands/status.ts'
import { webOverMcp } from '../lib/channels/channel-status.ts'
import { gapsForBotDir } from '../commands/idle-fit.ts'
import { fitThreshold, formatFit } from '../lib/bot/idle-fit.ts'
import { enableHint, missingImports } from '../commands/talk-journal.ts'
import { formatHeld } from '../lib/bot/brain-guard.ts'
import { folderNotSaved, topLevel } from '../lib/system/git.ts'
import { botIsGit } from '../lib/bot/config.ts'
import { currentHeld, formatStaleRoot, staleRootFiles } from '../commands/sync.ts'
import { infoReport } from '../commands/info.ts'
import { accessBot, accessFileOf, botStateDir, type AccessSub } from '../commands/access.ts'
import { configGet, configList, configSet, configUnset, listBots, RoleProtectedError } from '../commands/bots.ts'
import { BOTS_DIR, die, managedHere, resolveBot, say, SEEYOURAI_HOME, SELF_HARNESS } from './context.ts'
import type { Command } from './command.ts'
import { PROVIDER_USAGE, setProvider, showModels, showProvider } from './provider-cli.ts'
import { cliBypassRefusal, describeMode, PermissionsError, readPermissionState, setPermissions } from '../commands/bot-permissions.ts'
import { askHidden, askOnce, atTerminal } from './prompt.ts'
import { SDK_CONFIG_USAGE, sdkConfig } from './sdk-config.ts'
import { BillingError, describeBilling, readBilling, setBilling } from '../commands/bot-billing.ts'
import { changesBilling, isBillingKey, type BillTo } from '../lib/bot/billing.ts'
import { RenameError, renameBot } from '../commands/bot-rename.ts'
import { renameUsername } from '../commands/bot-username.ts'
import { cliOwnerRefusal, leadNamed, leadBot, LeadError, leadHasFullScope, setLeadBot, setLeadFullScope } from '../lib/bot/lead-bot.ts'

import { isDisabled } from '../lib/bot/disabled.ts'

const status: Command = {
  name: 'status',
  botVerb: true,
  help: ['  seeyourai agent status [agent] [--json]  [this agent\'s config] per-agent, per-channel connection state (declared vs actually connected)'],
  run: cmdStatus,
}

// Declared-in-config and actually-connected are reported separately; otherwise a deaf bot reads RUNNING.
async function cmdStatus(args: string[]): Promise<void> {
  const json = args.includes('--json')
  const only = args.find(a => !a.startsWith('--'))
  const names = only ? [only] : (await listBots(BOTS_DIR, SEEYOURAI_HOME, hasSession)).map(e => e.name)

  const rows = []
  for (const name of names) {
    const ctx = await resolveBot(name)
    const delivery = botDelivery(ctx)
    rows.push(
      await collectBotStatus({
        botName: ctx.botName,
        tmuxSession: ctx.tmuxSession,
        botCmd: ctx.botCmd,
        stateDir: ctx.stateDir,
        delivery,
        mcpWeb: webOverMcp(ctx.botDir, delivery),
        logFile: ctx.logFile,
        disabled: isDisabled(ctx.raw),
        botDir: ctx.botDir,
      }),
    )
  }
  process.stdout.write(json ? JSON.stringify({ bots: rows }, null, 2) + '\n' : formatFleetStatus(rows))
}

const NOT_SAVED = (name: string): string => `${name}: this agent's folder is not in git, so nothing in it is saved. Run: git add . (in the agent's folder), or let the brain sync commit it; if the folder is ignored, remove it from .gitignore.\n`

/** What to print first: the not-saved warning, the sync-is-off note, or null to print the held-back report as usual. */
async function syncNote(ctx: { botDir: string; gitSync: string; botName: string }): Promise<string | null> {
  const unsaved = await folderNotSaved(ctx.botDir)
  if (ctx.gitSync === 'off') {
    return unsaved
      ? `${ctx.botName}: brain sync is off for this agent (GIT_SYNC=off) and its folder is not in git, so nothing in it is saved. Turn sync on (seeyourai agent config ${ctx.botName} set GIT_SYNC=auto) or commit the folder by hand.\n`
      : 'Brain sync is off for this agent.\n'
  }
  if (!(await botIsGit(ctx.botDir, ctx.gitSync))) return null
  return unsaved ? NOT_SAVED(ctx.botName) : null
}

const brainCheck: Command = {
  name: 'brain-check',
  botVerb: true,
  help: ['  seeyourai agent brain-check [agent]  [this agent\'s folder] check brain sync, start load, memory indexes, skills and references'],
  async run(args) {
    const names = args[0] ? [args[0]] : (await listBots(BOTS_DIR, SEEYOURAI_HOME, hasSession)).map(e => e.name)
    for (const name of names) {
      const ctx = await resolveBot(name)
      const tracked = await trackedGenerated(ctx.botDir)
      const warn = tracked.map(f => `${f} is generated at each launch but git still tracks it, so it churns every sync. It is untracked at the next launch, or run: git rm --cached ${f}\n`).join('')
      const stale = formatStaleLinks(await staleRuntimeLinks(ctx.seeyouraiHome, ctx.botDir))
      const { cliKnows } = await import('../cli.ts')
      const heldNow = await currentHeld(ctx)
      const top = heldNow.length ? await topLevel(ctx.botDir) : null
      const checks = formatFindings(await agentChecks({
        held: top ? heldNow.map(h => relative(ctx.botDir, join(top, h.path))) : [],
        home: ctx.seeyouraiHome,
        botDir: ctx.botDir,
        harness: ctx.harness,
        agent: ctx.botName,
        builtIn: await builtInSkills(await harnessSkillsDir(stableHarnessDir(ctx.seeyouraiHome, ctx.harnessDir))),
        knows: cliKnows,
        gitSync: ctx.gitSync,
      }))
      const reach = await (await import('../lib/bot/package-checks.ts')).memoryReachLine(ctx.botDir, ctx.botName, ctx.seeyouraiHome)
      const note = await syncNote(ctx)
      const root = note ? '' : formatStaleRoot(await staleRootFiles(ctx))
      const held = note ?? formatHeld(heldNow)
      // Never "nothing is held back" next to files that are not being backed up.
      const report = root && held.startsWith('Nothing is held back') ? root : held + root
      process.stdout.write((names.length > 1 ? `${name}\n` : '') + report + warn + stale + checks + (reach ?? ''))
    }
  },
}

const info: Command = {
  name: 'info',
  botVerb: true,
  help: ['  seeyourai agent info [agent]         [whole computer] show system + network info, and one/all agent configs'],
  run: cmdInfo,
}

async function cmdInfo(args: string[]): Promise<void> {
  process.stdout.write(await infoReport(SEEYOURAI_HOME, SELF_HARNESS, args[0]))
}

const config: Command = {
  name: 'config',
  botVerb: true,
  help: ['  seeyourai agent config <agent> [list|get KEY|set KEY=VAL|unset KEY]  [this agent\'s config] rewrites <agent>.env outside its folder; most keys apply on next restart', ...SDK_CONFIG_USAGE],
  run: cmdConfig,
}

const inAgentSession = (): boolean => Boolean(process.env.BOT_NAME || process.env.CLAUDECODE)
const BILLING_REFUSAL = "This runs inside an agent's session, and only you can read or change what an agent bills. Do it on your signed-in dashboard, or in your own terminal."

async function cmdConfig(args: string[]): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent config <agent> [list|get KEY|set KEY=VAL|unset KEY]')
  const sub = args[1] ?? 'list'
  if (sub.startsWith('sdk')) {
    try {
      const handled = await sdkConfig({
        home: SEEYOURAI_HOME,
        botsDir: BOTS_DIR,
        readKey: () => askHidden(atTerminal() ? 'Anthropic API key (not shown): ' : ''),
        out: say,
      }, name, sub, args.slice(2))
      if (handled) return
    } catch (e) {
      die(e instanceof Error ? e.message : String(e))
    }
  }
  if (inAgentSession()) {
    if (['get', 'set', 'unset', 'rm'].includes(sub) && args[2] && isBillingKey(args[2].split('=')[0]!)) die(BILLING_REFUSAL)
    // A speed bump, not a lock: an agent runs as your user and can edit the .env file itself.
    const unsetsCmd = ['unset', 'rm'].includes(sub) && args[2] === 'BOT_CMD'
    if (unsetsCmd || (sub === 'set' && args[2]?.startsWith('BOT_CMD='))) {
      const before = parseEnvFile(await readFile(botEnvPath(BOTS_DIR, name), 'utf8').catch(() => '')).BOT_CMD ?? ''
      if (changesBilling(before, unsetsCmd ? '' : args[2]!.slice('BOT_CMD='.length))) die(BILLING_REFUSAL)
    }
  }
  switch (sub) {
    case 'list':
    case 'ls':
      process.stdout.write((await configList(BOTS_DIR, name, { reveal: args.includes('--reveal'), keepMasked: inAgentSession() ? isBillingKey : undefined })) + '\n')
      return
    case 'get': {
      const key = args[2] ?? die('usage: seeyourai agent config <agent> get KEY')
      process.stdout.write((await configGet(BOTS_DIR, name, key)) + '\n')
      return
    }
    case 'set': {
      const kv = args[2] ?? die('usage: seeyourai agent config <agent> set KEY=VALUE')
      const eq = kv.indexOf('=')
      if (eq === -1) die('set needs KEY=VALUE')
      await configSet(BOTS_DIR, name, kv.slice(0, eq), kv.slice(eq + 1), false).catch(e => (e instanceof SleepRefusedError || e instanceof RoleProtectedError ? die(e.message) : Promise.reject(e)))
      process.stdout.write(`set ${kv.slice(0, eq)} in ${join(BOTS_DIR, name)}.env\n`)
      if (kv.slice(0, eq) === 'TALK_JOURNAL') {
        const declared = parseEnvFile(await Bun.file(join(BOTS_DIR, `${name}.env`)).text())
        const botDir = declaredBotDir(SEEYOURAI_HOME, name, declared)
        const cfg = parseJournalConfig(declared)
        if (cfg.enabled) {
          const missing = await missingImports(new FsMemoryStore(b => (b === name ? botDir : undefined)), name, cfg.daily)
          if (missing.length) process.stdout.write(enableHint(name, botDir, missing))
        }
      }
      return
    }
    case 'unset':
    case 'rm': {
      const key = args[2] ?? die('usage: seeyourai agent config <agent> unset KEY')
      await configUnset(BOTS_DIR, name, key, false).catch(e => (e instanceof RoleProtectedError ? die(e.message) : Promise.reject(e)))
      process.stdout.write(`unset ${key} in ${join(BOTS_DIR, name)}.env\n`)
      return
    }
    default:
      die(`config: unknown subcommand '${sub}' (list|get|set|unset)`)
  }
}

const RENAME_USAGE = 'usage: seeyourai agent rename <agent> "<New name>"   (or "" to show its ID again)'

const rename: Command = {
  name: 'rename',
  botVerb: true,
  help: [
    '  seeyourai agent rename <agent> "<New name>"',
    '                                       [this agent\'s config] rewrites BOT_DISPLAY_NAME in <agent>.env outside its folder; its ID, folder and mail',
    '                                       address stay the same, nothing restarts; "" shows the ID again',
  ],
  run: cmdRename,
}

async function cmdRename(args: string[]): Promise<void> {
  const id = args[0] ?? die(RENAME_USAGE)
  if (args.length < 2) die(RENAME_USAGE)
  try {
    const kept = await renameBot(BOTS_DIR, id, args.slice(1).join(' '))
    say([kept ? `${id} is now shown as "${kept}" (its ID stays ${id}).` : `${id} is shown by its ID again.`])
  } catch (e) {
    die(e instanceof RenameError || e instanceof Error ? e.message : String(e))
  }
}

const RENAME_ID_USAGE = 'usage: seeyourai agent rename-id <agent> <new username> [--dry-run] [--reuse-retired-id]'

// Not `rename` (the display name, what people read): this is what people @ and mail. The bot's ID, folder and
// session do not change and nothing restarts; the old username is dropped and mail to it bounces.
const renameId: Command = {
  name: 'rename-id',
  botVerb: true,
  help: [
    '  seeyourai agent rename-id <agent> <new username> [--dry-run] [--reuse-retired-id]',
    '                                       [this agent\'s config] rewrites <agent>.env outside its folder; change the username (what people @ and mail);',
    '                                       its ID, folder and session stay, and the old username is dropped (mail to it bounces). --dry-run lists what would change',
  ],
  run: cmdRenameId,
}

async function cmdRenameId(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['dry-run', 'reuse-retired-id'] })
  const [bot, to] = positionals
  if (!bot || !to || positionals.length > 2) die(RENAME_ID_USAGE)
  try {
    const r = await renameUsername(SEEYOURAI_HOME, bot, to, { dryRun: bools['dry-run'], reuseRetired: bools['reuse-retired-id'] })
    say(r.dryRun ? [`Changing ${bot}'s username to ${to} would (nothing was changed):`, ...r.changes.map(c => `  - ${c}`)] : [`${bot}'s username is now ${to}.`, ...r.changes.slice(1)])
  } catch (e) {
    die(e instanceof Error ? e.message : String(e))
  }
}

const LEAD_USAGE = 'usage: seeyourai agent lead [<agent> | --clear]   or   seeyourai agent lead <agent> --full-scope | --no-full-scope'

const lead: Command = {
  name: 'lead',
  botVerb: true,
  help: [
    '  seeyourai agent lead [<agent> | --clear]',
    '                                       [whole computer] your main agent: pinned first on the dashboard; one at most, never a gate.',
    '                                       No argument shows it; --clear removes it',
    '  seeyourai agent lead <agent> --full-scope | --no-full-scope',
    '                                       [whole computer] let the lead agent ask to change every agent\'s model, effort and restart',
    '                                       (each change waits for your OK); only you, at your own terminal',
  ],
  run: cmdLead,
}

async function cmdLead(args: string[]): Promise<void> {
  const flags = args.filter(a => a.startsWith('-'))
  const words = args.filter(a => !a.startsWith('-'))
  if (words.length > 1 || flags.length > 1 || flags.some(f => !['--clear', '--full-scope', '--no-full-scope'].includes(f))) die(LEAD_USAGE)
  try {
    if (flags[0] === '--clear') {
      if (words.length) die(LEAD_USAGE)
      await setLeadBot(SEEYOURAI_HOME, BOTS_DIR, null)
      say(['No lead agent now.'])
    } else if (flags[0] === '--full-scope' || flags[0] === '--no-full-scope') {
      const id = words[0] ?? die(LEAD_USAGE)
      if (leadBot(SEEYOURAI_HOME, BOTS_DIR) !== id) die(`${id} is not your lead agent. Choose it first: seeyourai agent lead ${id}`)
      if (flags[0] === '--no-full-scope') {
        await setLeadFullScope(SEEYOURAI_HOME, BOTS_DIR, false)
        return say([`${id} no longer has full scope: it may change only itself.`])
      }
      const refused = cliOwnerRefusal(process.env, atTerminal(), 'give the lead agent full scope')
      if (refused) die(refused)
      const typed = await askOnce(`${id} will be able to ask to change the model, effort and restart of every agent on this computer; each change waits for your OK. Type ${id} to give it full scope: `).catch(() => '')
      if (typed.trim() !== id) die('Not changed.')
      await setLeadFullScope(SEEYOURAI_HOME, BOTS_DIR, true)
      say([`${id} has full scope. Its fleet changes wait for your OK on the dashboard, or: seeyourai fleet requests`])
    } else if (words[0]) {
      await setLeadBot(SEEYOURAI_HOME, BOTS_DIR, words[0])
      say([`${words[0]} is now your lead agent.`])
    } else {
      const now = leadBot(SEEYOURAI_HOME, BOTS_DIR)
      const named = leadNamed(SEEYOURAI_HOME)
      const scope = now && leadHasFullScope(SEEYOURAI_HOME, BOTS_DIR) ? ' It has full scope: it may ask to change every agent\'s model, effort and restart, on your OK.' : ''
      say([now ? `Your lead agent is ${now}.${scope}` : named ? `No lead agent: ${named} no longer exists. Pick one with: seeyourai agent lead <agent>` : 'No lead agent. Pick one with: seeyourai agent lead <agent>'])
    }
  } catch (e) {
    die(e instanceof LeadError || e instanceof Error ? e.message : String(e))
  }
}

const provider: Command = {
  name: 'provider',
  botVerb: true,
  help: [
    '  seeyourai agent provider <agent> [claude | ollama [--model NAME] [--context N] [--replies tool|fallback|text]] [--fix-cmd]',
    '                                       [this agent\'s config] rewrites <agent>.env outside its folder; what it runs on, and changing that',
    '                                       (what is left out stays; --fix-cmd also changes BOT_CMD to suit); needs a restart',
    '  seeyourai agent provider <agent> models  [this agent\'s config] the models it could use',
  ],
  run: cmdProvider,
}

async function cmdProvider(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, { valueFlags: ['model', 'context', 'replies'], boolFlags: ['fix-cmd'] })
  const name = positionals[0] ?? die(PROVIDER_USAGE)
  const bot = await managedHere(name)
  const p = { envPath: bot.envPath, bot: name, seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS }
  const to = positionals[1]
  if (to === undefined) return say(await showProvider(p))
  if (to === 'models') {
    const r = await showModels(p)
    say(r.lines)
    if (!r.ok) process.exitCode = 1
    return
  }
  if (to !== 'claude' && to !== 'ollama') die(PROVIDER_USAGE)
  try {
    say(await setProvider(p, to, { model: values.model, context: values.context, replies: values.replies, fixCmd: bools['fix-cmd'] }))
  } catch (e) {
    die(e instanceof Error ? e.message : String(e))
  }
}

const access: Command = {
  name: 'access',
  botVerb: true,
  help: ['  seeyourai agent access <agent> [list|pair <code>|deny <code>|add <id>|remove <id>|policy <mode>]  [this agent\'s config] Telegram pairing state'],
  run: cmdAccess,
}

async function cmdAccess(args: string[]): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai agent access <agent> [list|pair|deny|add|remove|policy]')
  const sub = (args[1] ?? 'list') as AccessSub
  const arg = args[2] ?? ''
  if (sub !== 'list' && !arg) die(`access ${sub} needs an argument`)
  const stateDir = await botStateDir(SEEYOURAI_HOME, BOTS_DIR, name)
  const accessFile = accessFileOf(stateDir)
  process.stdout.write((await accessBot(accessFile, sub, arg)) + '\n')
}

const PERMISSIONS_USAGE = 'usage: seeyourai agent permissions <agent> [auto|bypass]'

const permissions: Command = {
  name: 'permissions',
  botVerb: true,
  help: [
    '  seeyourai agent permissions <agent> [auto|bypass]',
    '                                       [this agent\'s config] rewrites PERMISSIONS in <agent>.env outside its folder; how it answers permission prompts:',
    '                                       auto (risky actions checked) or bypass (nothing checked; you type the agent\'s name, an agent cannot);',
    '                                       applies on its next restart',
  ],
  run: cmdPermissions,
}

async function cmdPermissions(args: string[]): Promise<void> {
  const name = args[0] ?? die(PERMISSIONS_USAGE)
  const to = args[1]
  const p = { botsDir: BOTS_DIR, bot: name }
  try {
    if (to === undefined) {
      const s = await readPermissionState(p)
      say([`${name}: ${describeMode(s)}`, ...(s.fixed ? [s.fixed] : []), ...(s.warning ? [s.warning] : [])])
      return
    }
    if (to !== 'auto' && to !== 'bypass') die(PERMISSIONS_USAGE)
    if (to === 'bypass') {
      const refused = cliBypassRefusal(process.env, atTerminal())
      if (refused) die(refused)
      const typed = await askOnce(`It will run any command and change any file your account can, with no check. Type ${name} to turn permission checks off: `).catch(() => '')
      if (typed.trim() !== name) die('Not changed.')
    }
    const r = await setPermissions(p, to)
    if (!r.changed) return say([`${name} is already set to ${to}.`])
    say([
      `${name}: ${describeMode({ mode: to })}.`,
      `Saved in ${join(BOTS_DIR, name)}.env; it applies when ${name} next restarts: seeyourai agent restart ${name}`,
      ...(to === 'bypass' ? ['Recorded as your choice (PERMISSIONS=bypass), so it stays on bypass after updates.'] : []),
    ])
  } catch (e) {
    die(e instanceof PermissionsError || e instanceof Error ? e.message : String(e))
  }
}

const BILLING_USAGE = 'usage: seeyourai agent billing <agent> [plan | api-key [--workspace ID]] [--key-stdin] [--remove-key] [--drop-hand-settings]'

const billing: Command = {
  name: 'billing',
  botVerb: true,
  help: [
    '  seeyourai agent billing <agent> [plan | api-key [--workspace ID]] [--key-stdin] [--remove-key] [--drop-hand-settings]',
    '                                       [this agent\'s config] what a Claude Code agent bills: its plan (default) or an Anthropic API key;',
    '                                       --key-stdin reads the key from stdin (never an argument); --workspace \'\' clears it;',
    '                                       --drop-hand-settings takes a hand-written --settings out of BOT_CMD; applies on its next restart',
  ],
  run: cmdBilling,
}

async function cmdBilling(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, { valueFlags: ['workspace'], boolFlags: ['key-stdin', 'remove-key', 'drop-hand-settings'] })
  const name = positionals[0] ?? die(BILLING_USAGE)
  const to = positionals[1]
  if (positionals.length > 2 || (to !== undefined && to !== 'plan' && to !== 'api-key')) die(BILLING_USAGE)
  const p = { seeyouraiHome: SEEYOURAI_HOME, botsDir: BOTS_DIR, bot: name }
  try {
    const asks = to !== undefined || values.workspace !== undefined || bools['key-stdin'] || bools['remove-key'] || bools['drop-hand-settings']
    if (!asks) return say(describeBilling(await readBilling(p)))
    // Who pays is the owner's call: not an agent's, its own included.
    if (process.env.BOT_NAME || process.env.CLAUDECODE) die(`This runs inside an agent's session (${process.env.BOT_NAME}), and only you can change what an agent bills. Do it on your signed-in dashboard, or in your own terminal.`)
    const key = bools['key-stdin'] ? (await Bun.stdin.text()).trim() : undefined
    const r = await setBilling(p, { to: to as BillTo | undefined, key, workspace: values.workspace, removeKey: bools['remove-key'], dropHandSettings: bools['drop-hand-settings'] })
    say([...describeBilling(await readBilling(p)), r.changed ? `Saved in ${join(BOTS_DIR, name)}.env; it applies when ${name} next restarts: seeyourai agent restart ${name}` : 'Nothing to change.'])
  } catch (e) {
    die(e instanceof BillingError || e instanceof Error ? e.message : String(e))
  }
}

const idleFit: Command = {
  name: 'idle-fit',
  run: cmdIdleFit,
}

// Compute IDLE_CLEAR_MINUTES from a bot's own activity history; idle distributions
// differ per bot, so no constant fits.
async function cmdIdleFit(args: string[]): Promise<void> {
  const { positionals, bools } = parseArgs(args, { boolFlags: ['apply', 'all'] })
  const names = bools.all
    ? (await listBots(BOTS_DIR, SEEYOURAI_HOME, hasSession)).map(e => e.name)
    : [positionals[0] ?? die('usage: seeyourai idle-fit <agent>|--all [--apply]')]

  for (const name of names) {
    const ctx = await resolveBot(name)
    const gaps = gapsForBotDir(ctx.botDir, providerProjectsRoot(ctx.provider))
    const fit = fitThreshold(gaps)
    const current = ctx.raw.IDLE_CLEAR_MINUTES ?? ''
    process.stdout.write('\n' + formatFit(name, fit, current) + '\n')

    if (!bools.apply) continue
    if (fit.recommended === null) {
      process.stdout.write(`  not applying to ${name} — no defensible recommendation\n`)
      continue
    }
    if (current === String(fit.recommended)) {
      process.stdout.write(`  ${name} already set to ${current} — unchanged\n`)
      continue
    }
    await configSet(BOTS_DIR, name, 'IDLE_CLEAR_MINUTES', String(fit.recommended))
    process.stdout.write(`  applied: ${name} IDLE_CLEAR_MINUTES ${current || '(unset)'} -> ${fit.recommended}\n`)
  }
}

export const botConfigCommands: Command[] = [status, brainCheck, info, config, rename, renameId, lead, provider, permissions, billing, access, idleFit]
