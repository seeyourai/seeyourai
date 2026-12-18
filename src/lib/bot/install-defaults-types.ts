// The shapes of the install-wide defaults, for the dashboard too (no imports that reach node).

export type PermissionChoice = 'auto' | 'bypass'

/** The install-wide values; null = not set here (the built-in default: Claude Code's own, no Remote Control, start at login on for a new agent). */
export interface InstallDefaults {
  model: string | null
  effort: string | null
  permissionMode: PermissionChoice | null
  remoteControl: boolean | null
  startAtLogin: boolean | null
  /** On: no agent syncs the claude.ai skills and plugins down from the account. Not set = Claude Code's own (syncs). */
  stopAccountSync: boolean | null
  /** The nightly memory pass (lib/bot/built-in-dreaming.ts). Not set = on for agents with a memory folder, off for locked-down ones. */
  dreaming: boolean | null
  /** Off: Claude Code agents, clones and jobs leave the AI out of commits and pull requests (no Co-Authored-By line, no session link). Not set = on, Claude Code's own. */
  creditAi: boolean | null
}

/** What GET /api/install-defaults answers. */
export interface InstallDefaultsState {
  defaults: InstallDefaults
  /** The owner's own session may turn permission checks off here. */
  isOwner: boolean
  /** Claude Code's own settings on this computer already leave the AI out of commits and pull requests (off, or one of the two = partly). No path or contents. */
  creditFromClaude: 'off' | 'partly' | null
}

export type InheritField = 'model' | 'effort' | 'permissionMode' | 'remoteControl' | 'delivery'

export interface Inherited {
  field: InheritField
  /** The agent's own value, as a person reads it; null = it sets none and follows the computer. */
  own: string | null
  /** What the computer's default says, as a person reads it. */
  computer: string
  /** What the agent runs with. */
  effective: string
}
