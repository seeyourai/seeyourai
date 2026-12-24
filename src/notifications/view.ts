// The pure part of what a person has read (read-marks.ts keeps it): the page and the server ask the same question of it.

export interface ReadMark {
  bot: string
  thread: string
  /** The newest message read, and its time as the thread has it. */
  id: string
  ts: string
}

/** Is a message part of what a mark says was read? The message itself, or one of its thread dated before it; two in the same millisecond are not told apart, so the other stays. */
export function markCovers(m: Pick<ReadMark, 'thread' | 'id' | 'ts'> | undefined, msg: Pick<ReadMark, 'thread' | 'id' | 'ts'>): boolean {
  return !!m && m.thread === msg.thread && (m.id === msg.id || Date.parse(msg.ts) < Date.parse(m.ts))
}
