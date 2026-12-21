// Agent settings: how one agent is set up, as its Settings page and `seeyourai agent …` read and change it. What answers its
// permission prompts, who pays (its plan or an API key), what it runs on (Claude Code, Antigravity, Grok, Codex, Pi, Ollama) and
// with which model. Each change is checked first and written into its declaration; it takes effect at its next restart.
//
//   const p = await readPermissionState({ botsDir, bot })                   its mode now, and what a switch would do
//   await setPermissions({ botsDir, bot }, 'auto')
//   await setBilling({ seeyouraiHome, botsDir, bot }, { to: 'api-key', key })   refuses a key that is not one
//   const s = await readHarnessState(envText, realProbe)                    what it runs on, and what this computer has
//
// Other doors: ./launch.ts what a setting says and adds to a launch (light, for the code that launches), ./defaults.ts the
// install-wide defaults, ./view.ts the words for the page. The install defaults' route is in ./app.ts.

export {
  cliBypassRefusal, describeMode, type PermissionSummary, PermissionsError, readPermissionState, readPermissionSummary, setPermissions, switchAllDefaultBypass, switchDefaultBypassAt,
} from './permissions.ts'
export { type BillingChange, BillingError, describeBilling, readBilling, setBilling } from './billing-change.ts'
export {
  DEFAULT_REPLIES, launchRefusal, type ProviderChoice, type ProviderPaths, ProviderSaveError, readProviderState, REPLIES, type Replies, saveProvider,
  suggestProviderCmd, THINKING_OFF, attachmentsRule, webServerSpec,
} from './provider.ts'
export {
  applyHarnessToEnv, claudeImports, currentOf, HarnessError, type HarnessChoice, type HarnessProbe, modelInCmd, type Picked, pickedOf, PICKS, preflight,
  type PreflightDeps, readHarnessState, realPreflightDeps, realProbe, type RunsOn, switchHarness, TOOL_OF,
} from './runs-on.ts'
