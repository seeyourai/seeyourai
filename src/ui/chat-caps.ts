// What a chat page may do beyond reading and writing its one thread. The dashboard's chat reads a lot of
// admin routes around the thread (the bot list for "working", permission prompts, device names, schedule
// runs, other agents' names for @mentions); a member's page (the messenger, messenger.ts) is refused every
// one of them by the server. These switches turn those reads off at the source, so the page never asks, and
// the network audit test (tests/messenger.test.tsx) proves it. Default: everything on, as the dashboard has it.

import { createContext, useContext } from 'react'

export interface ChatCaps {
  /** Read /api/bots for "working", the ticks and the offline word, and /api/.../permissions for a prompt waiting. */
  botStatus: boolean
  /** Look device ids up by name (/api/devices/names) and show the device on a message. */
  deviceNames: boolean
  /** Read schedule runs (/api/schedules...) for the cadence under a schedule's line. */
  schedules: boolean
  /** @mention of other agents: their names come from the bot list. */
  mentions: boolean
  /** Typing `/` lists the agent's skills (reads /api/bot-skill-sources). */
  slash: boolean
  /** Cards (board tasks) a message is about link to the board. */
  tasks: boolean
  /** Sources under a /why answer, each checked against the agent's folder (reads POST /api/bot-why-sources). */
  sources: boolean
  /** Show what a message's text names: the agent's own attachments, and pictures of other sites by themselves. Off where the text is not the agent's own word (a job works on outside text): plain names, and such a picture waits for a tap. */
  media: boolean
  /** The agent canvas. */
  canvas: boolean
}

export const FULL_CAPS: ChatCaps = { botStatus: true, deviceNames: true, schedules: true, mentions: true, slash: true, tasks: true, sources: true, media: true, canvas: true }
/** A member's chat: one thread with one agent, and nothing that reaches the rest of the computer. */
export const MEMBER_CAPS: ChatCaps = { botStatus: false, deviceNames: false, schedules: false, mentions: false, slash: false, tasks: false, sources: false, media: true, canvas: false }
/** A job's chat: its words may come from anywhere, so nothing in them is loaded by itself. */
export const JOB_CAPS: ChatCaps = { ...MEMBER_CAPS, media: false }

export const withCaps = (c?: Partial<ChatCaps>): ChatCaps => ({ ...FULL_CAPS, ...c })

/** What a member's chat knows about the agent without asking: GET /api/me's `running`. */
export interface FixedStatus { up: boolean }

export const ChatCapsContext = createContext<ChatCaps>(FULL_CAPS)
export const useChatCaps = (): ChatCaps => useContext(ChatCapsContext)
/** With botStatus off: the agent's running state as /api/me told it. */
export const FixedStatusContext = createContext<FixedStatus | null>(null)
export const useFixedStatus = (): FixedStatus | null => useContext(FixedStatusContext)
