// `seeyourai bot new`: flags, or questions at a terminal, into the same request the
// dashboard sends. Never asks when nobody is there.

import { SIGN_IN_LINE } from '../ai-setup/view.ts'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from '../lib/core/args.ts'
import { expandTilde, tildeify } from '../lib/core/paths.ts'
import { newBotId } from '../agents/index.ts'
import { agentsDirOf, brainRepoAt, brainRoot } from '../brain/brain-root.ts'
import { providerUrl } from '../harness/index.ts'
import { chooseModel, chooseReplies, CONSENT, consentKeyOf, isNewAgentProgram, NEW_AGENT_PROGRAMS, planBot, runsOnOf, type NewBotDeps, type NewBotField, type NewBotRequest, type Where } from '../new-agent/index.ts'
import { readHarnessState, realProbe } from '../agent-settings/index.ts'
import { listModels } from '../ai-setup/index.ts'
import { findTemplate } from '../new-agent/view.ts'
import { kindUnlessDefault } from '../harness/which.ts'

export interface NewCliIO {
  /** Absent = nobody is there. Rejects when they leave. */
  ask?: (question: string) => Promise<string>
  say: (line: string) => void
}

const NEW_USAGE = 'usage: seeyourai agent new [name] [--dir PATH] [--from AGENT] [--display-name TEXT] [--template NAME] [--purpose TEXT | --purpose-file PATH|-] [--harness claude-code|antigravity|grok|codex | --provider ollama] [--model NAME] [--context N] [--ollama-url URL] [--replies tool|fallback|text] [--no-thinking] [--git-sync on|off] [--no-service] [--no-remote-control] [--no-alias] [--reuse-retired-id] [--yes]'

const FLAG: Record<NewBotField, string> = {
  name: 'name', displayName: '--display-name', template: '--template', purpose: '--purpose', dir: '--dir', repo: '--repo', model: '--model', effort: 'reasoning effort', context: '--context', replies: '--replies', consent: '--yes',
}

/** Typed at a prompt, a path is relative to where you are. */
const fullPath = (p: string | undefined) => (!p || p.startsWith('~') ? p : resolve(p))

/** A folder with something in it: used as it is. */
function inUse(dir: string): boolean {
  try {
    return statSync(dir).isDirectory() && readdirSync(dir).length > 0
  } catch {
    return existsSync(dir)
  }
}

