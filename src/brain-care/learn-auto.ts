// BOT_LEARN_AUTO (on|off, default on): what an agent learns from its owner's OWN words (a trusted dreamed note, an owner
// /learn) is saved on its own and shown in "Day by day", where the owner can flag it. Off = the owner reviews everything.
// Outside input (mail, other people, jobs on outside input) and a rule the agent proposes itself are never auto-accepted.

import { readFile } from 'node:fs/promises'
import { botEnvPath } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import type { ChangeRecord } from '../brain/brain-changes.ts'
import { acceptTaught, rootInstructions, sha256, type TeachResult } from '../brain/teach.ts'

export const LEARN_AUTO_KEY = 'BOT_LEARN_AUTO'

/** The setting from an agent's env values: on unless it says off (off, false, no, 0). */
export const learnAutoOf = (raw: Readonly<Record<string, string | undefined>>): boolean => !/^(off|false|no|0)$/i.test((raw[LEARN_AUTO_KEY] ?? '').trim())

/** The setting read from the agent's env file; on when the file or the key is missing. */
export async function learnAutoFor(botsDir: string, agent: string): Promise<boolean> {
  try { return learnAutoOf(parseEnvFile(await readFile(botEnvPath(botsDir, agent), 'utf8'))) } catch { return true }
}

/**
 * Save a rule the server just proposed from the owner's own words (trigger `owner:/learn`) at once. The hashes are computed here
 * from the record and the live file, not taken from a card. Anything else (an agent's proposal, an undo) is left queued.
 */
export async function autoAcceptRule(rec: ChangeRecord, o: { home: string; agentDir: string; now: number }): Promise<TeachResult | null> {
  if (rec.kind !== 'instructions' || rec.op !== 'add' || rec.trigger !== 'owner:/learn' || rec.source !== 'owner') return null
  const f = await rootInstructions(o.agentDir)
  return acceptTaught(rec, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'owner', auto: true, contentHash: sha256(rec.content), fileHash: sha256(f.text) })
}
