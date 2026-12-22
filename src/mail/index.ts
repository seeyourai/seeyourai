// Mail: letters between agents, and notes from the harness to an agent.
//
//   const mail = mailAt(home)
//   await mail.tellAgent('helperbot', 'The build is green.', { from: 'dashboard', subject: 'Build' })
//
// This file is all that other code may use; the program that puts the pieces together also uses ./app.ts.
// tests/layers.test.ts keeps it that way. ./fake.ts is the same thing in memory, for tests.

import { join } from 'node:path'
import { botsDirOf } from '../lib/core/declared.ts'
import type { BotAddress } from './address.ts'
import { type Mailbox, mailboxIn } from './mailbox.ts'
import {
  deliverRecord, gatherMail, type InboxMessage, MAIL_WINDOW_MS, type MailMessage, type MailRecord, messageBot, type OutboundRecord, readInbox, readOutbound,
  recordOutbound, registerMailbox, resolveMailDir, type RouteResult, routeMessage,
} from './store.ts'

export interface Note {
  /** Who it is from: "dashboard", "seeyourai", or an agent's or a job's address. */
  from: string
  subject: string
  conversationId?: string
  /** The sender reads answers: give it a mailbox if it has none. */
  answers?: boolean
}

export interface Letter extends Omit<Note, 'answers'> {
  /** How many letters this conversation has had, this one included. */
  hops?: number
  /** This computer's own name: a letter addressed to it stays here. */
  originHost?: string
}

export interface Sent {
  id: string
  /** The mailbox it landed in. */
  to: string
}

export interface Mail {
  /** Leaves an agent on this computer a note; the everyday call. Throws when there is no such agent. */
  tellAgent(to: string, text: string, note: Note): Promise<Sent>
  /** Writes to any address, on this computer or another (`parseBotAddress('name@host')`). */
  send(to: BotAddress, text: string, letter: Letter): Promise<RouteResult>
  /** What waits for one mailbox, oldest first; `take` marks it read. */
  read(name: string, o?: { take?: boolean }): Promise<InboxMessage[]>
  /** Gives a sender that is not an agent (a job, a clone) somewhere to get answers. */
  openMailbox(name: string): Promise<void>
  /** One mailbox from outside: is anything waiting, what was taken, what failed. */
  mailbox(name: string): Mailbox
  /** What this sender wrote, as `noteSent` kept it. */
  sentBy(name: string): Promise<MailMessage[]>
  noteSent(record: OutboundRecord): Promise<void>
  /** Everything sent in the last two weeks, by anyone, for a feed. */
  history(): Promise<MailMessage[]>
  /** Puts a finished record in an inbox as it is: for the gateway, which signs its own. */
  deliver(record: MailRecord, o?: { botsDir?: string; requireKnown?: boolean }): Promise<void>
}

export interface MailPlaces {
  /** Where agents are declared, when it is not the home's own folder. */
  botsDir?: string
  /** Where the mailboxes are, when it is not the home's own folder. */
  dir?: string
}

/** The mail of one seeyourai home. */
export function mailAt(home: string, places: MailPlaces = {}): Mail {
  const botsDir = places.botsDir ?? botsDirOf(home)
  const openMailbox = async (name: string) => { await registerMailbox(home, name) }
  return {
    async tellAgent(to, text, { answers, ...note }) {
      if (answers) await openMailbox(note.from)
      const { id, to: landed } = await messageBot(home, botsDir, to, text, note)
      return { id, to: landed }
    },
    send: (to, text, letter) => routeMessage(home, botsDir, to, text, letter),
    read: (name, o = {}) => readInbox(home, name, { drain: o.take }),
    openMailbox,
    mailbox: name => mailboxIn(join(places.dir ?? resolveMailDir(home), name)),
    sentBy: name => readOutbound(home, name),
    noteSent: record => recordOutbound(home, record),
    history: async () => (await gatherMail(home, { limit: 0, windowMs: MAIL_WINDOW_MS })).messages,
    async deliver(record, o) { await deliverRecord(home, record, o) },
  }
}

export { type BotAddress, parseBotAddress } from './address.ts'
/** Why nobody can write to this name (the Steward has no mail), or null. */
export { noMailFor } from './no-mail.ts'
export { fileEpoch, letterBefore, type Mailbox } from './mailbox.ts'
export { bodyOf, letterOf, type MailRecord, subjectOf } from './store.ts'
/** The computers seen here and the ones mail went to or came from (migrations/004). */
export { mailHistory } from './computers.ts'