export async function newBotRequest(args: string[], d: NewBotDeps, io: NewCliIO): Promise<NewBotRequest> {
  const { positionals, values, bools } = parseArgs(args, {
    valueFlags: ['dir', 'repo', 'purpose', 'purpose-file', 'provider', 'harness', 'model', 'context', 'ollama-url', 'replies', 'git-sync', 'template', 'display-name', 'from'],
    boolFlags: ['yes', 'service', 'no-service', 'no-alias', 'no-remote-control', 'no-thinking', 'reuse-retired-id'],
  })
  if (positionals.length > 1) throw new Error(NEW_USAGE)
  const { ask, say } = io
  const rawProvider = values.provider
  if (rawProvider !== undefined && rawProvider !== 'claude' && rawProvider !== 'ollama' && !isNewAgentProgram(rawProvider)) {
    throw new Error(`unknown --provider '${rawProvider}' (claude, antigravity, grok, codex or ollama)`)
  }
  const rawHarness = values.harness
  if (rawHarness !== undefined && !isNewAgentProgram(rawHarness)) {
    const kinds = NEW_AGENT_PROGRAMS.map(h => h.kind)
    throw new Error(`unknown --harness '${rawHarness}' (${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)})`)
  }
  const provider: NewBotRequest['provider'] | undefined = rawProvider === 'ollama' ? 'ollama' : (rawProvider !== undefined || rawHarness !== undefined) ? 'claude' : undefined
  const harness: NewBotRequest['harness'] = rawHarness as NewBotRequest['harness'] ?? (isNewAgentProgram(rawProvider) ? rawProvider : undefined)
  if (values.purpose !== undefined && values['purpose-file'] !== undefined) throw new Error('--purpose or --purpose-file, not both')
  if (values['purpose-file'] === '-' && process.stdin.isTTY) throw new Error('--purpose-file - reads what is piped in')

  if (values.template !== undefined) {
    const t = findTemplate(values.template)
    if (typeof t === 'string') throw new Error(`--template: ${t}`)
  }
  const sync = values['git-sync']
  if (sync !== undefined && sync !== 'on' && sync !== 'off') throw new Error(`--git-sync is on or off, not '${sync}'`)

  const r: NewBotRequest = {
    id: newBotId(),
    name: positionals[0] ?? '',
    ...(values['display-name'] !== undefined ? { displayName: values['display-name'] } : {}),
    purpose: values['purpose-file'] !== undefined ? readFileSync(values['purpose-file'] === '-' ? 0 : expandTilde(values['purpose-file']), 'utf8') : values.purpose,
    where: values.repo !== undefined ? 'repo' : values.dir !== undefined && inUse(expandTilde(values.dir)) ? 'existing' : 'new',
    dir: fullPath(values.dir),
    repo: values.repo,
    ...(values.template !== undefined ? { template: values.template } : {}),
    provider,
    ...(harness ? { harness } : {}),
    model: values.model,
    context: values.context,
    ollamaUrl: values['ollama-url'],
    replies: values.replies,
    noThinking: bools['no-thinking'] === true,
    remoteControl: !bools['no-remote-control'],
    ...(sync !== undefined ? { gitSync: sync === 'on' } : {}),
    service: !bools['no-service'],
    consent: bools.yes === true,
  }
  const problem = async (f: NewBotField) => (await planBot(r, d)).errors[f]

  // One question at a time, each asked again until its answer passes.
  if (ask) {
    const need = async (f: NewBotField, question: string, set: (v: string) => void, given: boolean) => {
      if (given) {
        const e = await problem(f)
        if (e) throw new Error(`${FLAG[f]}: ${e}`)
        return
      }
      for (;;) {
        set((await ask(question)).trim())
        const e = await problem(f)
        if (!e) return
        say(e)
      }
    }
    await need('name', 'Name? ', v => { r.name = v }, r.name !== '')
    if (values.dir === undefined && values.repo === undefined) {
      say('Where does it live?')
      const top = d.cwd ? brainRepoAt(d.cwd) : null
      say(`  1) A new folder in your brain, ${tildeify(top && r.name ? join(top, r.name) : join(agentsDirOf(brainRoot(d.seeyouraiHome)), r.id ?? ''), d.home ?? homedir())}  (Enter)`)
      say('  2) A folder you have')
      const kinds: Record<string, Where> = { '': 'new', 1: 'new', 2: 'existing' }
      let w: Where | undefined
      while (!w) w = kinds[(await ask('Which one? (1 or 2) ')).trim()]
      r.where = w
      if (w === 'existing') await need('dir', 'Which folder? ', v => { r.dir = fullPath(v) }, false)
    }
    const dirError = await problem('dir')
    if (dirError) throw new Error(`${(await planBot(r, d)).dir}: ${dirError}`)
    if (r.repo !== undefined) await need('repo', '', () => {}, true)
    if (r.purpose === undefined && !(await planBot(r, d)).instructionsFile) await need('purpose', `What is it for? ${r.where === 'repo' ? '(Enter: the repository says) ' : ''}`, v => { r.purpose = v }, false)
    if (r.provider === undefined && r.model === undefined) {
      const hs = await readHarnessState('', d.probe ?? realProbe)
      // Every choice a new agent can be made on that is here; the default program always (it says itself when it is missing).
      const choices = hs.harnesses.filter(h => (h.id === 'ollama' ? h.available : isNewAgentProgram(h.id) && (!kindUnlessDefault(h.id) || h.available)))
      say('Runs on?')
      choices.forEach((h, i) => say(`  ${i + 1}) ${h.label}${i === 0 ? '  (Enter)' : ''}`))
      let picked: (typeof choices)[number] | undefined
      const prompt = choices.length === 1 ? 'Which one? (Enter for 1) ' : `Which one? (1-${choices.length}) `
      while (!picked) {
        const raw = (await ask(prompt)).trim()
        picked = raw === '' ? choices[0] : /^\d+$/.test(raw) ? choices[Number(raw) - 1] : undefined
      }
      if (picked.id === 'ollama') r.provider = 'ollama'
      else {
        r.provider = 'claude'
        if (isNewAgentProgram(picked.id) && kindUnlessDefault(picked.id)) r.harness = picked.id
      }
    }
  }
  if (r.provider === undefined) r.provider = r.model !== undefined ? 'ollama' : 'claude'
  if (r.provider === 'claude') {
    const only = ['model', 'context', 'ollama-url', 'replies'].find(k => values[k] !== undefined) ?? (r.noThinking ? 'no-thinking' : undefined)
    if (only) throw new Error(`--${only} is for --provider ollama`)
  } else if (r.model === undefined) {
    const endpoint = providerUrl({ BOT_PROVIDER_URL: r.ollamaUrl ?? '' })
    if (endpoint.error) throw new Error(endpoint.error)
    const list = await listModels(endpoint.url)
    if (!list.ok) throw new Error(`${list.reason}. Start it (the Ollama app, or: ollama serve), or name another one with --ollama-url`)
    r.model = (await chooseModel(list.models, endpoint.url, undefined, ask, say)).name
  }
  if (r.provider === 'ollama' && r.replies === undefined && ask) r.replies = await chooseReplies(ask, say)

  if (ask && r.where !== 'new' && r.gitSync === undefined && !r.consent) r.gitSync = /^y(es)?$/i.test((await ask('Commit and push everything in this folder every minute? (y/N) ')).trim())
  if (ask && r.service && !r.consent) r.service = !/^no?$/i.test((await ask('Start it at login too? (Y/n) ')).trim())

  const plan = await planBot(r, d)
  if (values.from !== undefined) {
    say(`Spun out of ${values.from}: move the notes that belong to ${r.name} with \`git mv\` (no files are moved for you), then rewrite any [[links]] that now cross folders.`)
  }
  const bad = Object.entries(plan.errors) as [NewBotField, string][]
  if (bad.length) throw new Error(bad.map(([f, e]) => `${FLAG[f]}: ${e}`).join('\n             '))
  say('')
  for (const w of plan.will) say(`  - ${w}`)
  for (const w of plan.warnings) say(`warning: ${w}`)
  if (plan.notSignedIn) say(`not signed in: ${plan.notSignedIn.detail} To sign in, ${SIGN_IN_LINE}.`)
  say('')
  const runsOn = runsOnOf(r)
  say(CONSENT[consentKeyOf(runsOn)])
  if (!r.consent) {
    if (!ask) throw new Error('nothing was created: say yes to that with --yes')
    r.consent = /^y(es)?$/i.test((await ask(`Create ${r.name}${plan.notSignedIn ? ' (start after you sign in)' : ''}? (y/N) `)).trim())
    if (!r.consent) throw new Error('nothing was created')
  }
  return r
}
