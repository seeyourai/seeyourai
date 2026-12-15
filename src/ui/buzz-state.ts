// What a row of the Buzz setting says about one agent (components/BuzzPanel.tsx, BotBuzzRow.tsx).
// Pure and import-free, so the tests compile it.

export interface BuzzRowInput {
  wanted: boolean
  on: boolean
  refusal: string | null
  listening: boolean
  restartNeeded: boolean
  restart?: { phase: 'waiting' | 'restarting' | 'connecting' | 'failed'; error?: string } | null
}

export type BuzzTone = 'ok' | 'warn' | 'outline' | 'destructive'

/** The badge for an agent, or null when there is nothing to say (Buzz is off for it and should be). */
export function buzzRowState(a: BuzzRowInput): { tone: BuzzTone; text: string; busy?: true; detail?: string } | null {
  // Where its restart stands comes first: turning a switch restarts a running agent by itself.
  switch (a.restart?.phase) {
    case 'waiting': return { tone: 'warn', text: 'Restarting soon…', busy: true, detail: 'Waiting for it to finish what it is doing, then it restarts.' }
    case 'restarting': return { tone: 'warn', text: 'Restarting…', busy: true }
    case 'connecting': return { tone: 'warn', text: a.on ? 'Connecting…' : 'Restarted', busy: a.on ? true : undefined }
    case 'failed': return { tone: 'destructive', text: 'Restart failed', detail: a.restart.error }
  }
  if (a.refusal && !a.on) return { tone: 'outline', text: 'Not possible' }
  if (a.wanted && !a.on) return { tone: 'warn', text: 'Not applied' }
  if (!a.on) return a.restartNeeded ? { tone: 'warn', text: 'Restart needed' } : null
  if (a.restartNeeded) return { tone: 'warn', text: 'Restart needed' }
  if (a.listening) return { tone: 'ok', text: 'Connected' }
  return { tone: 'outline', text: 'On, loads at its next start' }
}

/** Is any agent's restart under way? The panel looks more often then. */
export function restartsUnderWay(agents: readonly { restart?: { phase: string } | null }[]): boolean {
  return agents.some(a => a.restart && a.restart.phase !== 'failed')
}

/** The one step left in Buzz itself, and whether it is done (the plugin's bridge is beating). */
export function buzzPluginStep(st: { plugin: { dir: string; shown: string } | null; listener: boolean; agents: readonly { on: boolean }[] }): { show: boolean; connected: boolean; dir: string | null; shown: string | null } {
  return { show: st.plugin !== null && st.agents.some(a => a.on), connected: st.listener, dir: st.plugin?.dir ?? null, shown: st.plugin?.shown ?? null }
}
