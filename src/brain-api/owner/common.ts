// What the parts of the owner's view share: whose brains a question may touch, what is kept between calls, and its refusals.

import { Fail } from '../types.ts'
import type { SinceThen } from './git.ts'
import { NoteReader, oneLine, type ViewAgent } from './notes.ts'
import type { HealthHint } from './types.ts'

export const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
export const bad = (message: string, next: string): Fail => new Fail('bad_args', message, next)
export const noNote = (): Fail => new Fail('not_found', 'no note by that name', 'look for it with search')

/** What is worked out once and kept: made once per server, beside its NoteReader. Both maps hold one entry per agent. */
export class ViewCache {
  readonly notes = new NoteReader()
  readonly health = new Map<string, { of: string; hints: HealthHint[]; rules: number; skills: number }>()
  readonly week = new Map<string, { of: string; since: SinceThen | null }>()
}

export interface ReadCtx { home: string; agents: readonly ViewAgent[]; cache: ViewCache; now: number }

/** The agents a question is about: the one named, else every one the reader may open. */
export function agentsFor(c: ReadCtx, name: string | undefined): readonly ViewAgent[] {
  if (!name) return c.agents
  const a = c.agents.find(x => x.name === name)
  if (!a) throw new Fail('no_agent', `no agent '${name.slice(0, 64)}' here`, 'pick one from the overview')
  return [a]
}

export function whole(name: string, v: number | undefined, normal: number, max: number): number {
  if (v === undefined) return normal
  if (!Number.isInteger(v) || v < 1 || v > max) throw bad(`${name} must be a whole number from 1 to ${max}`, `leave it out for ${normal}`)
  return v
}

const SOURCES: [RegExp, string][] = [[/^owner\b/, 'you'], [/^link\b/, 'a linked tool'], [/^job:/, 'a job'], [/^instance:/, 'a clone'], [/^agent\b/, 'the agent'], [/^(?:web|mail|telegram|dream)\b/, 'dreaming, from your conversations']]
/** Where a note or proposal came from, in words. */
export const sourceWords = (source: string): string => SOURCES.find(([re]) => re.test(source))?.[1] ?? oneLine(source).slice(0, 80)
