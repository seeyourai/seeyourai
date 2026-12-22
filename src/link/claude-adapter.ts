// The Claude Code adapter (link/tool-adapter.ts): makes a plain `claude` started in a folder BE the agent, in place,
// with three things, all in files that are never committed:
//
//   CLAUDE.local.md              a block between marker lines that imports the agent's SOUL.md and instructions file
//                                (`@/full/path`: Claude Code follows imports in CLAUDE.local.md as in CLAUDE.md, so the
//                                agent's own files stay the one copy and a changed rule reaches the next session)
//   .claude/settings.local.json  two hooks (SessionStart: `brain brief`, UserPromptSubmit: `brain mail-notice`), and
//                                Claude Code's own memory pointed at the agent's inbox, so what it saves waits for the owner
//   .git/info/exclude            CLAUDE.local.md and settings.local.json, when the folder is a git repo and they are not ignored
//
// Unlink takes out exactly that. The owner's own text and settings stay as they were, byte for byte: the block is
// cut out with the one separator link added, a settings file nobody touched since link is put back from a copy, and
// a settings file the owner edited since loses only our hooks and our two keys (each back to what it was).

import { existsSync, readFileSync } from 'node:fs'
import { unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { instructionsFileIn } from '../brain/instructions-file.ts'
import { SOUL_FILE, SOUL_IMPORT } from '../brain/soul.ts'
import { linkedPart, linkedSays } from '../lib/core/linked-path.ts'
import { briefCommand, hasHook, hooksDoneThroughLink, linkExclude, linkHooksFile, noticeCommand, readPlain, unlinkExclude, unlinkHooksFile, type Json } from './adapter-shared.ts'
import { BrainLinkError } from './link-place.ts'
import type { Changed } from './folder-records.ts'
import type { AdapterLinkOpts, AdapterStatus, AdapterUnlinkOpts, ToolAdapter } from './tool-adapter.ts'

export const LOCAL_MD = 'CLAUDE.local.md'
export const SETTINGS_REL = join('.claude', 'settings.local.json')
export const BLOCK_END = '<!-- end seeyourai brain link -->'
const BLOCK_START_RE = /^<!-- seeyourai brain link: [^\r\n]*? -->\r?\n/m
export const blockStart = (agent: string): string => `<!-- seeyourai brain link: ${agent} -->`

const HOOKS = [['SessionStart', briefCommand], ['UserPromptSubmit', noticeCommand]] as const

// ---------------------------------------------------------------- CLAUDE.local.md

/** The block: the agent's soul and its instructions, by import. A file the agent does not have is not imported. */
export function blockText(o: { agent: string; agentDir: string }): string {
  const imports: string[] = []
  const soul = join(o.agentDir, SOUL_FILE)
  const ins = instructionsFileIn(o.agentDir)
  // The instructions already pull the soul in (`@SOUL.md`): a second import would read it twice.
  const insPulls = ins !== null && readFileSafe(join(o.agentDir, ins)).split('\n').some(l => l.trim() === SOUL_IMPORT)
  if (existsSync(soul) && !insPulls) imports.push(`@${soul}`)
  if (ins) imports.push(`@${join(o.agentDir, ins)}`)
  if (!imports.length) throw new BrainLinkError(`${o.agent} has no ${SOUL_FILE} and no instructions file in ${o.agentDir}, so there is nothing to link`)
  return [
    blockStart(o.agent),
    `This folder is linked to ${o.agent}'s brain: in this session you are ${o.agent}. Below are its soul and its rules; they come from its own files.`,
    `What you learn is never saved straight into the brain: it waits as a proposal for ${o.agent}'s owner to keep or drop (seeyourai learn, seeyourai brain suggest ${o.agent}).`,
    ...imports,
    BLOCK_END,
    '',
  ].join('\n')
}

function readFileSafe(p: string): string { try { return readFileSync(p, 'utf8') } catch { return '' } }

/** What goes between the owner's text and the block: nothing, a line break, or a blank line. */
const separatorFor = (existing: string): string => (existing === '' || existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n')

async function linkBlock(o: AdapterLinkOpts): Promise<Changed> {
  const file = join(o.dir, LOCAL_MD)
  const existing = await readPlain(file)
  if (existing !== null && BLOCK_START_RE.test(existing)) throw new BrainLinkError(`${file} already holds a brain link block that seeyourai has no record of: remove that block yourself, then link again`)
  const block = blockText(o)
  const sepText = separatorFor(existing ?? '')
  if (existing === null) await writeFile(file, block, { flag: 'wx' })
  else await writeFile(file, existing + sepText + block)
  return { file, what: 'added the soul and rules block', undo: { kind: 'block', created: existing === null, sep: sepText } }
}

async function unlinkBlock(dir: string, c: Changed): Promise<Changed | null> {
  const file = join(dir, LOCAL_MD)
  const text = await readPlain(file)
  if (text === null) return null
  const m = BLOCK_START_RE.exec(text)
  const endAt = m ? text.indexOf(BLOCK_END, m.index) : -1
  // Never 'done' while the imports are still there: an edited block is the owner's to take out.
  if (!m || endAt < 0) {
    if (text.includes('seeyourai brain link')) throw new BrainLinkError(`${file} still holds part of the link's block, edited since: take it out yourself, with its @ lines`)
    return null
  }
  let from = m.index
  let to = endAt + BLOCK_END.length
  if (text.startsWith('\r\n', to)) to += 2
  else if (text[to] === '\n') to += 1
  const sepText = typeof c.undo?.sep === 'string' ? c.undo.sep : ''
  if (sepText && text.slice(from - sepText.length, from) === sepText) from -= sepText.length
  const rest = text.slice(0, from) + text.slice(to)
  if (c.undo?.created === true && rest.trim() === '') await unlink(file)
  else await writeFile(file, rest)
  return { file, what: 'removed the soul and rules block' }
}

// ---------------------------------------------------------------- .claude/settings.local.json

const KEYS = (inbox: string): Json => ({ autoMemoryDirectory: inbox, autoDreamEnabled: false })

const linkSettings = (o: AdapterLinkOpts): Promise<Changed> =>
  linkHooksFile(o, SETTINGS_REL, HOOKS.map(([event, command]) => ({ event, command: command(o.agent) })), KEYS(o.memoryInbox), 'added the brief and mail hooks and pointed Claude Code\'s memory at the inbox')

// ---------------------------------------------------------------- the adapter

export const claudeAdapter: ToolAdapter = {
  tool: 'claude',
  label: 'Claude Code',
  linkedLines: (agent, dir) => [
    `${dir} is linked to ${agent}: a plain \`claude\` started there is ${agent}, with its soul and rules, a brief at the start and a notice when mail arrives. What it saves waits for ${agent}'s owner to keep or drop. Turn it off: seeyourai brain unlink --dir ${dir}`,
    `One step left: start \`claude\` there once and say yes when it asks about files from outside the folder. Until then ${agent}'s soul and rules do not load.`,
  ],

  async link(o: AdapterLinkOpts): Promise<Changed[]> {
    // A part that fails undoes the parts before it, so a refused link leaves the folder as it was.
    const linked = linkedPart(o.dir, SETTINGS_REL)
    if (linked) throw new BrainLinkError(`${linkedSays(linked)} (nothing written)`)
    const done: Changed[] = []
    try {
      done.push(await linkBlock(o))
      done.push(await linkSettings(o))
      const ex = await linkExclude(o, [LOCAL_MD, SETTINGS_REL])
      if (ex) done.push(ex)
      return done
    } catch (e) {
      await claudeAdapter.unlink({ dir: o.dir, changed: done }).catch(() => {})
      throw e
    }
  },

  async unlink(o: AdapterUnlinkOpts): Promise<Changed[]> {
    const undone: Changed[] = []
    // The settings may refuse (their folder became a link): asked first, so the block is not already gone by then.
    for (const c of o.changed.filter(c => c.undo?.kind === 'settings')) {
      const text = await readPlain(c.file)
      if (text !== null) hooksDoneThroughLink(c, text)
    }
    for (const c of o.changed) {
      const kind = c.undo?.kind
      const r = kind === 'block' ? await unlinkBlock(o.dir, c) : kind === 'settings' ? await unlinkHooksFile(c, 'removed the hooks and the memory setting') : kind === 'exclude' ? await unlinkExclude(c) : null
      if (r) undone.push(r)
    }
    return undone
  },

  async status(o: { dir: string; agent: string }): Promise<AdapterStatus> {
    const problems: string[] = []
    const md = await readPlain(join(o.dir, LOCAL_MD)).catch(() => null)
    if (!md || !md.includes(blockStart(o.agent)) || !md.includes(BLOCK_END)) problems.push(`${LOCAL_MD} has no ${o.agent} block`)
    const raw = await readPlain(join(o.dir, SETTINGS_REL)).catch(() => null)
    let settings: unknown = null
    try { settings = raw ? JSON.parse(raw) : null } catch { /* reported below */ }
    for (const [event, command] of HOOKS) {
      if (!hasHook(settings, event, command(o.agent))) problems.push(`${SETTINGS_REL} has no ${event} hook for ${o.agent}`)
    }
    return { linked: problems.length === 0, problems }
  },
}
