// A job's mail with its agent (lib/jobs/job-tools.ts): a question or proposal goes to the agent
// from the job's own plus-address `<agent>+<job id>`, which is a mailbox of its own, so the agent's
// ordinary reply lands there and the job service reads it as the answer. Nothing else reads that box.

import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { jobAddress } from '../lib/jobs/job-tools.ts'
import { bodyOf, messageBot, readInbox, registerMailbox } from './mail.ts'

export interface JobMail {
  /** Mail `agent` from the job's plus-address. Throws when it cannot be delivered. */
  send(o: { agent: string; jobId: string; subject: string; body: string }): Promise<void>
  /** What came to the job's plus-address since the last call (taken out of its inbox). */
  replies(agent: string, jobId: string): Promise<{ from: string; body: string }[]>
}

export function createJobMail(o: { home: string; botsDir?: string }): JobMail {
  return {
    send: async ({ agent, jobId, subject, body }) => {
      const from = jobAddress(agent, jobId)
      await registerMailbox(o.home, from)
      await messageBot(o.home, o.botsDir ?? botsDirOf(o.home), agent, body, { from, subject, conversationId: jobId })
    },
    replies: async (agent, jobId) => (await readInbox(o.home, jobAddress(agent, jobId), { drain: true })).map(m => ({ from: m.from, body: bodyOf(m) })),
  }
}
