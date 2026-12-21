// `seeyourai bot status|info|config|provider|access` and `idle-fit`: how a bot is set up, and
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../bot-config.ts')

/** `agent config <agent> sdk…` (../sdk-config.ts). */
const SDK_CONFIG_USAGE = [
  '  seeyourai agent config <agent> sdk          [this agent\'s config] its Claude Agent SDK settings (whether a key is set, never the key)',
  '  seeyourai agent config <agent> sdk-key [--remove]',
  '                                       set its Anthropic API key from stdin or a hidden prompt (never on the command line), or remove it',
  '  seeyourai agent config <agent> sdk-workspace <id> | --clear',
  '                                       the anthropic-workspace-id it sends (only for an organization-scoped key)',
  '  seeyourai agent config <agent> sdk-retry [--discard]',
  '                                       resend the turns a stop cut off (their tools may already have acted), or drop them',
]

const status: Command = {
  name: 'status',
  botVerb: true,
  help: ['  seeyourai agent status [agent] [--json]  [this agent\'s config] per-agent, per-channel connection state (declared vs actually connected)'],
  run: (args, daemon) => code().then(m => m.status(args, daemon)),
}

const brainCheck: Command = {
  name: 'brain-check',
  botVerb: true,
  help: ['  seeyourai agent brain-check [agent]  [this agent\'s folder] check brain sync, start load, memory indexes, skills and references'],
  run: (args, daemon) => code().then(m => m.brainCheck(args, daemon)),
}

const info: Command = {
  name: 'info',
  botVerb: true,
  help: ['  seeyourai agent info [agent]         [whole computer] show system + network info, and one/all agent configs'],
  run: (args, daemon) => code().then(m => m.info(args, daemon)),
}

const config: Command = {
  name: 'config',
  botVerb: true,
  help: ['  seeyourai agent config <agent> [list|get KEY|set KEY=VAL|unset KEY]  [this agent\'s config] rewrites <agent>.env outside its folder; most keys apply on next restart', ...SDK_CONFIG_USAGE],
  run: (args, daemon) => code().then(m => m.config(args, daemon)),
}

const rename: Command = {
  name: 'rename',
  botVerb: true,
  help: [
    '  seeyourai agent rename <agent> "<New name>"',
    '                                       [this agent\'s config] rewrites BOT_DISPLAY_NAME in <agent>.env outside its folder; its ID, folder and mail',
    '                                       address stay the same, nothing restarts; "" shows the ID again',
  ],
  run: (args, daemon) => code().then(m => m.rename(args, daemon)),
}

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
  run: (args, daemon) => code().then(m => m.renameId(args, daemon)),
}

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
  run: (args, daemon) => code().then(m => m.lead(args, daemon)),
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
  run: (args, daemon) => code().then(m => m.provider(args, daemon)),
}

const access: Command = {
  name: 'access',
  botVerb: true,
  help: ['  seeyourai agent access <agent> [list|pair <code>|deny <code>|add <id>|remove <id>|policy <mode>]  [this agent\'s config] Telegram pairing state'],
  run: (args, daemon) => code().then(m => m.access(args, daemon)),
}

const permissions: Command = {
  name: 'permissions',
  botVerb: true,
  help: [
    '  seeyourai agent permissions <agent> [auto|bypass]',
    '                                       [this agent\'s config] rewrites PERMISSIONS in <agent>.env outside its folder; how it answers permission prompts:',
    '                                       auto (risky actions checked) or bypass (nothing checked; you type the agent\'s name, an agent cannot);',
    '                                       applies on its next restart',
  ],
  run: (args, daemon) => code().then(m => m.permissions(args, daemon)),
}

const billing: Command = {
  name: 'billing',
  botVerb: true,
  help: [
    '  seeyourai agent billing <agent> [plan | api-key [--workspace ID]] [--key-stdin] [--remove-key] [--drop-hand-settings]',
    '                                       [this agent\'s config] what a Claude Code agent bills: its plan (default) or an Anthropic API key;',
    '                                       --key-stdin reads the key from stdin (never an argument); --workspace \'\' clears it;',
    '                                       --drop-hand-settings takes a hand-written --settings out of BOT_CMD; applies on its next restart',
  ],
  run: (args, daemon) => code().then(m => m.billing(args, daemon)),
}

const idleFit: Command = {
  name: 'idle-fit',
  run: (args, daemon) => code().then(m => m.idleFit(args, daemon)),
}

export const botConfigCommands: Command[] = [status, brainCheck, info, config, rename, renameId, lead, provider, permissions, billing, access, idleFit]
