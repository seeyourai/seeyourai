#!/usr/bin/env node
// The upgrade contract: does a newer OpenClaw still have everything this host relies on?
//
//   node scripts/check-upgrade-contract.mjs                 # the installed (pinned) packages
//   node scripts/check-upgrade-contract.mjs --version X     # download openclaw@X and @openclaw/googlechat@X (needs npm + network)
//   node scripts/check-upgrade-contract.mjs --dir <path>    # a folder with node_modules/openclaw and node_modules/@openclaw/googlechat
//
// It reads the packages; it does not run them. Exit 0 = every check passed, 1 = something moved.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// ---- what we rely on -------------------------------------------------------------------

/** Plugin entry files and the exports the host imports from them (host/host.mjs). */
const PLUGIN_ENTRY = { 'runtime-api.js': 'setGoogleChatRuntime', 'channel-plugin-api.js': 'googlechatPlugin' }

/** SDK functions we replace (host/shims). The plugin must still import them from these modules. */
const SHIMMED = {
  'openclaw/plugin-sdk/webhook-targets': 'registerWebhookTargetWithPluginRoute',
  'openclaw/plugin-sdk/channel-ingress-runtime': 'createStandardRawEventIngressMonitor',
  'openclaw/plugin-sdk/ssrf-runtime': 'fetchWithSsrFGuard',
}

/** Options the plugin passes to createStandardRawEventIngressMonitor that our replacement reads. */
const INGRESS_OPTIONS = ['inspect:', 'serialize:', 'deserialize:', 'deliver:', 'classifyAdmissionError:', 'createStoppedError:']

/** Runtime calls our host provides (host/runtime.mjs). Any other call the plugin makes is new work. */
const RUNTIME_PROVIDED = new Set([
  'logging.shouldLogVerbose',
  'state.resolveStateDir',
  'channel.commands.shouldComputeCommandAuthorized',
  'channel.commands.shouldHandleTextCommands',
  'channel.commands.isControlCommandMessage',
  'channel.text.hasControlCommand',
  'channel.text.resolveChunkMode',
  'channel.text.chunkMarkdownTextWithMode',
  'channel.inbound.ingress.createResolver',
  'channel.inbound.buildContext',
  'channel.inbound.run',
  'channel.media.saveMediaBuffer',
  // Called by OpenClaw's ingress queue, which our shim replaces; listed so it is not flagged.
  'state.openChannelIngressQueue',
])

/** Fields the host reads from the context the plugin builds (host/host.mjs onTurn). */
const CONTEXT_FIELDS = ['messageId:', 'timestamp:', 'sender:', 'conversation:', 'reply:', 'bodyForAgent', 'media:']

/** Plugin object members the host calls. */
const PLUGIN_MEMBERS = ['gateway.startAccount', 'outbound.sendText', 'outbound.chunker', 'outbound.sanitizeText', 'config.resolveAccount']

// ---- where to look ---------------------------------------------------------------------

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version') out.version = argv[++i]
    else if (argv[i] === '--dir') out.dir = argv[++i]
    else throw new Error(`unknown argument ${argv[i]}`)
  }
  return out
}

function fetchVersion(version) {
  const dir = mkdtempSync(join(tmpdir(), 'openclaw-contract-'))
  const unpack = (spec, into) => {
    mkdirSync(into, { recursive: true })
    const tgz = execFileSync('npm', ['pack', spec, '--silent', '--pack-destination', dir], { encoding: 'utf8' }).trim().split('\n').pop()
    execFileSync('tar', ['xzf', join(dir, tgz), '-C', into, '--strip-components', '1'])
  }
  unpack(`openclaw@${version}`, join(dir, 'node_modules', 'openclaw'))
  unpack(`@openclaw/googlechat@${version}`, join(dir, 'node_modules', '@openclaw', 'googlechat'))
  return dir
}

// ---- reading -----------------------------------------------------------------------------

function pluginSources(pluginDir) {
  const files = []
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(m?js)$/.test(e.name)) files.push(p)
    }
  }
  walk(join(pluginDir, 'dist'))
  return files.map(f => ({ file: f, text: readFileSync(f, 'utf8') }))
}

