// `seeyourai bot add <name> --provider ollama`: a bot that works on its first run.
// Everything is checked before anything is written, by the checks launch runs.
// Operator guide: docs/OLLAMA.md.

import { typesMessages } from '../lib/core/typed-delivery.ts'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { declaredBotDir } from '../lib/core/declared.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { onEnd } from '../lib/core/on-end.ts'
import { hideCredentials } from '../lib/core/hide-credentials.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { compiledBinary } from '../lib/core/assets.ts'
import { linkedPart, linkedSays } from '../lib/core/linked-path.ts'
import { INSTRUCTIONS_FILE, instructionsFileIn } from '../brain/instructions-file.ts'
import { DEFAULT_OLLAMA_URL, providerUrl } from '../harness/index.ts'
import { attachmentsRule, DEFAULT_REPLIES, launchRefusal, REPLIES, suggestProviderCmd, THINKING_OFF, webServerSpec, type Replies } from '../agent-settings/index.ts'
import { listModels, MIN_CONTEXT, type OllamaModel } from '../ai-setup/index.ts'
import { assertNewBot, renderBotEnvScaffold, type BotEnvScaffoldOpts } from '../agents/index.ts'
import { isChannelServerSpec, type McpServerSpec, mergeMcpServer } from '../channels/index.ts'

export interface AddOllamaOpts extends BotEnvScaffoldOpts {
  model?: string
  context?: string
  url?: string
  /** undefined = ask, or 'tool' when nobody can be asked. */
  replies?: string
  /** Turn the model's thinking off (docs/OLLAMA.md). */
  noThinking?: boolean
  /** Written as AGENTS.md unless the folder has an AGENTS.md or a CLAUDE.md. */
  agentsMd?: string
  /** Starter files written with it (template), never over a file that is there. */
  files?: Record<string, string>
}

export interface AddOllamaDeps {
  botsDir: string
  seeyouraiHome: string
  /** This harness; `opts.harness` wins. */
  harnessDir: string
  /** Asks the person at the terminal; absent = nobody is there. Rejects when they leave. */
  ask?: (question: string) => Promise<string>
  say: (line: string) => void
  /** The owner took a removed bot's ID on purpose (`bot new --reuse-retired-id`). */
  reuseRetired?: boolean
  clone: (repo: string, dir: string) => Promise<boolean>
}

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)

function describe(m: OllamaModel): string {
  const bits = [
    m.size && !m.cloud ? gb(m.size) : '',
    m.numCtx ? `context ${m.numCtx}` : m.numCtx === null ? 'no context set' : '',
    m.tools === false ? 'cannot use tools' : '',
    m.cloud ? 'runs on Ollama\'s servers' : '',
  ].filter(Boolean)
  return bits.length ? `${m.name}  (${bits.join(', ')})` : m.name
}

const GET_ONE = 'Get one that can use tools (https://ollama.com/search?c=tools):  ollama pull <model>'

/** How to make a copy of a model with room for Claude Code in it. */
const withContext = (model: string, from: number) =>
  `printf 'FROM ${model}\\nPARAMETER num_ctx ${from}\\n' > /tmp/Modelfile && ollama create <new-name> -f /tmp/Modelfile`

export async function chooseModel(models: OllamaModel[], url: string, wanted: string | undefined, ask: AddOllamaDeps['ask'], say: AddOllamaDeps['say']): Promise<OllamaModel> {
  if (!models.length) throw new Error(`Ollama at ${url} has no models. ${GET_ONE}`)
  const list = models.map(m => `  ${describe(m)}`).join('\n')
  let m: OllamaModel | undefined
  if (wanted !== undefined) {
    m = models.find(x => x.name === wanted) ?? models.find(x => x.name === `${wanted}:latest`)
    if (!m) throw new Error(`Ollama at ${url} has no model '${wanted}'. Installed:\n${list}`)
  } else {
    if (!ask) throw new Error(`say which model: --model NAME. Installed at ${url}:\n${list}`)
    say(`Models installed at ${url}:`)
    models.forEach((x, i) => say(`  ${i + 1}) ${describe(x)}`))
    while (!m) {
      const a = (await ask('Which one? (number or name) ')).trim()
      m = /^\d+$/.test(a) ? models[Number(a) - 1] : models.find(x => x.name === a || x.name === `${a}:latest`)
      if (!m) say(a ? `'${a}' is not in the list.` : 'There is no default. Ctrl-C to stop; nothing is created.')
    }
  }
  if (m.tools === false) throw new Error(`${m.name} cannot use tools, so an agent on it could neither work nor reply. ${GET_ONE}`)
  return m
}

