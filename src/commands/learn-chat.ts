// `/learn <rule>` and `/learn undo <c-id>` typed in dashboard chat: recognised by the daemon only when the message STARTS
// with /learn (chat-routes.ts checks who typed it). It makes the proposal (lib/jobs/teach.ts) and returns the text of the card the
// thread shows: the before/after of the one section that changes. It never writes the agent's files; the owner's tap does.

import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { ChangeError } from '../lib/jobs/brain-changes.ts'
import { diffOf, proposeRule, proposeUndo } from '../lib/jobs/teach.ts'
import { knownBots } from './route-kit.ts'

export const LEARN_RE = /^\/learn(?:\s|$)/

export async function learnFromChat(home: string, bot: string, text: string, botsDir?: string, lock: <T>(fn: () => Promise<T>) => Promise<T> = fn => fn()): Promise<{ id: string; card: string } | null> {
  const ref = await resolveBotRef(bot, knownBots({ ...(botsDir ? { botsDir } : {}), seeyouraiHome: home }))
  if (!ref) return null
  const rest = text.replace(LEARN_RE, '').trim()
  const undo = /^undo\s+(c-[0-9a-f]{8})\s*$/.exec(rest)
  const now = Date.now()
  const o = { home, agent: ref.name, agentDir: ref.dir, now, trigger: undo ? 'undo' : 'owner:/learn', source: 'owner' }
  try {
    // The cap check and the save share the job lock, as in the routes.
    const rec = await lock(() => undo ? proposeUndo({ ...o, id: undo[1]! }) : proposeRule({ ...o, rule: rest }))
    const d = await diffOf(rec, ref.dir, now)
    return { id: rec.id, card: `Proposed ${rec.id}: ${rec.op === 'add' ? 'add' : 'remove'} this rule in ${d.file}. Nothing is written until you accept it on the agent's page.\n\nBefore:\n${d.before || '(no ## Taught section yet)'}\n\nAfter:\n${d.after}` }
  } catch (e) {
    if (e instanceof ChangeError) return { id: 'none', card: `Could not propose that: ${e.message}` }
    throw e
  }
}
