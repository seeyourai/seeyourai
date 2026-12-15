#!/usr/bin/env node
// The Telegram upgrade contract: does a newer OpenClaw still fit this host?
//
//   node scripts/check-telegram-contract.mjs                          # vendor/telegram + the installed openclaw
//   node scripts/check-telegram-contract.mjs --source <checkout>      # a newer tag's source (git clone --depth 1 --branch vX)
//   node scripts/check-telegram-contract.mjs --source <checkout> --version X   # ... and npm openclaw@X (needs npm + network)
//
// It reads files; it does not run the plugin. Exit 0 = every check passed, 1 = something moved.
// If it passes for a new tag: re-vendor (scripts/vendor-telegram.mjs --write), bump openclaw in
// package.json, npm install, npm test.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closure, diffAgainst, ENTRIES, PLUGIN_PATH, VENDOR_DIR } from './vendor-telegram.mjs'

// ---- what we rely on -------------------------------------------------------------------

/** Exports the host imports from the plugin's files (host/telegram/*.mjs). */
const HOST_IMPORTS = {
  'channel-plugin-api.ts': ['telegramPlugin'],
  'runtime-setter-api.ts': ['setTelegramRuntime'],
  'src/bot.ts': ['createTelegramBot'],
  'src/bot-processing-outcome.ts': ['runWithTelegramUpdateProcessingFrame'],
  'src/telegram-ingress-worker.runtime.ts': ['runTelegramIngressWorkerRuntime'],
}

/** Functions our shims replace (host/shims). The plugin must still import them from these modules. */
const SHIMMED = {
  undici: { modules: ['undici', 'undici/index.js'], name: 'fetch' },
  media: { modules: ['openclaw/plugin-sdk/media-runtime'], name: 'saveRemoteMedia' },
  commands: { modules: ['openclaw/plugin-sdk/plugin-command-runtime'], name: 'createPluginCommandRuntime' },
}

/** Runtime calls our host provides (host/telegram/runtime.mjs, host/telegram/host.mjs). */
const RUNTIME_PROVIDED = new Set([
  'logging.shouldLogVerbose',
  'logging.getChildLogger',
  'state.resolveStateDir',
  'state.openKeyedStore',
  'state.openKeyedStoreV2',
  'state.openSyncKeyedStore',
  'channel.inbound.ingress.createResolver',
  'channel.inbound.buildContext',
  // Passed straight to createTelegramBot by the host (OpenClaw's monitor reads it from the runtime).
  'channel.reply.dispatchReplyFromConfig',
])

/** Runtime calls the plugin makes only on paths the host never takes. Listed so they are not flagged. */
const RUNTIME_NOT_ON_OUR_PATH = new Map([
  ['state.openChannelIngressQueue', "OpenClaw's SQLite update spool; the host owns intake"],
  ['config.replaceConfigFile', 'logout from the OpenClaw CLI'],
  ['mediaUnderstanding.describeImageFileWithModel', 'sticker vision (an OpenClaw model call)'],
])

/** The in-process long poll: messages the plugin's loop sends and the commands it accepts. */
const WORKER_PROTOCOL = ['type: "updates"', 'requestId', 'type: "poll-error"', '"spool-ack"', '"stop"', 'pollTimeoutSeconds', 'getUpdates']

/** Fields the host reads from the context the plugin builds (dispatchReplyFromConfig in host/telegram/host.mjs). */
const CONTEXT_FIELDS = ['conversation', 'sender', 'messageId', 'timestamp', 'bodyForAgent', 'media', 'threadId']

/** Config keys the host sets. They must still mean something to the plugin. */
const CONFIG_KEYS = ['dmPolicy', 'allowFrom', 'groupPolicy', 'groupAllowFrom', 'groups', 'requireMention', 'debounceMs', 'nativeSkills']

/** Plugin object members the host calls. */
const PLUGIN_MEMBERS = ['outbound', 'sendText']

// ---- helpers -----------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version') out.version = argv[++i]
    else if (argv[i] === '--source') out.source = argv[++i]
    else if (argv[i] === '--dir') out.dir = argv[++i]
    else throw new Error(`unknown argument ${argv[i]}`)
  }
  return out
}

