// A job's mail with its agent (lib/jobs/job-tools.ts): a question or proposal goes to the agent
// from the job's own plus-address `<agent>+<job id>`, which is a mailbox of its own, so the agent's
// ordinary reply lands there and the job service reads it as the answer. Nothing else reads that box.

import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { jobAddress, TOOL_LIMITS } from '../lib/jobs/job-tools.ts'
import { parseBotAddress } from '../lib/channels/mail-address.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { bodyOf, messageBot, readInbox, readOutbound, recordOutbound, registerMailbox, routeMessage } from './mail.ts'

export interface JobMail {
  /** Mail `agent` from the job's plus-address. Throws when it cannot be delivered. */
  send(o: { agent: string; jobId: string; subject: string; body: string }): Promise<void>
  /** What came to the job's plus-address since the last call (taken out of its inbox). */
  replies(agent: string, jobId: string): Promise<{ from: string; body: string }[]>
  /**
   * Mail from a clone to any agent (the router's own path, local or `name@host`). `from` is the clone's address, made by the
   * primary. The caps are counted from the clone's own outbox, so they hold across restarts: `TOOL_LIMITS.mail` mails in all,
   * a body sent before is refused, and the hop count grows with each send on the clone's one conversation, so the receiver's
   * hop ceiling and rate limits apply to it like to any agent.
   */
  sendAs?(o: { from: string; conversationId: string; to: string; subject: string; body: string }): Promise<{ ok: true; id: string; to: string } | { ok: false; error: string; status: number }>
}

const flat = (s: string) => s.trim().replace(/\s+/g, ' ')

export function createJobMail(o: { home: string; botsDir?: string; now?: () => number }): JobMail {
  return {
    send: async ({ agent, jobId, subject, body }) => {
      const from = jobAddress(agent, jobId)
      await registerMailbox(o.home, from)
      await messageBot(o.home, o.botsDir ?? botsDirOf(o.home), agent, body, { from, subject, conversationId: jobId })
    },
    sendAs: async ({ from, conversationId, to, subject, body }) => {
      let addr: ReturnType<typeof parseBotAddress>
      try { addr = parseBotAddress(to) } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e), status: 400 } }
      // A job address or a clone's is not an agent: a clone does not drive other jobs or clones.
      if (addr.bot.includes('+')) return { ok: false, error: 'a clone mails agents, not a job or another clone', status: 403 }
      const sent = await readOutbound(o.home, from)
      if (sent.length >= TOOL_LIMITS.mail) return { ok: false, error: `this clone has sent its ${TOOL_LIMITS.mail} mails`, status: 429 }
      // Byte-identical to a mail it already sent (whitespace aside): refused, as the agent's own mail channel refuses a re-send.
      if (sent.some(m => flat(bodyOf(m)) === flat(body))) return { ok: false, error: 'this clone already sent a mail with exactly this body: say something new, or quote and attribute', status: 409 }
      const recent = sent.filter(m => { const t = Date.parse(m.ts ?? ''); return Number.isFinite(t) && (o.now ?? Date.now)() - t < 60_000 }).length
      if (recent >= TOOL_LIMITS.mailPerMinute) return { ok: false, error: `this clone may send ${TOOL_LIMITS.mailPerMinute} mails a minute: wait a little`, status: 429 }
      await registerMailbox(o.home, from)
      const originHost = addr.host ? await shortHostName() : undefined
      let res: Awaited<ReturnType<typeof routeMessage>>
      try { res = await routeMessage(o.home, o.botsDir ?? botsDirOf(o.home), addr, body, { from, conversationId, subject, hops: sent.length + 1, originHost }) }
      catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e), status: 502 } }
      const dest = addr.host ? `${addr.bot}@${addr.host}` : (res.to ?? addr.bot)
      await recordOutbound(o.home, { from, to: dest, text: body, subject, id: res.id, ts: new Date((o.now ?? Date.now)()).toISOString(), conversation_id: res.conversationId, remote: res.remote }).catch(() => {})
      return { ok: true, id: res.id, to: dest }
    },
    replies: async (agent, jobId) => (await readInbox(o.home, jobAddress(agent, jobId), { drain: true })).map(m => ({ from: m.from, body: bodyOf(m) })),
  }
}
