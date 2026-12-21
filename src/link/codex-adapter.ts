// The Codex adapter (link/tool-adapter.ts): makes the official `codex` started in a folder BE the agent, with two
// things, both in files that are never committed:
//
//   .codex/hooks.json   two hooks (SessionStart: `brain brief --soul`, UserPromptSubmit: `brain mail-notice`). Codex has
//                       no `@` imports and no local-only instructions file, and AGENTS.md / AGENTS.override.md are the
//                       team's (the override even hides AGENTS.md), so neither is ever written: the soul and rules
//                       arrive as the session-start hook's output, once per session. Codex loads project hooks only
//                       for a trusted project; the owner trusts the folder in Codex once.
//   .git/info/exclude   .codex/hooks.json, when the folder is a git repo and git does not already ignore it
//
// A hooks.json git already tracks is the team's: link refuses it and edits nothing. Codex's own memories live only
// under $CODEX_HOME and are off by default, so nothing is done with them. Unlink works as the Claude adapter's.

import { join } from 'node:path'
import { briefWithSoulCommand, hasHook, linkExclude, linkHooksFile, noticeCommand, readPlain, tracked, unlinkExclude, unlinkHooksFile } from './adapter-shared.ts'
import type { Changed } from './folder-records.ts'
import { BrainLinkError } from './link-place.ts'
import type { AdapterLinkOpts, AdapterStatus, AdapterUnlinkOpts, ToolAdapter } from './tool-adapter.ts'

export const HOOKS_REL = join('.codex', 'hooks.json')
/** Room for the soul, the rules and the brief (about 6,000 tokens); Codex's default is about 2,500. */
export const SOUL_CONTEXT_LIMIT = 8000

const hooksFor = (agent: string) => [
  { event: 'SessionStart', command: briefWithSoulCommand(agent), extra: { additionalContextLimit: SOUL_CONTEXT_LIMIT } },
  { event: 'UserPromptSubmit', command: noticeCommand(agent) },
]

export const codexAdapter: ToolAdapter = {
  tool: 'codex',
  label: 'Codex',
  linkedLines: (agent, dir) => [
    `${dir} is linked to ${agent}: the official \`codex\` started there is ${agent}, with a brief and a notice when mail arrives. What it saves waits for ${agent}'s owner to keep or drop. Turn it off: seeyourai brain unlink --dir ${dir}`,
    'Codex loads project hooks only for trusted projects: trust this folder in Codex once.',
    `The soul and rules arrive when a session starts, resumes or is compacted (not every turn as with Claude Code), so a rule ${agent} is taught reaches the next session.`,
  ],

  async link(o: AdapterLinkOpts): Promise<Changed[]> {
    if (tracked(o.dir, HOOKS_REL)) throw new BrainLinkError(`${join(o.dir, HOOKS_REL)} is tracked in git, so it is your team's file: seeyourai will not edit it. Link a folder where it is not committed`)
    const done: Changed[] = []
    try {
      done.push(await linkHooksFile(o, HOOKS_REL, hooksFor(o.agent), {}, 'added the brief (with soul and rules) and mail hooks for Codex'))
      const ex = await linkExclude(o, [HOOKS_REL])
      if (ex) done.push(ex)
      return done
    } catch (e) {
      await codexAdapter.unlink({ dir: o.dir, changed: done }).catch(() => {})
      throw e
    }
  },

  async unlink(o: AdapterUnlinkOpts): Promise<Changed[]> {
    const undone: Changed[] = []
    for (const c of o.changed) {
      const kind = c.undo?.kind
      const r = kind === 'settings' ? await unlinkHooksFile(c, 'removed the Codex hooks') : kind === 'exclude' ? await unlinkExclude(c) : null
      if (r) undone.push(r)
    }
    return undone
  },

  async status(o: { dir: string; agent: string }): Promise<AdapterStatus> {
    const raw = await readPlain(join(o.dir, HOOKS_REL)).catch(() => null)
    let json: unknown = null
    try { json = raw ? JSON.parse(raw) : null } catch { /* reported below */ }
    const problems = hooksFor(o.agent).filter(h => !hasHook(json, h.event, h.command)).map(h => `${HOOKS_REL} has no ${h.event} hook for ${o.agent}`)
    return { linked: problems.length === 0, problems }
  },
}