function fetchOpenclaw(version) {
  const dir = mkdtempSync(join(tmpdir(), 'openclaw-contract-'))
  const into = join(dir, 'node_modules', 'openclaw')
  mkdirSync(into, { recursive: true })
  const tgz = execFileSync('npm', ['pack', `openclaw@${version}`, '--silent', '--pack-destination', dir], { encoding: 'utf8' }).trim().split('\n').pop()
  execFileSync('tar', ['xzf', join(dir, tgz), '-C', into, '--strip-components', '1'])
  return dir
}

/** Names a built SDK module exports. */
function moduleExports(openclawDir, subpath) {
  const pkg = JSON.parse(readFileSync(join(openclawDir, 'package.json'), 'utf8'))
  const entry = pkg.exports?.[`./${subpath.replace(/^openclaw\//, '')}`]
  const rel = typeof entry === 'string' ? entry : (entry?.import ?? entry?.default)
  if (!rel) return null
  const text = readFileSync(join(openclawDir, rel), 'utf8')
  const names = new Set()
  for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim()
      if (name) names.add(name)
    }
  }
  for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1])
  return names
}

/** Runtime member paths the plugin calls: getTelegramRuntime().a.b(…), runtime.state.x(…), pluginChannelRuntime.a.b. */
function runtimeCalls(text) {
  const calls = new Set()
  const path = '((?:[A-Za-z_$][\\w$]*\\??\\.)*[A-Za-z_$][\\w$]*)'
  for (const m of text.matchAll(new RegExp(`getTelegramRuntime\\(\\)\\??\\.${path}`, 'g'))) calls.add(m[1].replace(/\?/g, ''))
  for (const m of text.matchAll(new RegExp(`\\b(?:params\\.)?runtime\\??\\.(state\\??\\.[A-Za-z_$][\\w$]*)`, 'g'))) calls.add(m[1].replace(/\?/g, ''))
  for (const m of text.matchAll(new RegExp(`pluginChannelRuntime\\??\\.${path}`, 'g'))) calls.add(`channel.${m[1].replace(/\?/g, '')}`)
  // Trim to the call, not a following property (e.g. state.openKeyedStore<T>).
  return new Set([...calls].map(c => c.replace(/<.*$/, '')))
}

// ---- checking ----------------------------------------------------------------------------

