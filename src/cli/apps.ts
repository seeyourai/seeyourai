// `seeyourai app|provision`: tokens for apps that talk to bots, and the bots made for an app's users.

import { join } from 'node:path'
import { homedir } from 'node:os'
import { parseArgs } from '../lib/core/args.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { hasSession, killSession } from '../lib/system/tmux.ts'
import { execCapture } from '../lib/system/proc.ts'
import { formatProvisionPlan, formatProvisionList, formatProvisionUpdate, provisionAdd, provisionList, provisionRemove, provisionUpdate, type ProvisionDeps } from '../commands/provision.ts'
import { BOTS_DIR, die, SEEYOURAI_HOME, SELF_HARNESS } from './context.ts'
import type { Command } from './command.ts'
import { appAddBot, appCreate, appList, appRemoveBot, appRevoke } from './app-tokens-cli.ts'

const app: Command = {
  name: 'app',
  startsDaemon: false,
  help: [
    '  seeyourai app create NAME --bots AGENT[,AGENT…]   [whole computer] token for the loopback app talk API (printed once)',
    '  seeyourai app list | revoke NAME     [whole computer] list / revoke app tokens (see docs/app-talk-api.md)',
    "  seeyourai app add-bot|remove-bot APP AGENT   [whole computer] widen / narrow an app's agent list (token unchanged)",
  ],
  run: cmdApp,
}

// App talk API tokens: file edits only; the daemon re-reads the file per request.
async function cmdApp(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['bots', 'bots-dir'] })
  const sub = positionals[0] ?? 'list'
  const deps = {
    seeyouraiHome: SEEYOURAI_HOME,
    gather: { botsDir: values['bots-dir'], seeyouraiHome: SEEYOURAI_HOME, includeDeclared: true, hasSession },
  }
  switch (sub) {
    case 'list': case 'ls':
      process.stdout.write(await appList(deps))
      return
    case 'create': {
      const name = positionals[1] ?? die('usage: seeyourai app create <name> --bots <bot>[,<bot>…]')
      const bots = (values.bots ?? '').split(',').map(b => b.trim()).filter(Boolean)
      if (!bots.length) die('usage: seeyourai app create <name> --bots <bot>[,<bot>…]')
      const r = await appCreate(name, bots, deps)
      ;(r.ok ? process.stdout : process.stderr).write(r.text)
      if (!r.ok) process.exit(1)
      return
    }
    case 'add-bot': case 'remove-bot': {
      const [name, bot] = [positionals[1], positionals[2]]
      if (!name || !bot) die(`usage: seeyourai app ${sub} <app> <bot>`)
      const r = sub === 'add-bot' ? await appAddBot(name, bot, deps) : await appRemoveBot(name, bot, deps)
      ;(r.ok ? process.stdout : process.stderr).write(r.text)
      if (!r.ok) process.exit(1)
      return
    }
    case 'revoke': case 'rm': {
      const name = positionals[1] ?? die('usage: seeyourai app revoke <name>')
      const r = await appRevoke(name, deps)
      ;(r.ok ? process.stdout : process.stderr).write(r.text)
      if (!r.ok) process.exit(1)
      return
    }
  }
  die(`app: unknown subcommand '${sub}' (create|list|revoke|add-bot|remove-bot)`)
}

const provision: Command = {
  name: 'provision',
  startsDaemon: false,
  help: [
    '  seeyourai provision add --app APP --external-id UUID --template PATH [--prefix P] [--name NAME] [--about TEXT | --about-file PATH|-] [--approver-bot BOT] [--speech-model default|alt] [--talk-journal THREADS|off] [--talk-journal-guidance PATH] [--json] [--dry-run] [--no-start]',
    '                                       [whole computer] one locked-down agent per app user, in ~/.seeyourai/provisioned/ (docs/app-talk-api.md);',
    "                                       the talk journal is on for thread 'app' unless --talk-journal says otherwise (docs/talk-journal.md)",
    '  seeyourai provision update --app APP --external-id UUID [--name NAME] [--about TEXT | --about-file PATH|-] [--speech-model default|alt] [--talk-journal THREADS|off] [--talk-journal-guidance PATH] [--json] [--dry-run]',
    "                                       rewrite the display name and/or about ('' clears; next session), or the speech model (next clip),",
    "                                       or the talk journal and its guidance ('' clears)",
    '  seeyourai provision list [--app APP] [--json]   [whole computer] provisioned agents: app, external id, approver, tokens, running?',
    '  seeyourai provision remove (--bot BOT | --app APP --external-id UUID) [--json] [--dry-run]',
    '                                       [whole computer] unload + move to provisioned/.removed/ (never deletes)',
  ],
  run: cmdProvision,
}

