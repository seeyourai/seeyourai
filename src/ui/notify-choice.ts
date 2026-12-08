// The one choice per bot on Notifications. The stored value stays the three-way mode of
// commands/notify-settings.ts ("on" = every message is the default and is not written to the file;
// "urgent" and "off" are), so a file from before this choice reads the same as now: a bot not listed,
// or listed with anything odd, is on "All messages".

type NotifyMode = 'on' | 'urgent' | 'off' // the same three as api.ts and commands/notify-settings.ts; this file stays free of both so tests can load it

export const NOTIFY_CHOICES: readonly { mode: NotifyMode; label: string }[] = [
  { mode: 'on', label: 'All messages' },
  { mode: 'urgent', label: 'Urgent only' },
  { mode: 'off', label: 'Off' },
]

/** The label shown for a stored mode; anything unknown reads as the default, All messages. */
export const notifyChoiceLabel = (mode: unknown): string => NOTIFY_CHOICES.find(c => c.mode === mode)?.label ?? NOTIFY_CHOICES[0]!.label
