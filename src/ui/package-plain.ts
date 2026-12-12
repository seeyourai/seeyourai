import { CLAUDE_MD_POINTER } from '../lib/jobs/package-view-types.ts'

// Plain words for the Package page (components/BotPackage.tsx): pure text helpers, no DOM, so tests can import them.

/** The line under an instructions file: the pointer stub gets a plain description, anything else its summary. */
export function instructionsLine(path: string, text: string | undefined): string {
  if (path === 'CLAUDE.md' && text === CLAUDE_MD_POINTER) return 'A pointer to AGENTS.md, so the worker reads one copy.'
  return instructionsSummary(text)
}

/** The one line that says what an instructions file is: its first heading, else its first line of prose (front matter skipped). */
export function instructionsSummary(text: string | undefined): string {
  if (!text) return ''
  let body = text.replace(/\r\n/g, '\n')
  if (body.startsWith('---\n')) {
    const end = body.indexOf('\n---', 3)
    if (end !== -1) body = body.slice(end + 4)
  }
  const lines = body.split('\n').map(l => l.trim()).filter(l => l && !/^(```|<!--|---+$)/.test(l))
  const clean = (l: string) => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim()
  // Prose first: "# helperbot" alone says little, while "I help with the garden" does. A heading is the fallback.
  const prose = lines.find(l => !l.startsWith('#') && !/^[-*>|]/.test(l))
  const line = clean(prose ?? lines[0] ?? '')
  return line.length > 160 ? `${line.slice(0, 159)}…` : line
}

/** A skill's cleaning note ("garden-log/SKILL.md: front matter key 'hooks' removed") in plain words. */
export function plainSkillNote(note: string): string {
  const m = /^([^/]+)\/(.+?): (.*)$/.exec(note)
  if (!m) return note
  const [, skill, file, what] = m
  const where = file === 'SKILL.md' ? `The ${skill} skill` : `${file} in the ${skill} skill`
  const parts = what!.split('; ').map(p => {
    const k = /^front matter key '([^']+)' removed(?:: (.*))?$/.exec(p)
    if (k && k[2]?.startsWith('it is not plain data')) return `its '${k[1]}' was taken out, because it is not plain data or is too big`
    if (k) return `its '${k[1]}' setting was taken out, because it changes how the skill runs and workers don't allow that`
    if (p.startsWith('inline shell')) return 'commands written inline in its text were turned into plain text, so nothing runs by itself'
    return p
  })
  return `${where}: ${parts.join('; ')}.`
}

/** A general warning from the packer in plain words; unknown ones stay as the packer wrote them. */
export function plainWarning(w: string): string {
  const skipped = /^the MCP list was skipped: (.*)$/.exec(w)
  if (skipped) return `The tools list was not sent: ${skipped[1]}.`
  const left = /^(\d+) memory notes? left out to fit the memory limit/.exec(w)
  if (left) return `${left[1]} memory note${left[1] === '1' ? ' was' : 's were'} too many to fit, so ${left[1] === '1' ? 'it stays' : 'they stay'} home. The worker can ask the agent for ${left[1] === '1' ? 'it' : 'them'}.`
  const cut = /^memory note '([^']+)' was cut: (.*?), over the (.*?) a single note may be/.exec(w)
  if (cut) return `The memory note '${cut[1]}' is ${cut[2]}, over the ${cut[3]} limit, so only its start went in.`
  const shared = /^(\d+) lines? of the shared index left out/.exec(w)
  if (shared) return `${shared[1]} line${shared[1] === '1' ? '' : 's'} of the shared index stay home because they are private or handoff notes.`
  const named = /^memory note '([^']+)' was left out: (.*)$/.exec(w)
  if (named) return `The memory note '${named[1]}' stays home: ${named[2]}.`
  const moved = /^skills\/([^ ]+) is not where skills are loaded from; move it to (.+)$/.exec(w)
  if (moved) return `The skill '${moved[1]}' is in a folder skills are not read from. Move it to ${moved[2]} to include it.`
  return w
}

/** Why a skill is not in the package, as one plain sentence. */
export function plainLeftOut(why: string): string {
  return /front matter/i.test(why) ? `${why}. Fix the top of its SKILL.md and it will go in.` : why
}

/** "3 notes", "1 note". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
