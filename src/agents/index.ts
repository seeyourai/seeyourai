// Agents: what an agent IS on this computer. One is declared by `~/.seeyourai/bots/<id>.env`; from that this door works out
// its folders and launch (its context), lists them all (the roster), and changes the declaration: a setting, its display
// name or username, the lead, on/off, its shortcut and login service, its folder's move, and removal.
//
//   const ctx = await resolveBotContext({ selfHarnessDir, botEnvPath })   its folders, launch command and environment
//   const ref = await resolveBotRef(name, { seeyouraiHome, includeDeclared: true })   one agent by name, from the roster
//   const bot = await declaredBot(home, name)               its declaration, or null
//   await configSet(botsDir, name, 'BOT_EMOJI', '🦊')        change one setting (the Steward's protected ones refuse)
//   await withBotLock(home, name, 'restart', () => ...)     one thing at a time per agent, across processes
//
// Other doors: ./view.ts its names and groups (no files, for the page), ./names.ts usernames (light: what the access and mail
// layers resolve). The routes and the fleet's page and commands are in ./app.ts.

export { botPath, type BotContext, NOTIFY_CMD_INTERNAL_TELEGRAM, resolveBotContext, strayBotFiles, telegramStateDirOf, watchdogEnv } from './config.ts'
export { type BotRef, botRefs, botRoster, type DeclaredBrief, declaredBots, declaredNames, resolveBotRef, type RosterOpts, sessionOf } from './roster.ts'
export { declaredBot, type DeclaredBot, managedElsewhere } from './declared.ts'
export {
  addBot, AGENT_TUNING_KEYS, assertNewBot, type BotEnvScaffoldOpts, configGet, configList, configSet, configUnset, isSecretKey, listBots, protectedWrite,
  removeBot, renderBotEnvScaffold, RoleProtectedError,
} from './declaration.ts'
export { ENV_APP, ENV_APPROVER_BOT, ENV_EXTERNAL_ID, ENV_MARKER, ENV_PROFILE, isProvisionedEnv, parseExternalId } from './provisioned.ts'
export { assertNotDisabled, DISABLED_KEY, disabledSays, isDisabled } from './disabled.ts'
export { cliOwnerRefusal, LEAD_KEY, leadBot, LeadError, leadHasFullScope, leadNamed, setLeadBot, setLeadFullScope } from './lead.ts'
export { BOT_ID_KEY, BOT_ID_RE, newBotId } from './id.ts'
export { readRetired, retireBotId, retiredIdError } from './retired.ts'
export { RenameError, renameBot } from './rename.ts'
export { renameUsername, UsernameError } from './username-change.ts'
export { botBusy, BotBusyError, withBotLock } from './lock.ts'
export { CliError, thisBot, type ThisBotDeps } from './this-agent.ts'
export { AGENT_FOLDER_RE, moveAgentFolders, moveAtLaunch, type MoveResult, pendingAgentMoves, recordMoveInGit } from './folder-move.ts'
export { addShortcut, isShortcut, makeShortcut, notedShortcut, removeShortcut, shortcutTarget } from './shortcut.ts'
export { addService, defaultServiceDir, retireService, serviceTarget } from './os-service.ts'
export { type BotLink, type BotLinks, gatherLinks, LINKS_FILE } from './links.ts'
