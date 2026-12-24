// `/learn <rule>` and `/learn undo <c-id>` typed in dashboard chat: recognised by the daemon only when the message STARTS
// with /learn (chat-routes.ts checks who typed it). It makes the proposal (brain/teach.ts) and returns the text of the card the
// thread shows: the before/after of the one section that changes. It never writes the agent's files; the owner's tap does.

import { resolveBotRef } from '../agents/index.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { ChangeError, inTurn, readChange } from '../brain/brain-changes.ts'
import { autoAcceptRule, learnAutoFor } from './learn-auto.ts'
import { commandLike, diffOf, proposeRule, proposeUndo, settleTaught } from '../brain/teach.ts'
import { knownBots } from '../commands/route-kit.ts'

export const LEARN_RE = /^\/learn(?:\s|$)/

export async function learnFromChat(home: string, bot: string, text: string, botsDir?: string, canSave = false): Promise<{ id: string; card: string; saved?: boolean } | null> {
  const ref = await resolveBotRef(bot, knownBots({ ...(botsDir ? { botsDir } : {}), seeyouraiHome: home }))
  if (!ref) return null
  const rest = text.replace(LEARN_RE, '').trim()
  const undo = /^undo\s+(c-[0-9a-f]{8})\s*$/.exec(rest)
  // `/learn show c-1234abcd` is not a rule: say what can be typed here instead of making a card of it.
  const cmd = undo ? null : commandLike(rest)
  if (cmd !== null) return { id: 'none', card: `Could not propose that: "${cmd}" is not a /learn command, and not a rule. Type /learn <rule> to teach a rule, or /learn undo <c-id> to undo an accepted one. (show and withdraw are on the command line: seeyourai learn show|withdraw <c-id>.)` }
  const now = Date.now()
  const o = { home, agent: ref.name, agentDir: ref.dir, now, trigger: undo ? 'undo' : 'owner:/learn', source: 'owner' }
  try {
    await settleTaught(home, ref.name, ref.dir)
    // The cap check and the save are one turn, as in the routes.
    const rec = await inTurn(home, ref.name, () => undo ? proposeUndo({ ...o, id: undo[1]! }) : proposeRule({ ...o, rule: rest }))
    // From the owner's own words, with BOT_LEARN_AUTO on: saved now, on the server. A refusal leaves it as a proposal to accept.
    if (!undo && canSave && await learnAutoFor(botsDir ?? botsDirOf(home), ref.name)) {
      const r = await inTurn(home, ref.name, async () => { const live = await readChange(home, ref.name, rec.id); return live ? autoAcceptRule(live, { home, agentDir: ref.dir, now }) : null })
      if (r?.ok) return { id: rec.id, saved: true, card: `Saved ${rec.id}: ${ref.name} will follow this rule from now on, and it is in ${r.rec.file ?? 'CLAUDE.md'} under ## Taught.\n\n${r.rec.content}\n\nChanged your mind? Flag it in Day by day on the Memory & learning tab.` }
    }
    const d = await diffOf(rec, ref.dir, now)
    return { id: rec.id, card: `Proposed ${rec.id}: ${rec.op === 'add' ? 'add' : 'remove'} this rule in ${d.file}. Nothing is written until you accept it on the agent's page.\n\nBefore:\n${d.before || '(no ## Taught section yet)'}\n\nAfter:\n${d.after}` }
  } catch (e) {
    if (e instanceof ChangeError) return { id: 'none', card: `Could not propose that: ${e.message}` }
    throw e
  }
}