export async function chooseReplies(ask: NonNullable<AddOllamaDeps['ask']>, say: AddOllamaDeps['say']): Promise<Replies> {
  say('How should it answer the chat?')
  say('  1) With its reply tool. Small models forget it, or call it over and over.')
  say('  2) With its reply tool; when it forgets, its final text is posted. (The default.)')
  say('  3) Text replies: no reply tool, the final text of each turn is posted. Steadiest with small models; no pictures or reactions.')
  say('With 2 and 3, what it wrote last, also about files or tool output, reaches everyone who can open the chat.')
  for (;;) {
    const a = (await ask('Which one? (1, 2 or 3; Enter for 2) ')).trim()
    const r = a ? REPLIES[Number(a) - 1] : DEFAULT_REPLIES
    if (r) return r
  }
}

/** Returns where it was declared and where it lives. Throws, with nothing left behind, when it would not work. */
export async function addOllamaBot(name: string, o: AddOllamaOpts, d: AddOllamaDeps): Promise<{ envPath: string; botDir: string }> {
  const envPath = await assertNewBot(d.botsDir, name, { reuseRetired: d.reuseRetired })
  const wantedReplies = REPLIES.find(r => r === o.replies)
  if (o.replies !== undefined && !wantedReplies) throw new Error(`--replies is ${REPLIES.join(', ')}, not '${o.replies}'`)
  const endpoint = providerUrl({ BOT_PROVIDER_URL: o.url ?? '' })
  if (endpoint.error) throw new Error(endpoint.error)
  const harnessDir = o.harness ? resolve(expandTilde(o.harness)) : d.harnessDir
  // A binary types with itself (`internal inject`) and runs its own web channel.
  if (!compiledBinary() && (!typesMessages(harnessDir) || !existsSync(join(harnessDir, 'channels', 'web', 'server.ts')))) {
    throw new Error(`${harnessDir} is not a seeyourai checkout that can type web messages into a session (too old?)`)
  }

  const list = await listModels(endpoint.url)
  if (!list.ok) throw new Error(`${list.reason}. Start it (the Ollama app, or: ollama serve), or name another one with --ollama-url; https://ollama.com/download has it`)
  const model = await chooseModel(list.models, endpoint.url, o.model, d.ask, d.say)

  const context = o.context ?? (model.numCtx ? String(model.numCtx) : undefined)
  if (context === undefined) {
    const no = model.numCtx === null ? 'sets no context size, so Ollama would use its own default, which is usually far too small' : 'did not say what its context size is'
    throw new Error(`${model.name} ${no}. Make a copy with one, then use that:\n  ${withContext(model.name, MIN_CONTEXT)}\nOr, if the server sets it (OLLAMA_CONTEXT_LENGTH), pass it: --context N`)
  }
  const warn = (s: string) => d.say(`warning: ${s}`)
  const n = Number(context)
  if (n < MIN_CONTEXT) warn(`a context of ${n} is small for Claude Code; at least ${MIN_CONTEXT} works better:\n  ${withContext(model.name, MIN_CONTEXT)}`)
  if (model.numCtx && n > model.numCtx) warn(`${model.name} is made with a context of ${model.numCtx}; with ${n} declared, what does not fit is cut off silently`)
  if (model.cloud) warn(`${model.name} runs on Ollama's servers: what this agent reads leaves this machine`)

  const replies: Replies = wantedReplies ?? (d.ask ? await chooseReplies(d.ask, d.say) : DEFAULT_REPLIES)

  const dir = o.dir && !o.dir.startsWith('~') ? resolve(o.dir) : o.dir
  let env = renderBotEnvScaffold(name, { id: o.id, repo: o.repo, dir, gitSync: o.gitSync, harness: o.harness && harnessDir })
  const cmd = suggestProviderCmd(parseEnvFile(env).BOT_CMD ?? 'claude', false, replies, attachmentsRule(d.seeyouraiHome, name))
  if (!cmd) throw new Error('no launch command for this agent') // the scaffold's is a plain claude command
  const keys: Record<string, string> = {
    BOT_CMD: o.noThinking ? `${THINKING_OFF} ${cmd}` : cmd,
    BOT_PROVIDER: 'ollama',
    ...(endpoint.url === DEFAULT_OLLAMA_URL ? {} : { BOT_PROVIDER_URL: endpoint.url }),
    BOT_PROVIDER_MODEL: model.name,
    BOT_PROVIDER_CONTEXT: context,
    // Written either way: without the line a bot gets the fallback.
    BOT_PROVIDER_REPLY_FALLBACK: replies === 'tool' ? '0' : '1',
  }
  for (const [k, v] of Object.entries(keys)) {
    if (/[\x00-\x1f\x7f]/.test(v)) throw new Error(`${k} must be a single line`)
    env = setLiveEnvLine(env, k, v)
  }
  const raw = parseEnvFile(env)
  if (Object.entries(keys).some(([k, v]) => raw[k] !== v)) throw new Error('one of these values cannot be written to a .env')

  const botDir = declaredBotDir(d.seeyouraiHome, name, raw)
  if (o.agentsMd !== undefined) assertWritable(raw, { BOT_DIR: dir, BOT_REPO: o.repo })
  await placeBot({
    botDir, envPath, env, repo: o.repo, agentsMd: o.agentsMd, files: o.files, say: d.say, clone: d.clone,
    check: folder => {
      const why = launchRefusal(raw, { envPath, bot: name, seeyouraiHome: d.seeyouraiHome, harnessDir }, folder)
      if (why) throw new Error(`an agent like this would not launch: ${why}`)
      const mcp = mcpWith(join(folder, '.mcp.json'), [['web', webServerSpec(harnessDir)]], true)
      return { ...mcp, said: mcp.before === null ? 'created' : 'added the web server to' }
    },
  })
  return { envPath, botDir }
}

