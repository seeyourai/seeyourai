// Starting and stopping agents, for a person's command: the CLI, the dashboard's buttons, the Steward.
//
//   const agents = agentControl(deps)
//   await agents.start('helperbot')      { did: ['...'] }: what was done, one plain sentence each
//   await agents.sleep('helperbot')      its session ends to save memory; a message wakes it
//   await agents.disable('helperbot')    stopped, and nothing starts it until enable
//   await waitUntilReady(bot)            until it can take a message, or why it cannot
//
// Each refuses with an Error in plain words, and each holds the agent's lock, so two of them never cross.

import { botService, botServices, type BotService, bringUp, disableBot, enableBot, type LifecycleDeps, type LifecycleResult, type RemoveResult, retireServices, setBotService, sleepBot, startBot, type StartDeps, startFleet, type StartResult, stayedStopped, stopAndRemove, stopAndRetire, stopBot, wakeBot } from './lifecycle.ts'

export interface AgentControl {
  start(name: string): Promise<StartResult>
  /** Every agent that is not disabled. Returns the exit code to use. */
  startAll(report: (line: string) => void): Promise<0 | 1>
  stop(name: string): Promise<LifecycleResult>
  /** Is it still stopped a moment later? Something nobody found may start it again. */
  stayedStopped(name: string, ms?: number): Promise<boolean>
  sleep(name: string, o?: { afterTurn?: boolean }): Promise<string[]>
  wake(name: string): Promise<string[]>
  disable(name: string): Promise<LifecycleResult>
  enable(name: string, o?: { start?: boolean }): Promise<LifecycleResult>
  /** A new agent: its service at login when wanted, and started. */
  bringUp(name: string, service: boolean | undefined, o?: { notNow?: string }): ReturnType<typeof bringUp>
  /** Start it when the computer starts, or not. */
  setAtLogin(name: string, enabled: boolean): Promise<{ enabled: boolean; did: string[] }>
  service(name: string): Promise<BotService | null>
  services(name: string): Promise<BotService[]>
  retireServices(name: string): Promise<string[]>
  /** Stopped, and its service gone; its declaration stays. */
  retire(name: string): Promise<LifecycleResult>
  /** Stopped, and its declaration, service and shortcut gone; its folder stays. */
  remove(name: string, bindir: string | null): Promise<RemoveResult>
}

export function agentControl(deps: LifecycleDeps & { watchdogCommand?: string[] }): AgentControl {
  const startable = deps as StartDeps
  return {
    start: name => startBot(name, startable),
    startAll: report => startFleet(startable, report),
    stop: name => stopBot(name, deps),
    stayedStopped: (name, ms) => stayedStopped(name, deps, ms),
    sleep: (name, o) => sleepBot(name, deps, o),
    wake: name => wakeBot(name, deps),
    disable: name => disableBot(name, deps),
    enable: (name, o) => enableBot(name, startable, o),
    bringUp: (name, service, o) => bringUp(name, service, deps, o),
    setAtLogin: (name, enabled) => setBotService(name, enabled, deps),
    service: name => botService(name, deps),
    services: name => botServices(name, deps),
    retireServices: name => retireServices(name, deps),
    retire: name => stopAndRetire(name, deps),
    remove: (name, bindir) => stopAndRemove(name, { ...deps, bindir }),
  }
}

export { type LifecycleDeps, type LifecycleResult, removeDeclaration, startDetached, STAYS_MS } from './lifecycle.ts'
// Is it there, and can it take a message.
export { type BotNow, botNow, missingProgram, missingProgramSays, type ReadyDeps, waitUntilReady } from './ready.ts'
export { botTrouble } from './trouble.ts'
export { answerGrantedTrust, answerScreen, botScreen, ScreenError, type ScreenDeps } from './open-question.ts'
export { interruptBot, interruptClone } from './interrupt.ts'
// Starting it again.
export { formatFleetResults, freshly, restartFleet, restartService } from './restart.ts'
export { askRunningAgents, updateAgentHooks } from './restart-pending.ts'
export { RestartQueue, sharedRestartQueue, useSharedRestartQueue } from './restart-queue.ts'
export { isStale, staleBots } from './stale.ts'
