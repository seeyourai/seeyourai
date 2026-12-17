// The owner's Interrupt for one agent or one clone: `seeyourai agent interrupt`, and the
// dashboard's Stop button. The decision is lib/bot/interrupt.ts; this finds the session, and
// logs what happened in the agent's harness log (which the Activity feed reads).

import { join } from 'node:path'
import { harnessOf } from '../lib/harness/harness.ts'
import { makeLogger } from '../lib/core/log.ts'
import { interruptAgent, type InterruptResult } from '../lib/bot/interrupt.ts'
import { capturePane, hasSession, sendEscape } from '../lib/system/tmux.ts'
import { providerStateDir } from '../lib/bot/provider.ts'
import { readOpenTurn } from '../lib/claude/turn.ts'
import { declaredBot } from './bot-lifecycle.ts'
import type { InstanceService } from './instances.ts'

export interface InterruptTmux {
  has: (s: string) => Promise<boolean>
  capture: (s: string) => Promise<string | null>
  escape: (s: string) => Promise<boolean>
}
const realTmux: InterruptTmux = { has: hasSession, capture: s => capturePane(s), escape: sendEscape }

/** What went in the log: `interrupt: …`, one line. */
async function note(home: string, agent: string, line: string): Promise<void> {
  const bot = await declaredBot(home, agent)
  if (!bot) return
  const file = bot.raw.LOG_FILE || join(bot.dir, '.watchdog', 'harness.log')
  await makeLogger(file)(`interrupt: ${line}`).catch(() => {})
}

/** Interrupt a declared agent. `status` 404 = no such agent. */
export async function interruptBot(home: string, name: string, tmux: InterruptTmux = realTmux): Promise<(InterruptResult & { status: number }) | { ok: false; state: 'unknown'; detail: string; status: 404 }> {
  const bot = await declaredBot(home, name)
  if (!bot) return { ok: false, state: 'unknown', detail: `unknown agent: ${name}`, status: 404 }
  const r = await interruptAgent({ session: bot.session, claudeCode: harnessOf(bot.raw).harness.kind === 'claude-code', turnOpen: () => (readOpenTurn(providerStateDir(home, name)) ? true : undefined), ...tmux })
  await note(home, name, r.ok ? `the owner interrupted ${name}'s turn (Escape sent)` : `the owner asked to interrupt ${name}: ${r.state}`)
  return { ...r, status: 200 }
}

/** Interrupt a local clone through the instance service; logged in its agent's log. */
export async function interruptClone(home: string, instances: Pick<InstanceService, 'interrupt'>, id: string) {
  const r = await instances.interrupt(id)
  if ('agent' in r) await note(home, r.agent, r.ok ? `the owner interrupted clone ${id}'s turn (Escape sent)` : `the owner asked to interrupt clone ${id}: ${r.state}`)
  return r
}
