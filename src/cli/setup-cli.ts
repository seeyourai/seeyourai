// `seeyourai setup`: the setup page's steps at a terminal, with the same code. What
// is done is read off the machine. Nobody there = it says what is missing.

import { MIN_CONTEXT, type OllamaModel } from '../commands/bot-provider.ts'
import type { ClaudeLogin } from '../commands/claude-login.ts'
import type { MachineCheck } from '../commands/machine-check.ts'
import { DEFAULT_MODEL, memoryNotes, OLLAMA_DOWNLOAD, ollamaNow, OllamaPull, prepareModel, sameModel, type OllamaDeps } from '../commands/ollama-setup.ts'
import type { DeclaredBrief } from '../lib/bot/bot-roster.ts'
import { SIGN_IN_LINE } from '../lib/claude/sign-in.ts'
import { BrainFolderError, describeBrainFolder, setBrainFolder } from '../lib/core/brain-folder.ts'

export interface SetupCliIO {
  /** Rejects when they leave. */
  ask: (question: string) => Promise<string>
  say: (line: string) => void
  /** Over itself, until the next line. */
  progress: (line: string) => void
}

export interface SetupCliDeps {
  needs: () => Promise<MachineCheck[]>
  login: Pick<ClaudeLogin, 'status' | 'keychainNote'>
  /** `claude auth login` in the person's own terminal. */
  signIn: () => Promise<void>
  bots: () => Promise<DeclaredBrief[]>
  brain?: { home: string; env?: Record<string, string | undefined>; userHome?: string; clone?: (repo: string, dir: string) => Promise<boolean> }
  ollama?: OllamaDeps
  pull?: OllamaPull
  sleep?: (ms: number) => Promise<void>
}

/** The sign-in as the dashboard sees it, where an SSH session sees none. */
export async function throughSsh(login: Pick<ClaudeLogin, 'status' | 'keychainNote'>, dashboard: () => Promise<MachineCheck[] | null>): ReturnType<ClaudeLogin['status']> {
  const here = await login.status()
  if (here.loggedIn === true || !here.installed || login.keychainNote() === null) return here
  const theirs = (await dashboard().catch(() => null))?.find(c => c.id === 'login')
  return theirs?.state === 'ok' ? { ...here, loggedIn: true } : here
}

const yes = (v: string) => /^y(es)?$/i.test(v.trim())
const fixLines = (c: MachineCheck) => [`${c.label}: ${c.detail}`, ...(c.fix ? [`  ${c.fix.text}`, ...(c.fix.command ? [`    ${c.fix.command}`] : [])] : [])]

/** What is not done yet; empty = set up. */
export async function missing(d: SetupCliDeps): Promise<string[]> {
  const out = (await d.needs()).flatMap(fixLines)
  const bots = await d.bots()
  // Only bots that run on Ollama need no login.
  if ((!bots.length || bots.some(b => b.provider !== 'ollama')) && (await d.login.status()).loggedIn !== true) out.push(`Claude: not signed in. To sign in, ${SIGN_IN_LINE}. Or run agents on Ollama.`)
  if (!bots.length) out.push('Agents: none yet.')
  return out
}

/** What decides how the bot is made: flags for `seeyourai bot new`. null = they have one, and want no other. */
export async function setupSteps(d: SetupCliDeps, io: SetupCliIO): Promise<string[] | null> {
  const { ask, say } = io
  const needs = await d.needs()
  if (needs.length) throw new Error(`first, on this machine:\n${needs.flatMap(fixLines).map(l => `  ${l}`).join('\n')}\nThen run this again.`)

  const bots = await d.bots()
  if (bots.length) {
    say(`Set up here: ${bots.map(b => `${b.name} (${b.provider === 'ollama' ? 'Ollama' : 'Claude'}, ${b.running ? 'running' : 'stopped'})`).join(', ')}`)
    if (!yes(await ask('Make another agent? (y/N) '))) return null
  } else if (d.brain) {
    await brainStep(d.brain, io)
  }

  const signedIn = (await d.login.status()).loggedIn === true
  say('How should your agents think?')
  say(`  1) Claude${signedIn ? ', signed in' : ': log in'}  (Enter)`)
  say('  2) A model on this machine, with Ollama (experimental)')
  let on: 'claude' | 'ollama' | undefined
  while (!on) on = ({ '': 'claude', 1: 'claude', 2: 'ollama' } as const)[(await ask('Which one? (1 or 2) ')).trim()]
  if (on === 'claude') {
    if (!signedIn) await signIn(d, say)
    return ['--provider', 'claude']
  }
  return ollamaSteps(d, io)
}

