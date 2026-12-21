// The owner profile: ONE file, `about-you.md` at the root of the brain, shared by every agent.
// Facts about the owner live there (who they are, their work, goals); an agent's own memory holds
// what is true of that agent only. Every launch copies it into the agent's instructions
// (commands/bot-folder.ts provisionAboutYou), and a new agent is told it already knows the owner.

import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { brainRoot } from '../../brain/brain-root.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'

export const ABOUT_YOU_FILE = 'about-you.md'
/** Biggest profile kept: it is loaded into every agent's context, so it stays short. */
export const ABOUT_YOU_MAX_BYTES = 32 * 1024

export const aboutYouPath = (home: string, env?: Readonly<Record<string, string | undefined>>): string => join(brainRoot(home, env), ABOUT_YOU_FILE)

/** The profile text, or '' when there is none (or only blank lines). Only a missing file is "none":
 *  any other read error throws. */
export async function readAboutYou(home: string, env?: Readonly<Record<string, string | undefined>>): Promise<string> {
  try {
    const text = await readFile(aboutYouPath(home, env), 'utf8')
    return text.trim() ? text : ''
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw e
  }
}

export type AboutYouLoad = { state: 'none' } | { state: 'ok'; text: string } | { state: 'too-large'; bytes: number } | { state: 'error'; error: string }

/** What a launch copies into an agent: the text only when it is there and within the cap. */
export async function loadAboutYouForAgents(home: string, env?: Readonly<Record<string, string | undefined>>): Promise<AboutYouLoad> {
  try {
    const st = await stat(aboutYouPath(home, env)).catch(e => {
      if (e.code === 'ENOENT') return null
      throw e
    })
    if (!st) return { state: 'none' }
    if (st.size > ABOUT_YOU_MAX_BYTES) return { state: 'too-large', bytes: st.size }
    const text = await readAboutYou(home, env)
    if (Buffer.byteLength(text) > ABOUT_YOU_MAX_BYTES) return { state: 'too-large', bytes: Buffer.byteLength(text) }
    return text ? { state: 'ok', text } : { state: 'none' }
  } catch (e) {
    return { state: 'error', error: e instanceof Error ? e.message : String(e) }
  }
}

export class AboutYouError extends Error {}

export async function writeAboutYou(home: string, text: string, env?: Readonly<Record<string, string | undefined>>): Promise<void> {
  if (Buffer.byteLength(text) > ABOUT_YOU_MAX_BYTES) throw new AboutYouError(`too long: keep it under ${ABOUT_YOU_MAX_BYTES / 1024} KB, it is read by every agent`)
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
  const file = aboutYouPath(home, env)
  await mkdir(dirname(file), { recursive: true })
  await writeFileAtomic(file, clean.trim() ? clean.replace(/\n*$/, '\n') : '')
}