/** Values the scaffold wrote as they are must read back as they are. */
export function assertWritable(raw: Record<string, string>, want: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(want)) if (v !== undefined && raw[k] !== v) throw new Error(`${k} cannot be written to a .env: ${hideCredentials(JSON.stringify(v))}`)
}

export interface PlaceBotOpts {
  botDir: string
  envPath: string
  env: string
  repo?: string
  /** Written as AGENTS.md unless the folder has an AGENTS.md or a CLAUDE.md. */
  agentsMd?: string
  /** Starter files, written only when AGENTS.md is (a folder with its own instructions is left alone), and only where nothing is. */
  files?: Record<string, string>
  say: (line: string) => void
  clone: (repo: string, dir: string) => Promise<boolean>
  /** Throws when a bot in this folder would not work; else the .mcp.json it needs. */
  check: (folder: string) => { json: string; changed: boolean; before: string | null; said: string }
}

/** The folder and the declaration, all or nothing. A fresh clone is kept aside until it has passed. */
export async function placeBot(o: PlaceBotOpts): Promise<void> {
  const { botDir, envPath } = o
  const exists = existsSync(botDir)
  if (exists && !statSync(botDir).isDirectory()) throw new Error(`${botDir} is not a folder`)
  let aside: string | undefined
  const made: string[] = []
  let placed = false
  let mcpBefore: string | null | undefined
  let wroteAgentsMd = false
  const wroteFiles: string[] = []
  let forget = () => {}
  try {
    if (!exists && o.repo) {
      o.check(botDir) // what can be known before a clone
      mkdirNoting(dirname(botDir), made)
      const tmp = (aside = mkdtempSync(`${botDir}.syai-new-`))
      forget = onEnd(() => {
        dropFolder(tmp)
        dropEmpty(made)
      })
      o.say(`cloning ${hideCredentials(o.repo)} -> ${botDir}`)
      if (!(await o.clone(o.repo, aside))) throw new Error('clone failed')
    }
    const mcp = o.check(aside ?? botDir)
    if (aside) {
      if (existsSync(botDir)) throw new Error(`${botDir} appeared in the meantime`)
      renameSync(aside, botDir)
      aside = undefined
      placed = true
    } else mkdirNoting(botDir, made)
    if (o.agentsMd !== undefined && !instructionsFileIn(botDir)) {
      writeFileSync(join(botDir, INSTRUCTIONS_FILE), o.agentsMd, { flag: 'wx' })
      wroteAgentsMd = true
      const links = new Set<string>()
      for (const [rel, text] of Object.entries(o.files ?? {})) {
        const linked = linkedPart(botDir, rel)
        if (linked) {
          if (!links.has(linked)) o.say(`${linkedSays(linked)}. Nothing was written there`)
          links.add(linked)
          continue
        }
        const f = join(botDir, rel)
        if (existsSync(f)) continue
        mkdirSync(dirname(f), { recursive: true })
        writeFileSync(f, text, { flag: 'wx' })
        wroteFiles.push(f)
      }
    }
    const mcpFile = join(botDir, '.mcp.json')
    if (mcp.changed) {
      writeFileSync(mcpFile, mcp.json)
      mcpBefore = mcp.before
    }
    mkdirSync(dirname(envPath), { recursive: true })
    writeFileSync(envPath, o.env, { flag: 'wx', mode: 0o600 })
    if (mcp.changed) o.say(`${mcp.said} ${mcpFile}`)
  } catch (e) {
    if (aside) rmSync(aside, { recursive: true, force: true })
    if (placed) rmSync(botDir, { recursive: true, force: true })
    else {
      if (mcpBefore === null) rmSync(join(botDir, '.mcp.json'), { force: true })
      else if (mcpBefore !== undefined) writeFileSync(join(botDir, '.mcp.json'), mcpBefore)
      if (wroteAgentsMd) rmSync(join(botDir, INSTRUCTIONS_FILE), { force: true })
      for (const f of wroteFiles) rmSync(f, { force: true })
      for (const f of wroteFiles) try { rmdirSync(dirname(f)) } catch { /* not empty */ }
    }
    dropEmpty(made)
    throw e
  } finally {
    forget()
  }
}