/** { 'openclaw/plugin-sdk/x': Set(names) } from static imports. */
function sdkImports(sources) {
  const out = {}
  const re = /import\s*\{([^}]*)\}\s*from\s*["'](openclaw\/plugin-sdk\/[^"']+)["']/g
  for (const { text } of sources) {
    for (const m of text.matchAll(re)) {
      const names = m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean)
      out[m[2]] ??= new Set()
      for (const n of names) out[m[2]].add(n)
    }
  }
  return out
}

/** Names a built SDK module exports (it is one `export{...}` list per file). */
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

/** Runtime member paths the plugin calls, e.g. channel.inbound.run. */
function runtimeCalls(sources) {
  const calls = new Set()
  for (const { text } of sources) {
    for (const m of text.matchAll(/\bcore\.((?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*)\s*\(/g)) calls.add(m[1])
    for (const m of text.matchAll(/getGoogleChatRuntime\(\)\.((?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*)\s*\(/g)) calls.add(m[1])
  }
  return calls
}

// ---- checking ----------------------------------------------------------------------------

export function checkContract(root) {
  const openclawDir = join(root, 'node_modules', 'openclaw')
  const pluginDir = join(root, 'node_modules', '@openclaw', 'googlechat')
  const problems = []
  const notes = []
  const version = d => JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).version
  notes.push(`openclaw ${version(openclawDir)}, @openclaw/googlechat ${version(pluginDir)}`)

  const sources = pluginSources(pluginDir)
  const all = sources.map(s => s.text).join('\n')

  // 1. entry files and exports
  const index = readFileSync(join(pluginDir, 'dist', 'index.js'), 'utf8')
  for (const [file, name] of Object.entries(PLUGIN_ENTRY)) {
    if (!existsSync(join(pluginDir, 'dist', file))) problems.push(`plugin entry file dist/${file} is gone`)
    else if (!new RegExp(`\\b${name}\\b`).test(readFileSync(join(pluginDir, 'dist', file), 'utf8'))) problems.push(`dist/${file} no longer exports ${name}`)
    if (!index.includes(`"./${file}"`) || !index.includes(`"${name}"`)) problems.push(`dist/index.js no longer names ./${file} / ${name}`)
  }

  // 2. every SDK name the plugin imports exists in this openclaw
  const imports = sdkImports(sources)
  let count = 0
  for (const [subpath, names] of Object.entries(imports)) {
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
  notes.push(`${count} SDK names from ${Object.keys(imports).length} plugin-sdk modules`)

  // 3. the functions we replace are still imported from where we replace them
  for (const [subpath, name] of Object.entries(SHIMMED)) {
    if (!imports[subpath]?.has(name)) problems.push(`the plugin no longer imports ${name} from ${subpath}; our shim would silently stop applying`)
  }
  for (const key of INGRESS_OPTIONS) if (!all.includes(key)) problems.push(`ingress option ${key.slice(0, -1)} is no longer passed by the plugin`)

  // 4. runtime calls: anything new needs a host implementation
  const calls = runtimeCalls(sources)
  for (const c of calls) if (!RUNTIME_PROVIDED.has(c)) problems.push(`the plugin now calls runtime ${c}(), which our host does not provide`)
  notes.push(`${calls.size} runtime calls, all provided: ${[...calls].every(c => RUNTIME_PROVIDED.has(c))}`)

  // 5. context fields and plugin members we read
  for (const f of CONTEXT_FIELDS) if (!all.includes(f)) problems.push(`the plugin's inbound context no longer has ${f.replace(/:$/, '')}`)
  for (const m of PLUGIN_MEMBERS) {
    const last = m.split('.').pop()
    if (!new RegExp(`\\b${last}\\b`).test(all)) problems.push(`plugin member ${m} not found`)
  }
  return { problems, notes }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2))
  const root = args.dir ?? (args.version ? fetchVersion(args.version) : new URL('..', import.meta.url).pathname)
  const { problems, notes } = checkContract(root)
  for (const n of notes) console.log(`- ${n}`)
  if (problems.length) {
    console.log(`\nFAIL: ${problems.length} problem(s)`)
    for (const p of problems) console.log(`  ✗ ${p}`)
    process.exit(1)
  }
  console.log('\nOK: everything the host relies on is still there')
}