async function brainStep(b: NonNullable<SetupCliDeps['brain']>, { ask, say }: SetupCliIO): Promise<void> {
  const info = describeBrainFolder(b.home, b.env, b.userHome)
  if (info.source !== 'default') return
  say('Where should your brain live?')
  say(`  1) ${info.path}  (Enter)`)
  say('  2) A different folder')
  say('  3) Clone an existing brain git repository')
  for (;;) {
    let pick: 'default' | 'folder' | 'clone' | undefined
    while (!pick) pick = ({ '': 'default', 1: 'default', 2: 'folder', 3: 'clone' } as const)[(await ask('Which one? (1, 2 or 3) ')).trim()]
    try {
      const saved = pick === 'default'
        ? await setBrainFolder(b.home, info.path, { create: true, env: b.env, userHome: b.userHome })
        : pick === 'folder'
          ? await setBrainFolder(b.home, (await ask('Folder path? ')).trim(), { create: true, env: b.env, userHome: b.userHome })
          : await (async () => {
              const repo = (await ask('Repository URL? ')).trim()
              const folder = (await ask(`Into folder? (Enter: ${info.path}) `)).trim() || info.path
              return setBrainFolder(b.home, folder, { repo, clone: b.clone, env: b.env, userHome: b.userHome })
            })()
      say(`Brain folder: ${saved.path}`)
      return
    } catch (e) {
      say(e instanceof BrainFolderError ? e.message : e instanceof Error ? e.message : String(e))
    }
  }
}

async function signIn(d: SetupCliDeps, say: (l: string) => void): Promise<void> {
  const note = d.login.keychainNote()
  if (note) say(`warning: ${note.replace('This dashboard was', 'This terminal was')}`)
  say('Claude Code\'s own sign-in:')
  await d.signIn()
  const { loggedIn } = await d.login.status()
  if (loggedIn !== true) throw new Error(loggedIn === false ? 'Claude Code says it is not logged in. Run this again to try again.' : 'Claude Code does not say whether it is logged in. See: claude auth status')
  say('Signed in.')
}

async function ollamaSteps(d: SetupCliDeps, io: SetupCliIO): Promise<string[]> {
  const { ask, say, progress } = io
  const o = await ollamaNow(d.ollama)
  if (!o.running) throw new Error(`${o.reason ?? 'Ollama does not answer'}\n  Not installed? ${OLLAMA_DOWNLOAD}\n  Installed? Start it (the Ollama app, or: ollama serve), then run this again.`)
  say(`Ollama${o.version ? ` ${o.version}` : ''} is running.`)
  say('Experimental: a small model often fails at using tools. Good for a look, not for real jobs.')
  for (const m of await memoryNotes((await d.bots()).filter(b => b.running).length, d.ollama)) say(`warning: ${m}`)

  const local = o.models.filter(m => !m.cloud && m.tools !== false)
  const names = [...(local.some(m => sameModel(m.name, DEFAULT_MODEL.name)) ? [] : [DEFAULT_MODEL.name]), ...local.map(m => m.name)]
  const first = Math.max(0, names.findIndex(n => sameModel(n, DEFAULT_MODEL.name)))
  names.forEach((n, i) => say(`  ${i + 1}) ${n}${local.some(m => m.name === n) ? '' : ` (${DEFAULT_MODEL.what})`}${i === first ? '  (Enter)' : ''}`))
  for (;;) {
    const said = (await ask('Which one? (a number, or the name of another model) ')).trim()
    const model = said === '' ? names[first]! : /^\d+$/.test(said) ? names[Number(said) - 1] : said
    if (!model) continue
    const pull = d.pull ?? new OllamaPull(d.ollama)
    const r = await pull.start(model)
    if (r.refused) { say(r.refused); continue }
    while (pull.state().state === 'running') {
      const v = pull.state()
      progress(`${v.step ?? ''}${v.total ? ` ${Math.round(((v.done ?? 0) / v.total) * 100)}% of ${(v.total / 1e9).toFixed(1)} GB` : ''}`)
      await (d.sleep ?? ((ms: number) => new Promise<void>(done => setTimeout(done, ms))))(500)
    }
    const v = pull.state()
    if (v.state !== 'done') { say(`${model}: ${v.detail ?? 'not downloaded'}`); continue }
    const p = await prepareModel(model, d.ollama).catch((e: Error) => e)
    if (p instanceof Error) { say(p.message); continue }
    say(p.did)
    const m = (await ollamaNow(d.ollama)).models.find(x => sameModel(x.name, p.model))
    const small = isSmall(m)
    return ['--provider', 'ollama', '--model', p.model, '--context', String(p.context || MIN_CONTEXT), '--replies', small ? 'text' : 'fallback', ...(small ? ['--no-thinking'] : []), '--no-remote-control']
  }
}

/** Small enough to answer in plain text, and not to think first (docs/OLLAMA.md). */
export const isSmall = (m: Pick<OllamaModel, 'size'> | undefined): boolean => (m?.size ?? 0) < 4e9