/** A git that was just killed may still be writing into it. */
function dropFolder(dir: string): void {
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      if (!existsSync(dir)) return
    } catch { /* again */ }
    Bun.sleepSync(50)
  }
}

function dropEmpty(made: string[]): void {
  for (const p of [...made].reverse()) try { rmdirSync(p) } catch { /* not empty: not only ours */ }
}

/** Anything at that path, a dangling symlink included. */
/** mkdir -p, noting what it made, outermost first. */
function mkdirNoting(dir: string, made: string[]): void {
  if (existsSync(dir)) return
  mkdirNoting(dirname(dir), made)
  mkdirSync(dir)
  made.push(dir)
}

/** The bot folder's .mcp.json with these servers in it. Its own server of that name wins,
 *  unless it is a seeyourai channel of some checkout: then it becomes this one's. A file
 *  that is not plainly an MCP config is refused. */
export function mcpWith(file: string, servers: [string, McpServerSpec][], replaceStale = false): { json: string; changed: boolean; before: string | null } {
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${file} is a symlink; replace it with a file first`)
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null
  let have: Record<string, unknown> = {}
  if (before !== null) {
    let v: unknown
    try {
      v = JSON.parse(before)
    } catch {
      throw new Error(`${file} is not valid JSON; fix it first`)
    }
    const obj = (x: unknown) => Boolean(x) && typeof x === 'object' && !Array.isArray(x)
    const s = obj(v) ? (v as { mcpServers?: unknown }).mcpServers : null
    if (!obj(v) || (s !== undefined && !obj(s))) throw new Error(`${file} is not an MCP config; fix it first`)
    have = (s as Record<string, unknown> | undefined) ?? {}
  }
  let json = before
  let changed = false
  for (const [name, spec] of servers) {
    const own = have[name] as { args?: unknown } | undefined
    if (own && !(replaceStale && isChannelServerSpec(own, name))) continue
    const m = mergeMcpServer(json, name, spec)
    json = m.json
    changed ||= m.changed
  }
  return { json: json ?? '', changed, before }
}
