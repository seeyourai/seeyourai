// The Codex adapter (link/tool-adapter.ts): makes the official `codex` started in a folder BE the agent, with three
// things, all in files that are never committed:
//
//   .codex/hooks.json   two hooks (SessionStart: `brain brief --soul`, UserPromptSubmit: `brain mail-notice`). Codex has
//                       no `@` imports and no local-only instructions file, and AGENTS.md / AGENTS.override.md are the
//                       team's (the override even hides AGENTS.md), so neither is ever written: the soul and rules
//                       arrive as the session-start hook's output, once per session. Codex loads project hooks only
//                       for a trusted project; the owner trusts the folder in Codex once.
//   .codex/config.toml  a block between marker lines with the brain's MCP server (lib/core/brain-mcp.ts). Codex runs commands in
//                       a sandbox that blocks the brain socket; it starts MCP servers itself, outside it. Trusted projects only too
//   .git/info/exclude   both files, when the folder is a git repo and git does not already ignore them
//
// A hooks.json git already tracks is the team's: link refuses it and edits nothing. A tracked config.toml is left alone and
// the rest is still linked, without the brain's tools, and link says so. Codex's own memories live only
// under $CODEX_HOME and are off by default, so nothing is done with them. Unlink works as the Claude adapter's.

import { existsSync, lstatSync } from 'node:fs'
import { mkdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { BRAIN_MCP_NAME, brainMcpEntry } from '../lib/core/brain-mcp.ts'
import { renderMcpServersToml } from '../lib/core/mcp-toml.ts'
import { briefWithSoulCommand, hasHook, isObj, linkExclude, linkHooksFile, noticeCommand, readPlain, doneThroughLink, sha, SOUL_CONTEXT_LIMIT, tracked, unlinkExclude, unlinkHooksFile } from './adapter-shared.ts'
import type { Changed } from './folder-records.ts'
import { BrainLinkError } from './link-place.ts'
import type { AdapterLinkOpts, AdapterStatus, AdapterUnlinkOpts, ToolAdapter } from './tool-adapter.ts'

export const HOOKS_REL = join('.codex', 'hooks.json')
export const CONFIG_REL = join('.codex', 'config.toml')

const hooksFor = (agent: string) => [
  { event: 'SessionStart', command: briefWithSoulCommand(agent), extra: { additionalContextLimit: SOUL_CONTEXT_LIMIT } },
  { event: 'UserPromptSubmit', command: noticeCommand(agent) },
]

// ---------------------------------------------------------------- .codex/config.toml

const BLOCK_START = '# seeyourai brain link: start (seeyourai brain unlink takes this out)'
const BLOCK_END = '# seeyourai brain link: end'

/** Codex gives a server few variables by itself: these say which home this is, and whose session. */
const FROM_SESSION = ['SEEYOURAI_HOME', 'SEEYOURAI_PORT', 'SEEYOURAI_BRAIN_ROOT', 'BOT_NAME'] as const

/** The block: `agent`'s brain as one MCP server. It goes at the end of the file, where a new table changes nothing above it. */
export const configBlock = (agent: string): string => [
  BLOCK_START,
  ...renderMcpServersToml({ [BRAIN_MCP_NAME]: brainMcpEntry({ launcher: 'seeyourai', agent, envVars: FROM_SESSION }) }).filter(Boolean),
  BLOCK_END,
  '',
].join('\n')

/** The MCP servers a config.toml names; throws when it is not TOML. */
function serversIn(text: string): Record<string, unknown> {
  const v = Bun.TOML.parse(text) as { mcp_servers?: unknown }
  return isObj(v.mcp_servers) ? v.mcp_servers : {}
}

async function linkConfig(o: AdapterLinkOpts): Promise<Changed> {
  const file = join(o.dir, CONFIG_REL)
  const original = await readPlain(file)
  let has: Record<string, unknown> = {}
  if (original !== null) {
    try { has = serversIn(original) } catch { throw new BrainLinkError(`${file} is not valid TOML: fix it first, then link again (nothing written)`) }
  }
  if (Object.hasOwn(has, BRAIN_MCP_NAME) || original?.includes(BLOCK_START)) throw new BrainLinkError(`${file} already names an MCP server ${BRAIN_MCP_NAME} that seeyourai has no record of: take it out yourself, then link again`)
  // `mcp_servers = { ... }` on one line cannot be added to below it: Codex would refuse the whole file.
  if (original !== null && /^[ \t]*(mcp_servers|"mcp_servers"|'mcp_servers')[ \t]*=/m.test(original)) throw new BrainLinkError(`${file} keeps its MCP servers in one inline table, which link cannot add to: write them as [mcp_servers.<name>] tables, then link again`)
  const sepText = !original ? '' : original.endsWith('\n') ? '\n' : '\n\n'
  const text = (original ?? '') + sepText + configBlock(o.agent)
  // Read back before it is written: a file Codex cannot read would cost the owner all of its settings.
  let good = false
  try { good = Object.hasOwn(serversIn(text), BRAIN_MCP_NAME) } catch { /* refused below */ }
  if (!good) throw new BrainLinkError(`${file} is written in a way link cannot add to: write its MCP servers as [mcp_servers.<name>] tables, then link again (nothing written)`)
  const madeDir = !existsSync(dirname(file))
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text)
  return { file, what: "added the brain's tools (an MCP server) for Codex", undo: { kind: 'codex-config', original, sep: sepText, wrote: sha(text), madeDir } }
}