export function checkTelegramContract({ pluginDir, openclawDir }) {
  const problems = []
  const notes = []
  const { files, sdk, packages, unresolved } = closure(pluginDir)
  for (const u of unresolved) problems.push(`unresolved import ${u}`)
  const read = f => readFileSync(join(pluginDir, f), 'utf8')
  const all = files.map(read).join('\n')
  notes.push(`${files.length} files in the closure, ${sdk.size} plugin-sdk modules, openclaw ${JSON.parse(readFileSync(join(openclawDir, 'package.json'), 'utf8')).version}`)

  // 1. what re-vendoring would change
  if (pluginDir !== VENDOR_DIR.replace(/\/$/, '')) {
    const { added, removed, changed } = diffAgainst(pluginDir, files)
    notes.push(`against vendor/telegram: ${added.length} added, ${removed.length} removed, ${changed.length} changed`)
  }

  // 2. the entry points and the exports the host imports
  for (const [file, names] of Object.entries(HOST_IMPORTS)) {
    if (!existsSync(join(pluginDir, file))) {
      problems.push(`${file} is gone`)
      continue
    }
    const text = read(file)
    for (const n of names) if (!new RegExp(`export[^;]*\\b${n}\\b`).test(text)) problems.push(`${file} no longer exports ${n}`)
  }
  for (const f of Object.keys(ENTRIES)) if (!HOST_IMPORTS[f]) problems.push(`entry ${f} has no listed host import`)

  // 3. every SDK name the plugin imports exists in this openclaw
  let count = 0
  for (const [subpath, names] of sdk) {
    const exported = moduleExports(openclawDir, subpath)
    if (!exported) {
      problems.push(`${subpath} is not an openclaw export`)
      continue
    }
    for (const n of names) {
      count++
      if (!exported.has(n)) problems.push(`${subpath} no longer exports ${n}`)
    }
  }
  notes.push(`${count} SDK names checked`)

  // 4. the functions our shims replace are still imported from where we replace them
  for (const [label, { modules, name }] of Object.entries(SHIMMED)) {
    const imported = modules.some(mod => (sdk.get(mod)?.has(name) ?? false) || new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*["']${mod}["']`).test(all))
    if (!imported) problems.push(`the plugin no longer imports ${name} from ${modules.join(' or ')} (${label}); our shim would silently stop applying`)
  }

  // 5. runtime calls: anything new needs a host implementation
  const calls = runtimeCalls(all)
  const unknown = [...calls].filter(c => !RUNTIME_PROVIDED.has(c) && !RUNTIME_NOT_ON_OUR_PATH.has(c))
  for (const c of unknown) problems.push(`the plugin now calls runtime ${c}, which our host does not provide`)
  notes.push(`${calls.size} runtime calls: ${[...calls].filter(c => RUNTIME_PROVIDED.has(c)).length} provided, ${[...calls].filter(c => RUNTIME_NOT_ON_OUR_PATH.has(c)).length} not on our path, ${unknown.length} new`)

  // 6. the in-process long poll still speaks the same protocol
  const worker = read('src/telegram-ingress-worker.runtime.ts')
  for (const s of WORKER_PROTOCOL) if (!worker.includes(s)) problems.push(`the getUpdates loop no longer has ${s}`)
  if (!/timeout:\s*pollingConfirmed\s*\?\s*pollTimeoutSeconds\s*:\s*0/.test(worker)) problems.push('the getUpdates timeout rule changed; check that it still long-polls')

  // 7. the context fields, config keys and plugin members we use
  for (const f of CONTEXT_FIELDS) if (!new RegExp(`\\b${f}\\b`).test(all)) problems.push(`the inbound context no longer has ${f}`)
  for (const k of CONFIG_KEYS) if (!new RegExp(`\\b${k}\\b`).test(all)) problems.push(`config key ${k} is no longer read by the plugin`)
  for (const m of PLUGIN_MEMBERS) if (!new RegExp(`\\b${m}\\b`).test(read('src/channel.ts') + read('src/outbound-adapter.ts'))) problems.push(`plugin member ${m} not found`)

  // 8. the npm packages the plugin imports are pinned in our package.json at its versions
  const ours = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).dependencies
  const upstreamPkg = join(pluginDir, 'package.json')
  const theirs = existsSync(upstreamPkg) ? JSON.parse(readFileSync(upstreamPkg, 'utf8')).dependencies : null
  for (const p of packages) {
    if (!ours[p]) problems.push(`the plugin imports ${p}, which package.json does not pin`)
    else if (theirs?.[p] && theirs[p] !== ours[p]) problems.push(`${p}: the plugin wants ${theirs[p]}, package.json pins ${ours[p]}`)
  }

  // 9. Node can load every file with its own TypeScript transform
  for (const f of files) {
    try {
      stripTypeScriptTypes(read(f), { mode: 'transform' })
    } catch (e) {
      problems.push(`${f}: Node's TypeScript transform fails: ${e.message.split('\n')[0]}`)
    }
  }
  return { problems, notes }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.removeAllListeners('warning')
  const args = parseArgs(process.argv.slice(2))
  const pluginDir = args.source ? join(args.source, PLUGIN_PATH) : VENDOR_DIR.replace(/\/$/, '')
  const root = args.dir ?? (args.version ? fetchOpenclaw(args.version) : new URL('..', import.meta.url).pathname)
  const { problems, notes } = checkTelegramContract({ pluginDir, openclawDir: join(root, 'node_modules', 'openclaw') })
  for (const n of notes) console.log(`- ${n}`)
  if (problems.length) {
    console.log(`\nFAIL: ${problems.length} problem(s)`)
    for (const p of problems) console.log(`  ✗ ${p}`)
    process.exit(1)
  }
  console.log('\nOK: everything the Telegram host relies on is still there')
}
