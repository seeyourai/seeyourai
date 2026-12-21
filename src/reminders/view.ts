// Reminders: the setting an agent's owner turns, and the words they read. No files: the config writer and the dashboard page use it.

export const NOTE_PICKER_KEY = 'NOTE_PICKER'
export const NOTE_PICKER_MODES = ['off', 'log', 'show'] as const

/** Why a NOTE_PICKER value is not written, or null. Nothing is written for a refused value. */
export function notePickerError(value: string): string | null {
  return (NOTE_PICKER_MODES as readonly string[]).includes(value.trim()) ? null : `${NOTE_PICKER_KEY} must be off, log or show`
}

/** What a person reads when an agent cannot have reminders from its notes. */
export const NO_LOGIN = 'it does not run on Claude Code with a Claude sign-in, and the reminders have no API key or Ollama server of their own. The docs (BRAIN.md, "The note picker") say how to set one up.'
