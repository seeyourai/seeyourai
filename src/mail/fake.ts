// The same mail, in memory: for a test of code that takes a `Mail`. tests/mail-door.test.ts runs one set of tests against this
// and the real one, so a test that passes with the fake means something.

import type { InboxMessage, MailMessage, MailRecord } from './store.ts'
import type { Mail } from './index.ts'

export interface FakeMail extends Mail {
  /** Every letter written, oldest first. */
  written: { from: string; to: string; subject?: string; text: string }[]
}

/** `agents` are the agents that exist; writing to anyone else fails, as it does for real. */
export function fakeMail(agents: string[]): FakeMail {
  const boxes = new Map<string, { waiting: InboxMessage[]; taken: { at: number; letter: InboxMessage }[] }>()
  const box = (name: string) => boxes.get(name) ?? { waiting: [], taken: [] }
  const kept: MailMessage[] = []
  const written: FakeMail['written'] = []
  let n = 0

  const put = (record: MailRecord) => {
    const b = box(record.to)
    boxes.set(record.to, b)
    b.waiting.push({ ...record, file: `${record.id}.json` })
  }
  const write: Mail['tellAgent'] = async (to, text, { from, subject, conversationId }) => {
    if (!agents.includes(to) && !boxes.has(to)) throw new Error(`unknown agent '${to}'`)
    const id = `m-${++n}`
    put({ id, from, to, subject, body: text, ts: new Date().toISOString(), conversation_id: conversationId ?? `c-${n}` } as MailRecord)
    written.push({ from, to, subject, text })
    return { id, to }
  }
  const openMailbox: Mail['openMailbox'] = async name => { boxes.set(name, box(name)) }

  return {
    written,
    openMailbox,
    async tellAgent(to, text, note) {
      if (note.answers) await openMailbox(note.from)
      return write(to, text, note)
    },
    async send(to, text, letter) {
      const remote = !!to.host && to.host !== letter.originHost
      const sent = remote ? { id: `m-${++n}`, to: to.bot } : await write(to.bot, text, letter)
      if (remote) written.push({ from: letter.from, to: `${to.bot}@${to.host}`, subject: letter.subject, text })
      return { ...sent, conversationId: letter.conversationId ?? `c-${n}`, remote, ...(remote ? { host: to.host! } : {}) }
    },
    async read(name, o = {}) {
      const b = box(name)
      const all = [...b.waiting]
      if (o.take) {
        b.taken.push(...all.map(letter => ({ at: Date.now(), letter })))
        b.waiting = []
      }
      return all
    },
    mailbox(name) {
      const b = () => box(name)
      return {
        waiting: () => b().waiting.length,
        letters: () => [...b().taken.map(t => t.letter), ...b().waiting].map(m => ({ ts: String(m.ts), name: m.file, from: String(m.from), subject: String(m.subject ?? ''), body: String(m.body ?? '') })),
        takenSince: ms => b().taken.some(t => t.at > ms),
        putBackSince(ms) {
          const back = b().taken.filter(t => t.at >= ms)
          b().taken = b().taken.filter(t => t.at < ms)
          b().waiting.unshift(...back.map(t => t.letter))
          return back.length
        },
        failedAt: () => [],
      }
    },
    sentBy: async name => kept.filter(m => m.from === name),
    async noteSent(record) { kept.push({ ...record, body: record.text } as unknown as MailMessage) },
    history: async () => [...boxes.values()].flatMap(b => [...b.taken.map(t => t.letter), ...b.waiting]) as unknown as MailMessage[],
    async deliver(record) { put(record) },
  }
}
