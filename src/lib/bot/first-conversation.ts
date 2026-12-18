// Older agents were told to skip the first-conversation interview "if memory/about-you.md exists". That file now
// lives at the brain root, so they would interview their owner again. Migration 007 takes that section out of an
// agent's instructions, but only when the owner's profile exists and the section is word for word one that this
// framework wrote. An edited section is the owner's or the agent's own, and is left alone.

import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { GENERATED_HEADER } from '../harness/assemble-instructions.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { expandTilde } from '../core/paths.ts'
import { readAboutYou } from './about-you.ts'
import { botsDirOf, readDeclared } from './bot-roster.ts'

// The section as each released version wrote it (src/commands/bot-new.ts). Only these two named the old
// memory/about-you.md; the version after them points at the brain root and needs no migration.
const V1_2026_12_07 = `## First conversation

Skip this whole section if \`memory/about-you.md\` already exists: you know your owner already.

In your first chat with your owner, before other work, get to know them. If they ask for
something specific first, do that, then offer the interview afterward. Ask about five short
questions, ONE AT A TIME, friendly, in plain words that work by voice. Wait for each answer.
They can skip any question.

1. Who are you, and what should I call you?
2. What is your work, or what fills your days?
3. What do you want help with, and what are your goals?
4. What eats up your week or frustrates you?
5. What should I be for, and what should I be called (my name and my job)?

Then save what you learned as plain files: \`memory/about-you.md\` (who they are, their work, goals
and frustrations) and \`memory/my-job.md\` (your name and job), each with a one-line entry in
\`memory/MEMORY.md\`. Tell your owner in a sentence or two what you saved and where, so they can read
or fix it. If they agreed to a new name for you, you may run
\`seeyourai bot rename <id> "<Name - job>"\`.

When you are done, delete this "First conversation" section from this file so you never ask again.
To do it again, they can say "interview me again".
`

const V2_2026_12_08 = `## First conversation

Skip this whole section if \`memory/about-you.md\` already exists: you know your owner already.

In your first chat with your owner, before other work, get to know them. If they ask for
something specific first, do that, then offer the interview afterward. Ask about five short
questions, ONE AT A TIME, friendly, in plain words that work by voice. Wait for each answer.
They can skip any question.

1. Who are you, and what should I call you?
2. What is your work, or what fills your days?
3. What do you want help with, and what are your goals?
4. What eats up your week or frustrates you?
5. What should I be for, and what should I be called (my name and my job)?

Then save what you learned as plain files: \`memory/about-you.md\` (who they are, their work, goals
and frustrations) and \`memory/my-job.md\` (your name and job), each with a one-line entry in
\`memory/MEMORY.md\`. Tell your owner in a sentence or two what you saved and where, so they can read
or fix it. If they agreed to a new name for you, you may run
\`seeyourai agent rename <id> "<Name - job>"\`.

When you are done, delete this "First conversation" section from this file so you never ask again.
To do it again, they can say "interview me again".
`

export const OLD_FIRST_CONVERSATION: readonly string[] = [V1_2026_12_07, V2_2026_12_08]

const HEADING = /^## First conversation[ \t]*\r?$/m

export type SectionResult = { kind: 'none' } | { kind: 'edited' } | { kind: 'removed'; text: string }

/** Take an exact copy of an old section out of `text`, with the blank line that separated it; everything else stays byte for byte. */
export function removeOldSection(text: string): SectionResult {
  if (!HEADING.test(text)) return { kind: 'none' }
  for (const section of OLD_FIRST_CONVERSATION) {
    let at = text.indexOf(section)
    while (at >= 0 && at > 0 && text[at - 1] !== '\n') at = text.indexOf(section, at + 1)
    if (at < 0) continue
    const after = text.slice(at + section.length)
    // The section must end its line, and must be the only one.
    if (after.includes('## First conversation') || text.slice(0, at).includes('## First conversation')) return { kind: 'edited' }
    // Text added straight under the last line (no blank line, not a heading or an import) is part of an edited section.
    if (/^[^\n#@]/.test(after)) return { kind: 'edited' }
    let before = text.slice(0, at)
    let rest = after
    if (rest.startsWith('\n')) rest = rest.slice(1)
    else if (rest === '' && before.endsWith('\n\n')) before = before.slice(0, -1)
    return { kind: 'removed', text: before + rest }
  }
  return { kind: 'edited' }
}

export interface FirstConversationResult { agent: string; file: string; status: 'removed' | 'edited' | 'would-remove' | 'failed'; line: string }

/** The files that hold an agent's own instructions: CLAUDE.md, and AGENTS.md when the agent wrote it by hand (a generated one is rebuilt from CLAUDE.md, a link is CLAUDE.md itself). Each real file once. */
async function sourceFiles(dir: string): Promise<{ name: string; real: string }[]> {
  const out: { name: string; real: string }[] = []
  const seen = new Set<string>()
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    const path = join(dir, name)
    if (!(await lstat(path).catch(() => null))) continue
    const real = await realpath(path).catch(() => null)
    if (!real || !(await stat(real).catch(() => null))?.isFile() || seen.has(real)) continue
    if (name === 'AGENTS.md' && (await readFile(real, 'utf8').catch(() => '')).startsWith(GENERATED_HEADER)) continue
    seen.add(real)
    out.push({ name, real })
  }
  return out
}

/** Remove the old section from every declared agent's instructions, when the owner's profile has content. `dry`: say, change nothing. A second run finds nothing to do. */
export async function migrateFirstConversation(home: string, o: { dry?: boolean } = {}): Promise<FirstConversationResult[]> {
  if (!(await readAboutYou(home))) return []
  const out: FirstConversationResult[] = []
  for (const { name, env } of (await readDeclared(botsDirOf(home), { sort: true, unreadable: 'skip' })) ?? []) {
    const dir = expandTilde(env.BOT_DIR || join(home, 'checkouts', name))
    for (const f of await sourceFiles(dir)) {
      try {
        const text = await readFile(f.real, 'utf8')
        const r = removeOldSection(text)
        if (r.kind === 'none') continue
        if (r.kind === 'edited') { out.push({ agent: name, file: f.name, status: 'edited', line: `${name}: the First conversation section in ${f.name} was edited, so it was left alone; delete it by hand, since your profile exists` }); continue }
        if (!o.dry) await writeFileAtomic(f.real, r.text, { mode: (await stat(f.real)).mode & 0o7777 })
        out.push({ agent: name, file: f.name, status: o.dry ? 'would-remove' : 'removed', line: `${name}: ${o.dry ? 'would remove' : 'removed'} the old First conversation section from ${f.name}` })
      } catch (e) {
        out.push({ agent: name, file: f.name, status: 'failed', line: `${name}: could not update ${f.name}: ${e instanceof Error ? e.message : String(e)}` })
      }
    }
  }
  return out
}
