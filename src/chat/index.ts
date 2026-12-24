// Chat: an agent's conversations with its owner on the web, kept as threads of messages in files.
//
//   const chat = chatOf(home, 'helperbot')
//   const sent = await chat.hear('main', 'Is the build green?')              the person said
//   replyAfter(await chat.answers('main', { after: sent.id, waitMs }), sent.id)   the agent's answer, or null
//   await chat.say('main', 'Yes.')                                          the agent said
//   await chat.read('main')                                                 the messages, reactions and edits folded in
//
// This file is all that other code may use, ./view.ts for what is pure (markers, reactions, choice cards: the dashboard uses it), and
// ./app.ts for the program that puts the pieces together. ./fake.ts is the same in memory. The web channel (channels/web) is
// another process that reads and writes the same files.

import type { Sender } from '../access/view.ts'
import { attachmentsDir } from './attachments.ts'
import { type LastChat, lastChat } from './last-chat.ts'
import type { MessageSource } from './message-source.ts'
import {
  answerCard, appendMessage, appendSide, appendSystem, appendThreadLine, chatDir, type ChatMessage, createThread, findThreadMessage, listThreads, readThread,
  readThreadPage, readThreadSince, threadHasMessage, type ThreadInfo, threadPath, threadsDir,
} from './store.ts'
import type { EveryAgentResult } from './search.ts'
import { searchEveryAgent } from './search-agents.ts'
import type { SearchLook } from './search-threads.ts'
import type { Surface } from './surface.ts'
import { replyAfter, waitForReply, type WaitForReplyOptions } from './wait.ts'

/** What is known of a message from the person, next to its words. */
export interface Heard {
  sender?: Sender
  surface?: Surface
  source?: MessageSource
  /** The other computer it came through. */
  fromHost?: string
  /** The id of the message it answers. */
  replyTo?: unknown
}

/** The part a fake can stand in for: talking and reading. */
export interface Talk {
  /** The person's message; the agent gets it. Returns it as stored, with its id. */
  hear(thread: string, text: string, from?: Heard): Promise<ChatMessage>
  /** The agent's message (or the program's, in its name). */
  say(thread: string, text: string): Promise<ChatMessage>
  /** The same, once: nothing is written when the thread has a message with that id. */
  sayOnce(thread: string, id: string, text: string, at: string): Promise<void>
  /** The newest messages, oldest first. `limit` 0 = all (default 500). */
  read(thread: string, limit?: number): Promise<ChatMessage[]>
  /** What came from message `id` on, with `before` messages ahead of it. Null when it is not there. */
  since(thread: string, id: string, before?: number): Promise<ChatMessage[] | null>
  find(thread: string, id: string): Promise<ChatMessage | null>
  /** The thread's messages once `after` is answered, or when the wait is over. */
  answers(thread: string, o: WaitForReplyOptions): Promise<ChatMessage[]>
  /** Newest first. */
  threads(): Promise<ThreadInfo[]>
  /** A new, empty thread. */
  start(id?: string): Promise<ThreadInfo>
}

export interface Chat extends Talk {
  /** A line with more in it than words: a choice card, an urgent one. */
  add<T extends object>(thread: string, line: T): Promise<T>
  /** The person's tap on a decision card, once: throws (with a `status`) when the card is not there or already answered. */
  answer(thread: string, a: { card: unknown; choice: unknown; sender?: Sender }): Promise<ChatMessage>
  /** A side message between a clone and its original. */
  aside(thread: string, side: NonNullable<ChatMessage['side']>, text: string, ask?: boolean): Promise<ChatMessage>
  /** The harness's own line about a clone's start or end: in the thread, but no notification and never unread. */
  system(thread: string, text: string): Promise<ChatMessage>
  /** The thread a page at a time, newest page first, for one too long to read whole. */
  page(thread: string, o: { before?: string; cursor?: string; limit?: number }): Promise<{ messages: ChatMessage[]; hasMore: boolean; cursor?: string }>
  /** The messages that hold `q` (or that `look` picks), newest first, in the threads `allow` lets through. Throws SearchCursorError for a cursor it did not give. */
  search(o: { q: string; limit?: number; cursor?: string; allow?: (thread: string) => boolean; look?: SearchLook }): Promise<EveryAgentResult>
  /** The newest message, read from the end of the file only: cheap enough for every agent on a page. */
  last(thread: string): LastChat | null
  /** Where things are: its own folder (small files of other pieces sit there too), the threads, one thread, the attachments. */
  paths: { readonly dir: string; readonly threads: string; readonly attachments: string; thread(id: string): string }
}

export function chatOf(home: string, agent: string): Chat {
  return {
    hear: (thread, text, f = {}) => appendMessage(home, agent, thread, 'in', text, f.fromHost, f.surface, f.replyTo, f.sender, f.source),
    say: (thread, text) => appendMessage(home, agent, thread, 'out', text),
    async sayOnce(thread, id, text, at) {
      if (!(await threadHasMessage(home, agent, thread, id))) await appendThreadLine<ChatMessage>(home, agent, thread, { id, ts: at, direction: 'out', text })
    },
    read: (thread, limit) => readThread(home, agent, thread, limit),
    since: (thread, id, before) => readThreadSince(home, agent, thread, id, before),
    find: (thread, id) => findThreadMessage(home, agent, thread, id),
    answers: (thread, o) => waitForReply(home, agent, thread, o),
    threads: () => listThreads(home, agent),
    start: id => createThread(home, agent, id),
    add: (thread, line) => appendThreadLine(home, agent, thread, line),
    answer: (thread, a) => answerCard(home, agent, thread, a),
    aside: (thread, side, text, ask) => appendSide(home, agent, thread, side, text, ask),
    system: (thread, text) => appendSystem(home, agent, thread, text),
    page: (thread, o) => readThreadPage(home, agent, thread, o),
    search: ({ allow, ...o }) => searchEveryAgent(home, [agent], { ...o, ...(allow ? { allow: (_agent, thread) => allow(thread) } : {}) }),
    last: thread => lastChat(home, agent, thread),
    paths: {
      get dir() { return chatDir(home, agent) },
      get threads() { return threadsDir(home, agent) },
      get attachments() { return attachmentsDir(home, agent) },
      thread: id => threadPath(home, agent, id),
    },
  }
}

export { replyAfter }
export type { ChatMessage, LastChat, ThreadInfo }
export { HIDDEN_THREADS, SWITCH_CHECK_THREAD } from './store.ts'
export { type MessageSource, parseSource, SourceError, sourceThreadId } from './message-source.ts'
export type { ChatFeed, FeedItem, FeedPage } from './feed.ts'
export { isPersonThread, sanitizeId } from './thread-id.ts'
export { SearchCursorError } from './search-threads.ts'
export { parseEnvelope, postNotice, UNMATCHED, UNSURE } from './unanswered.ts'
export { APP_THREAD } from './store.ts'
