// Names and limits of an agent package that the harness's job code shares with agent-package.ts. No node imports.

/** The name of the plugin the agent package's skills are loaded from; each skill is `<this>:<skill>`. */
export const SKILLS_PLUGIN_NAME = 'agent-skills'

/** Defaults and caps: the last 20 messages or 30 minutes, whichever is fewer messages, and 12 KB in all. */
export const RECENT_CHAT = { messages: 20, minutes: 30, maxBytes: 12 * 1024, lineChars: 2000 } as const
/** Where the file goes in a package, and what a clone on this computer calls it. */
export const RECENT_CHAT_PATH = 'context/recent-chat.md'

/** A package is good for at least this long from the moment it is built; a queued job waits this long for a worker unless it asked for more or less (job-store.ts). */
export const PACKAGE_TTL_MS = 3 * 60 * 60 * 1000
