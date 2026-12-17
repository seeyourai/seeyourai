// The shapes of the exposure report (lib/system/exposure.ts). No imports, so the dashboard's bundle can read them.

export interface EnvName { name: string; secret: boolean }
export interface RuleGroup { tool: string; rules: number; /** The tool with no limit (`Bash`, `Bash(*)`, `Bash(:*)`). */ broad: boolean }
export interface McpEntry { name: string; where: 'local' | 'remote' }

export type PermissionKind = 'skip-all-checks' | 'auto' | 'default' | 'other' | 'unset'

export interface AgentExposure {
  name: string
  maintainer: boolean
  /** Switched off (disabled) and not running: listed after the live agents and left out of the biggest exposures. */
  stopped: boolean
  folder: string
  harness: string
  model: string | null
  permission: { kind: PermissionKind; label: string; skipFlag: boolean }
  env: EnvName[]
  allow: RuleGroup[]
  deny: RuleGroup[]
  additionalDirs: string[]
  mcp: McpEntry[]
  plugins: string[]
  channels: string[]
  browser: { chrome: boolean; computerUse: boolean; /** Where the access comes from (names only). */ via: string[] }
  writes: { what: string; path: string }[]
  reach: { telegramAllowlist: number | null; people: number; /** Only with `names`. */ peopleNames?: string[] }
}

export interface BrowserProfile { dir: string; name: string; lastUsed: boolean }
export interface DiskSecret { path: string; kind: string; present: boolean }
export interface BrainBackup { agents: string[]; path: string; remote: string | null; lastPush: string | null; gitCrypt: boolean }
export interface Exposure { key: string; text: string; agents: string[] }

export interface ExposureReport {
  generatedAt: string
  /** Changes when the list of biggest exposures changes (the Maintainer's review runs on it). */
  signature: string
  biggest: Exposure[]
  agents: AgentExposure[]
  computer: {
    signIn: { required: boolean; passkeys: number; devices: number; people: number }
    browserProfiles: { source: string; profiles: BrowserProfile[]; boundTo: string | null }
    secretsOnDisk: DiskSecret[]
    backup: { brains: BrainBackup[]; notBackedUp: string[]; youLose: string }
  }
}

