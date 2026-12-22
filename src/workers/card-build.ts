// What a card says to build: the labels `repo:`, `ref:` and `model:`, as `job run --repo --ref --model` would (job-start.ts applies them).
// An agent can write labels, so a label is only ever one of these three values, checked as the command's are, and never a permission.

import { cardTier } from './card-where.ts'
import { validateJobModel } from './job-command.ts'
import { TIERS } from './model-tiers.ts'
import { validateRepoRef, validateRepoUrl } from './repo.ts'

export type CardBuild = { ok: true; repo?: string; ref?: string; model?: string } | { ok: false; error: string }

/** `owner/name`, the way GitHub allows them. */
const GITHUB_RE = /^[a-z0-9](?:[a-z0-9-]{0,38})\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i

const shown = (key: string, value: string): string => `the card's label '${key}:${value.slice(0, 80)}'`

/**
 * What the card asks for, less what the command said itself (`said`): its repo sets aside both `repo:` and `ref:`; its tier, model or
 * tool sets aside `model:` and `tier:`. A label set aside is not looked at; any other that is wrong is an error in words. `model:` wins over
 * `tier:`, whose value is read where the job is made (card-where.ts) and only checked here.
 */
export function cardBuild(task: { labels?: readonly string[] }, said: { repo?: unknown; ref?: unknown; tier?: unknown; model?: unknown; harness?: unknown } = {}): CardBuild {
  const bad = (error: string) => ({ ok: false as const, error })
  const one = (key: string): string | undefined | { error: string } => {
    const values = new Set((task.labels ?? []).map(l => l.trim()).filter(l => l.toLowerCase().startsWith(`${key}:`)).map(l => l.slice(key.length + 1).trim()))
    if (values.size > 1) return { error: `the card has more than one ${key}: label: keep one` }
    const [value] = values
    return value === '' ? { error: `the card's ${key}: label is empty` } : value
  }
  const out: { ok: true; repo?: string; ref?: string; model?: string } = { ok: true }
  if (said.repo === undefined) {
    const repo = one('repo')
    if (typeof repo === 'object') return bad(repo.error)
    if (repo !== undefined) {
      // The parsed URL too: it finds a username or password that the text hides (`https:///name@host`). Neither refusal repeats the value.
      const parsed = URL.canParse(repo) ? new URL(repo) : null
      if (/^[a-z][a-z0-9+.-]*:\/\/[^/]*@/i.test(repo) || parsed?.username || parsed?.password) return bad('the card\'s repo: label holds a sign-in: a label is no place for one. Use the plain https URL; the computer that runs the job uses its own git sign-in')
      if (/[?#]/.test(repo)) return bad('the card\'s repo: label has a ? or # in it: use the plain https URL of the repo, with nothing after it')
      const url = GITHUB_RE.test(repo) ? `https://github.com/${repo}` : repo
      if (!/^https:\/\//i.test(url)) return bad(`${shown('repo', repo)} names no repo: use an https URL, or owner/name for one on GitHub`)
      const v = validateRepoUrl(url)
      if (!v.ok) return bad(`${shown('repo', repo)}: ${v.error}`)
      out.repo = v.url
    }
    const ref = said.ref === undefined ? one('ref') : undefined
    if (typeof ref === 'object') return bad(ref.error)
    if (ref !== undefined) {
      if (!out.repo) return bad('the card has a ref: label and no repo: label: say which repo it is in')
      const v = validateRepoRef(ref)
      if (!v.ok) return bad(`${shown('ref', ref)} is not a branch, tag or commit`)
      out.ref = v.ref
    }
  }
  if (said.tier === undefined && said.model === undefined && said.harness === undefined) {
    const misspelled = (task.labels ?? []).map(l => l.trim()).find(l => l.toLowerCase().startsWith('tier:') && !cardTier({ labels: [l] }))
    if (misspelled) return bad(`the card's label '${misspelled.slice(0, 80)}' names no level: use ${TIERS.join(', ')}`)
    const model = one('model')
    if (typeof model === 'object') return bad(model.error)
    if (model !== undefined) {
      const v = validateJobModel(model)
      if (!v.ok) return bad(`${shown('model', model)} is not a model name`)
      out.model = v.model
    }
  }
  return out
}
