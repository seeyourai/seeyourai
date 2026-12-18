import { migrateFirstConversation } from '../lib/bot/first-conversation.ts'
import type { Migration } from '../lib/core/migrations.ts'

/**
 * Older agents carry a "First conversation" section that says to skip the interview if memory/about-you.md exists.
 * The owner's profile now lives at the brain root, so those agents would interview their owner again. When the
 * profile exists and has content, the section goes from each agent's instructions (CLAUDE.md, or a hand-written
 * AGENTS.md), but only when it is word for word what an earlier version wrote. An edited one is left alone and named.
 * Everything else in the file stays byte for byte; the write is atomic; a second run finds nothing to change.
 */
export const firstConversation: Migration = {
  id: '007-first-conversation',
  description: 'Take the old "First conversation" interview section out of agents\' instructions once your profile exists (an edited section is left alone)',
  dryRun: async ctx => {
    const r = await migrateFirstConversation(ctx.home, { dry: true })
    return r.length ? r.map(x => x.line) : ['no agent has the old First conversation section to remove']
  },
  run: async ctx => {
    const r = await migrateFirstConversation(ctx.home)
    return r.length ? r.map(x => (x.status === 'removed' ? x.line : `WARNING ${x.line}`)) : ['no agent has the old First conversation section to remove']
  },
}
