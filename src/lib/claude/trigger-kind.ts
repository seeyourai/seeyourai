// What started a turn (lib/claude/turn-trace.ts). Types only, so the dashboard can name them without loading the transcript reader.

export type TriggerKind = 'chat' | 'telegram' | 'job' | 'agent-mail' | 'schedule' | 'terminal' | 'system' | 'other'
