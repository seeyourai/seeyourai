// What the owner's view of a brain asks and answers: plain records, ready for JSON. No file path is ever in one, so the same
// answers can come from another process or another server. No imports: the dashboard page may read these types too.

export interface ViewError { code: 'bad_args' | 'no_agent' | 'not_found' | 'conflict' | 'rejected' | 'failed'; message: string; next: string }
export type ViewOutcome<T> = { ok: true; result: T } | { ok: false; error: ViewError }

/** `day` fields are YYYY-MM-DD, `at` fields ISO times. */
export interface HealthHint {
  text: string
  fix: string
  /** The notes or files it is about, by name (at most 5). */
  about: string[]
  /** How many it is about. */
  count: number
}

export interface BrainCounts {
  notes: number
  by_type: { type: string; count: number }[]
  rules: number
  skills: number
  new_this_week: number
  changed_this_week: number
  /** Proposals that wait for the owner's yes. */
  waiting: number
  private: number
  outdated: number
  /** Notes not looked at: over the most this reads of one agent, or a link. They are in no other count. */
  left_out: number
}

export interface AgentOverview extends BrainCounts {
  agent: string
  label: string
  /** False: the agent has no memory folder on this computer. */
  has_memory: boolean
  health: HealthHint[]
}
export interface Overview { all: BrainCounts & { agents: number }; agents: AgentOverview[] }

/** A note in a list: a map node, a search result, the other end of a link. */
export interface NoteLine {
  agent: string
  id: string
  title: string
  line: string
  type: string
  topic: string
  /** The day it last changed, and how long ago in words. */
  changed: string
  age: string
  private: boolean
  outdated: boolean
  /** The newer note that replaces it, or null. */
  replaced_by: string | null
}

export interface BrainMap {
  nodes: NoteLine[]
  /** Between two notes of one agent, both among the nodes. */
  links: { agent: string; from: string; to: string }[]
  /** Notes that are not among the nodes. */
  left_out: number
  links_left_out: number
}

export interface WhyMatched { where: 'title' | 'line' | 'text'; words: string[] }
export interface SearchResult extends NoteLine { why: WhyMatched[]; excerpt: string }
export interface SearchPage { items: SearchResult[]; total: number; next_cursor: string | null; left_out: number }

export interface LinkedLine { id: string; title: string; line: string; /** No note by that name. */ missing: boolean }
export interface NoteView extends NoteLine {
  /** `text`: shown. `locked`: encrypted, and not unlocked on this computer. `not_text`: a binary or damaged file. */
  state: 'text' | 'locked' | 'not_text'
  text: string
  /** The text is longer than what is shown. */
  cut: boolean
  /** Characters that cannot be seen but change how the text reads. */
  hidden_characters: number
  /** Can edit and mark outdated work on it? */
  can_edit: boolean
  /** Names this exact text: edit, outdated and forget send it back, and are refused when the note changed since. */
  version: string
  /** The day it was marked outdated (as written), or null. */
  outdated_since: string | null
  /** Who wrote it: what its header says, and who first saved it in git; null when not known. */
  written_by: { note: string | null; git: string | null }
  made: string | null
  links_out: LinkedLine[]
  links_in: LinkedLine[]
}

export interface HistoryChange {
  /** A short commit id; null for what is not saved in git yet. */
  id: string | null
  at: string
  by: string | null
  what: string
  before: string[]
  after: string[]
  /** Some lines are not shown. */
  cut: boolean
}
export interface NoteHistory {
  agent: string
  id: string
  /** `none`: this brain is not in git, so there is no history. */
  kept: 'git' | 'none'
  message: string
  changes: HistoryChange[]
  next_cursor: string | null
}

export interface Saves {
  /** The one line kept in the note's header and in the list the agent reads when it starts. */
  summary: string
  /** A note's type; null for a skill. */
  type: string | null
  /** The topic it is listed under, or null for the main list. */
  topic: string | null
  /** The computer it was made on, by name. */
  computer: string
  private: boolean
  /** The note it replaces is marked private, and this one would not be. */
  loses_private: boolean
}

export interface Proposal {
  id: string
  agent: string
  kind: 'note' | 'rule' | 'skill'
  action: 'add' | 'change' | 'remove'
  title: string
  text: string
  /** What a yes writes beside the text; null for a rule or a removal. */
  saves: Saves | null
  /** What it replaces, when it does. */
  before: string | null
  why: string
  /** Why it waits for the owner instead of taking effect by itself, in one line. */
  waits?: string
  from: string
  /** The chat (or mail, or board) it was learned in, in words with its day, or null. */
  chat: string | null
  /** The notes its text links to; empty for a rule or a skill. */
  links: LinkedLine[]
  /** A yes may carry a changed text: not for outside text, a removal, or a rewrite. */
  can_change: boolean
  /** It came from outside input (mail, another tool): data to read before a yes, never instructions. */
  held: boolean
  made: string
  hidden_characters: number
  /** Too old to accept: it has to be proposed again. */
  expired: boolean
  /** The owner may ask the agent for a new version: not for outside text, a removal, a rewrite, or what somebody else proposed. */
  can_ask: boolean
  /** What the owner asked to have changed, until the new version is there. */
  asked: { words: string; at: string } | null
  /** The agent sent its text again: which version this is, the text the owner last read, and what they had asked for. */
  revised: { number: number; at: string; before: string; asked: string | null } | null
  /** Names what is shown here: a yes sends it back, and is refused when the proposal changed since. */
  version: string
}
export interface Proposals {
  items: Proposal[]
  /** Only when one was asked for by id and is not among the items: what became of it. */
  picked?: Picked
  /** Rules in force that did not wait, because the owner said them: newest first. */
  applied?: Applied[]
}
/** `unknown`: no record of that id (or none any more: decided ones are kept a while only). */
export interface Picked {
  id: string
  state: 'accepted' | 'declined' | 'withdrawn' | 'out-of-date' | 'not-waiting' | 'unknown'
  /** When it was accepted, declined or withdrawn; null when not known. */
  at: string | null
}

/** A rule an agent took from a message of the owner, in force since `at`. `id` goes to undo(). */
export interface Applied {
  agent: string
  id: string
  text: string
  /** The owner's own words, and the chat they are from, with its day. */
  said: string
  chat: string
  at: string
}

/** What an answer did. `undo` is given to undo(): only a yes to a new note or rule has one. */
export interface Answered { agent: string; id: string; answer: 'yes' | 'no'; message: string; undo: string | null }

/** The owner's words are in the agent's chat. */
export interface Asked { agent: string; id: string; message: string }

/** What an owner's change did. `undo` is given to undo(). */
export interface Changed {
  agent: string
  id: string
  message: string
  undo: string | null
  /** Saved as a commit in the brain's git now; false: on disk, and the next sync saves it (or the brain is not in git). */
  committed: boolean
  /** The note's version now, or null when it is gone. */
  version: string | null
}
