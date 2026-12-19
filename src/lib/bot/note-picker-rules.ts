// The note picker's one on/off setting, NOTE_PICKER in an agent's .env (lib/bot/note-picker.ts reads it). Light on
// purpose: the config writer and the dashboard card both import it.

export const NOTE_PICKER_KEY = 'NOTE_PICKER'
export const NOTE_PICKER_MODES = ['off', 'log', 'show'] as const

/** Why a NOTE_PICKER value is not written, or null. Nothing is written for a refused value. */
export function notePickerError(value: string): string | null {
  return (NOTE_PICKER_MODES as readonly string[]).includes(value.trim()) ? null : `${NOTE_PICKER_KEY} must be off, log or show`
}