async function unlinkConfig(c: Changed): Promise<Changed | null> {
  const text = await readPlain(c.file)
  if (text === null) return null
  const named = (): boolean => {
    try { return Object.hasOwn(serversIn(text), BRAIN_MCP_NAME) } catch { return text.includes(BRAIN_MCP_NAME) /* not TOML now: go by the words */ }
  }
  if (doneThroughLink(c.file, 'the seeyourai block', () => text.includes(BLOCK_START) || named())) return null
  const u = c.undo ?? {}
  const original = typeof u.original === 'string' ? u.original : null
  let rest: string
  if (sha(text) === u.wrote) rest = original ?? ''
  else {
    const start = text.indexOf(BLOCK_START)
    const end = text.indexOf(BLOCK_END, start)
    if (start < 0 && !named()) return null
    // Never 'done' while the server is still there: an edited block is the owner's to take out.
    if (start < 0 || end < 0) throw new BrainLinkError(`${c.file} still holds the link's MCP server ${BRAIN_MCP_NAME}, edited since: take it out yourself`)
    let to = end + BLOCK_END.length
    if (text.startsWith('\r\n', to)) to += 2
    else if (text[to] === '\n') to += 1
    const sepText = typeof u.sep === 'string' ? u.sep : ''
    const from = sepText && text.slice(start - sepText.length, start) === sepText ? start - sepText.length : start
    rest = text.slice(0, from) + text.slice(to)
  }
  if (original === null && rest.trim() === '') await unlink(c.file)
  else await writeFile(c.file, rest)
  if (u.madeDir === true) await rmdir(dirname(c.file)).catch(() => {})
  return { file: c.file, what: "removed the brain's tools for Codex" }
}

/** `.codex` must be the folder's own: a link could lead to the owner's global Codex settings or to files the team shares. */
function refuseLinkedDir(dir: string): void {
  const own = join(dir, '.codex')
  const st = lstatSync(own, { throwIfNoEntry: false })
  if (st && !st.isDirectory()) throw new BrainLinkError(`${own} is ${st.isSymbolicLink() ? 'a link to another place' : 'not a folder'}, so seeyourai will not write in it (nothing written)`)
}

// ---------------------------------------------------------------- the adapter

export const codexAdapter: ToolAdapter = {
  tool: 'codex',
  label: 'Codex',
  linkedLines: (agent, dir) => [
    `${dir} is linked to ${agent}: the official \`codex\` started there is ${agent}, with a brief and a notice when mail arrives. What it saves waits for ${agent}'s owner to keep or drop. Turn it off: seeyourai brain unlink --dir ${dir}`,
    'Codex loads project hooks and tools only for trusted projects: trust this folder in Codex once.',
    `The soul and rules arrive when a session starts, resumes or is compacted (not every turn as with Claude Code), so a rule ${agent} is taught reaches the next session.`,
  ],

  async link(o: AdapterLinkOpts): Promise<Changed[]> {
    refuseLinkedDir(o.dir)
    if (tracked(o.dir, HOOKS_REL)) throw new BrainLinkError(`${join(o.dir, HOOKS_REL)} is tracked in git, so it is your team's file: seeyourai will not edit it. Link a folder where it is not committed`)
    const done: Changed[] = []
    try {
      done.push(await linkHooksFile(o, HOOKS_REL, hooksFor(o.agent), {}, 'added the brief (with soul and rules) and mail hooks for Codex'))
      const ours = !tracked(o.dir, CONFIG_REL)
      if (ours) done.push(await linkConfig(o))
      else done.push({ file: join(o.dir, CONFIG_REL), what: `left alone, git tracks it so it is your team's: Codex here gets no tools for ${o.agent}'s brain (seeyourai brain search ${o.agent} "words" and seeyourai brain read ${o.agent} <note> still work)` })
      const ex = await linkExclude(o, ours ? [HOOKS_REL, CONFIG_REL] : [HOOKS_REL])
      if (ex) done.push(ex)
      return done
    } catch (e) {
      await codexAdapter.unlink({ dir: o.dir, changed: done }).catch(() => {})
      throw e
    }
  },

  async unlink(o: AdapterUnlinkOpts): Promise<Changed[]> {
    const undone: Changed[] = []
    // config.toml first: it may refuse, and then nothing else has changed. The hooks last of the two: link made `.codex` with them.
    const rank = (c: Changed) => (c.undo?.kind === 'codex-config' ? 0 : 1)
    for (const c of [...o.changed].sort((a, b) => rank(a) - rank(b))) {
      const kind = c.undo?.kind
      const r = kind === 'codex-config' ? await unlinkConfig(c) : kind === 'settings' ? await unlinkHooksFile(c, 'removed the Codex hooks') : kind === 'exclude' ? await unlinkExclude(c) : null
      if (r) undone.push(r)
    }
    return undone
  },

  async status(o: { dir: string; agent: string }): Promise<AdapterStatus> {
    const raw = await readPlain(join(o.dir, HOOKS_REL)).catch(() => null)
    let json: unknown = null
    try { json = raw ? JSON.parse(raw) : null } catch { /* reported below */ }
    const problems = hooksFor(o.agent).filter(h => !hasHook(json, h.event, h.command)).map(h => `${HOOKS_REL} has no ${h.event} hook for ${o.agent}`)
    const config = await readPlain(join(o.dir, CONFIG_REL)).catch(() => null)
    if (!tracked(o.dir, CONFIG_REL) && !config?.includes(configBlock(o.agent))) problems.push(`${CONFIG_REL} has no brain tools for ${o.agent}`)
    return { linked: problems.length === 0, problems }
  },
}
