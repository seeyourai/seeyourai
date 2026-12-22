// What an agent's settings say, read from its launch command and declaration, and what each adds when it is launched. Light
// and below src/agents (its context reads it), the AI programs and the Steward, so none of them loads the rest of this module.
//
//   modelOf(botCmd), effortOf(botCmd)             what the command asks for, or null
//   permissionModeOf(botCmd).mode                 'auto' | 'bypass' | 'other' | 'unset'
//   billingLaunchCmd(botCmd, raw, home, bot)      the command with its billing file, when a key pays
//   syncBillingFiles(raw, home, bot)              writes (or removes) that file before a launch

export { channelsFromCmd, cmdArgs, effortOf, flagValue, modelOf, withFlagValue } from './command.ts'
export { DEFAULT_PERMISSION_ARGS, permissionModeOf, turnsBypassOn } from './permission-mode.ts'
export { autoModeWarning, chosenBypass, decideDefault, modelHasAutoMode, otherTool, PERMISSIONS_KEY } from './permission-default.ts'
export { type EffortSetting, readEffort, settingsFlag } from './effort.ts'
export { CONTEXT_WINDOW_KEY, contextWindowLaunchCmd, parseContextWindow } from './context-window.ts'
export { applyConnectorsEnv, CLAUDEAI_CONNECTORS_KEY, parseClaudeaiConnectors } from './claudeai-connectors.ts'
export { deniesTerminalQuestion, noTerminalQuestionLaunchCmd, TERMINAL_QUESTION_TOOL } from './no-terminal-question.ts'
export {
  API_KEY_KEY, billingDir, billingLaunchCmd, billingSettingsFile, billsKey, type BillTo, changesBilling, dropHandSettings, isBillingKey, keyProblem, syncBillingFiles,
} from './billing.ts'
export { memoryInboxDir, memoryInboxSettings, STOP_ACCOUNT_SYNC_KEY, stopsAccountSync } from './inbox-settings.ts'
