// The words and shapes the page shows of an agent's settings: its permissions now and at its next restart, the install
// defaults it inherits, its context window. Pure (no files), for the dashboard's bundle.
//
//   permissionWords(summary)            "Auto mode", "Skips permission checks", ...
//   permissionPendingText(summary)      what changes at its next restart, or null
//   bigWindowHint(window, idleMinutes)  a hint when a big window meets a long idle time

export { permissionNow, type PermissionModeName, permissionPendingText, type PermissionSummary, permissionTitle, permissionWords } from './permission-label.ts'
export type { InheritField, Inherited, InstallDefaults, InstallDefaultsState } from './install-defaults-types.ts'
export { isPermissionWord, MODE_FLAG } from './permission-mode.ts'
export { BIG_WINDOW_IDLE_MINUTES, bigWindowHint, CONTEXT_WINDOW_KEY, contextWindowOf, windowLabel } from './context-window.ts'