async function cmdProvision(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, {
    valueFlags: ['app', 'external-id', 'template', 'prefix', 'name', 'about', 'about-file', 'approver-bot', 'bot', 'otel-endpoint', 'speech-model', 'talk-journal', 'talk-journal-guidance'],
    boolFlags: ['json', 'dry-run', 'no-start'],
  })
  const sub = positionals[0] ?? 'list'
  const deps = provisionDeps()
  // The about text is untrusted; --about-file (or `-` for stdin) keeps it off the command line.
  const readAbout = async (): Promise<string | undefined> => {
    const file = values['about-file']
    if (file !== undefined && values.about !== undefined) die('pass --about or --about-file, not both')
    if (file === undefined) return values.about
    return file === '-' ? await Bun.stdin.text() : await Bun.file(expandTilde(file)).text()
  }
  switch (sub) {
    case 'add': {
      if (!values.app || !values['external-id'] || !values.template) die('usage: seeyourai provision add --app <app> --external-id <uuid> --template <CLAUDE.md template> [--prefix <p>] [--name <name>] [--about <text> | --about-file <path>|-] [--approver-bot <bot>] [--speech-model default|alt] [--talk-journal THREADS|off] [--talk-journal-guidance PATH] [--json] [--dry-run] [--no-start]')
      // Telemetry is per host, not per bot: --otel-endpoint, else PROVISION_OTEL_ENDPOINT in <harness home>/config.
      const cfg = parseEnvFile(await Bun.file(join(SEEYOURAI_HOME, 'config')).text().catch(() => ''))
      const otel = (values['otel-endpoint'] ?? cfg.PROVISION_OTEL_ENDPOINT ?? '').trim() || undefined
      if (otel && !/^https?:\/\/[A-Za-z0-9.\-\[\]:]+\/?$/.test(otel)) die(`--otel-endpoint: not an http(s)://host[:port] URL: ${otel}`)
      const r = await provisionAdd({
        app: values.app,
        externalId: values['external-id'],
        template: values.template,
        prefix: values.prefix,
        name: values.name,
        about: await readAbout(),
        approverBot: values['approver-bot'],
        otelEndpoint: otel,
        speechModel: values['speech-model'],
        talkJournal: values['talk-journal'],
        talkJournalGuidance: values['talk-journal-guidance'],
        dryRun: bools['dry-run'],
        start: !bools['no-start'],
      }, deps)
      for (const w of r.warnings) process.stderr.write(`warning: ${w}\n`)
      if (r.dryRun) { process.stdout.write(formatProvisionPlan(r)); return }
      process.stdout.write(bools.json ? JSON.stringify({ app: r.app, external_id: r.external_id, bot: r.bot, bot_dir: r.bot_dir }) + '\n' : `${r.bot}\n`)
      return
    }
    case 'update': {
      const about = await readAbout()
      if (!values.app || !values['external-id'] || (about === undefined && values.name === undefined && values['speech-model'] === undefined && values['talk-journal'] === undefined && values['talk-journal-guidance'] === undefined)) die("usage: seeyourai provision update --app <app> --external-id <uuid> [--name <name>] [--about <text> | --about-file <path>|-] [--speech-model default|alt] [--talk-journal THREADS|off] [--talk-journal-guidance PATH] [--json] [--dry-run]   (--about '' clears it)")
      const r = await provisionUpdate({ app: values.app, externalId: values['external-id'], about, name: values.name, speechModel: values['speech-model'], talkJournal: values['talk-journal'], talkJournalGuidance: values['talk-journal-guidance'], dryRun: bools['dry-run'] }, deps)
      process.stdout.write(bools.json ? JSON.stringify(r) + '\n' : formatProvisionUpdate(r))
      return
    }
    case 'list': case 'ls': {
      const entries = await provisionList(deps, { app: values.app })
      process.stdout.write(bools.json ? JSON.stringify(entries, null, 2) + '\n' : formatProvisionList(entries))
      return
    }
    case 'remove': case 'rm': {
      const r = await provisionRemove({ bot: values.bot ?? positionals[1], app: values.app, externalId: values['external-id'], dryRun: bools['dry-run'] }, deps)
      if (bools.json) { process.stdout.write(JSON.stringify(r) + '\n'); return }
      process.stdout.write([`provision remove${r.dryRun ? ' (dry run — nothing done)' : ''}: ${r.bot} (${r.app} user ${r.external_id})`, ...r.steps.map(s => `  ${s}`), ''].join('\n'))
      return
    }
  }
  die(`provision: unknown subcommand '${sub}' (add|list|update|remove)`)
}

// Provisioned bots (commands/provision). Pure file edits + launchctl; no daemon round-trip.
function provisionDeps(): ProvisionDeps {
  return {
    seeyouraiHome: SEEYOURAI_HOME,
    botsDir: BOTS_DIR,
    harnessDir: SELF_HARNESS,
    home: homedir(),
    launchAgentsDir: join(homedir(), 'Library', 'LaunchAgents'),
    platform: process.platform,
    uid: process.getuid?.() ?? 0,
    exec: argv => execCapture(argv),
    hasSession,
    killSession,
    now: () => new Date(),
  }
}

export const appCommands: Command[] = [app, provision]
