#!/usr/bin/env node
// Vendor OpenClaw's Telegram plugin from its TypeScript source.
//
//   git clone --depth 1 --branch v<version> https://github.com/openclaw/openclaw.git <checkout>
//   node scripts/vendor-telegram.mjs --source <checkout>            # show what would change
//   node scripts/vendor-telegram.mjs --source <checkout> --write    # replace vendor/telegram
//
// It copies the files the host's entry points need at runtime (their import closure,
// type-only imports left out), unchanged, with OpenClaw's licence, and writes VENDORED.md.
// The plugin ships inside the openclaw npm package as bundled chunks, so it is vendored
// from source rather than installed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'

export const VENDOR_DIR = new URL('../vendor/telegram/', import.meta.url).pathname
export const PLUGIN_PATH = 'extensions/telegram'

/** The files the host imports; everything else comes in through their imports. */
export const ENTRIES = {
  'channel-plugin-api.ts': 'the plugin object: config, outbound sendText (formatting, chunking, Bot API send)',
  'runtime-setter-api.ts': 'setTelegramRuntime: hands the plugin our runtime',
  'src/bot.ts': 'createTelegramBot: the grammy bot and its update handlers',
  'src/bot-processing-outcome.ts': 'runWithTelegramUpdateProcessingFrame: tells the host an update is finished',
  'src/telegram-ingress-worker.runtime.ts': 'runTelegramIngressWorkerRuntime: the getUpdates long poll, run in-process',
}

const IMPORT = /(?:^|[\s;}])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm
const TYPE_ONLY = /^(?:import|export)\s+type\s/

function resolveRelative(fromFile, spec) {
  const p = normalize(join(dirname(fromFile), spec))
  for (const c of [p, p.replace(/\.js$/, '.ts'), `${p}.ts`, join(p, 'index.ts')]) if (existsSync(c) && !c.endsWith('/')) return c
  return null
}

/** The runtime import closure of the entries: { files: [relative paths], sdk: Map(module -> Set(names)), packages: Set }. */
export function closure(pluginDir, entries = Object.keys(ENTRIES)) {
  const seen = new Set()
  const sdk = new Map()
  const packages = new Set()
  const unresolved = []
  const stack = entries.map(e => join(pluginDir, e))
  while (stack.length) {
    const file = stack.pop()
    if (seen.has(file)) continue
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2]
      const lead = m[0].length - m[0].replace(/^[\s;}]+/, '').length
      const stmt = text.slice(m.index + lead, m.index + m[0].length)
      if (TYPE_ONLY.test(stmt)) continue
      if (spec.startsWith('.')) {
        const r = resolveRelative(file, spec)
        if (!r) unresolved.push(`${relative(pluginDir, file)} -> ${spec}`)
        else if (!r.startsWith(pluginDir)) unresolved.push(`${relative(pluginDir, file)} -> ${spec} (outside the plugin)`)
        else stack.push(r)
      } else if (spec.startsWith('openclaw/plugin-sdk/')) {
        if (!sdk.has(spec)) sdk.set(spec, new Set())
        const names = /\{([^}]*)\}/.exec(stmt)?.[1] ?? ''
        for (const part of names.split(',')) {
          const n = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()
          if (n && !/^type\s/.test(part.trim())) sdk.get(spec).add(n)
        }
      } else if (!spec.startsWith('node:')) packages.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0])
    }
  }
  return { files: [...seen].map(f => relative(pluginDir, f)).sort(), sdk, packages, unresolved }
}

const sha = text => createHash('sha256').update(text).digest('hex').slice(0, 12)

function listVendored() {
  const out = []
  const walk = d => {
    if (!existsSync(d)) return
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.ts')) out.push(relative(VENDOR_DIR, p))
    }
  }
  walk(VENDOR_DIR)
  return out.sort()
}

/** What differs between the vendored files and a checkout's closure. */
export function diffAgainst(pluginDir, files) {
  const now = new Set(listVendored())
  const next = new Set(files)
  const changed = files.filter(f => now.has(f) && readFileSync(join(pluginDir, f), 'utf8') !== readFileSync(join(VENDOR_DIR, f), 'utf8'))
  return { added: files.filter(f => !now.has(f)), removed: [...now].filter(f => !next.has(f)), changed }
}

function describeTag(source) {
  try {
    return execFileSync('git', ['-C', source, 'describe', '--tags', '--exact-match'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown (not a tagged checkout)'
  }
}

function writeVendoredMd({ tag, files, sdk, packages, pluginDir }) {
  let lines = 0
  const rows = files.map(f => {
    const text = readFileSync(join(pluginDir, f), 'utf8')
    lines += text.split('\n').length
    return `| \`${f}\` | \`${PLUGIN_PATH}/${f}\` | ${sha(text)} |`
  })
  const md = `# Vendored: OpenClaw's Telegram plugin

- **Upstream:** https://github.com/openclaw/openclaw, tag \`${tag}\`, folder \`${PLUGIN_PATH}\`.
- **Licence:** MIT, copyright the OpenClaw Foundation. See [LICENSE](LICENSE), copied unchanged.
- **Files:** ${files.length} TypeScript files, ${lines} lines. Copied byte for byte; nothing is edited.
- **Made by:** \`node scripts/vendor-telegram.mjs --source <checkout> --write\`. Do not edit these files:
  re-vendor instead, and put any change in the host (\`host/telegram\`, \`host/shims\`).

## Why these files

They are the runtime import closure of the five entry points the host uses (type-only imports left out):

${Object.entries(ENTRIES)
  .map(([f, why]) => `- \`${f}\`: ${why}.`)
  .join('\n')}

\`src/channel.ts\` (reached from \`channel-plugin-api.ts\`) imports most of the plugin statically:
accounts and config, security and doctor checks, outbound send and formatting, threading, approvals and
setup. So the closure is most of the plugin. Some files are only imported lazily, on paths the host never
takes (OpenClaw's polling session and webhook, the SQLite ingress spool, native commands, sticker vision);
they are kept so that the import graph stays whole.

The plugin's other imports are public: ${sdk.size} \`openclaw/plugin-sdk/*\` modules from the pinned npm
\`openclaw\`, and the npm packages ${[...packages].sort().map(p => `\`${p}\``).join(', ')} (pinned in \`package.json\`
to the versions in the plugin's own \`package.json\`).

## Files

| Vendored | Upstream path | sha256 (12) |
| --- | --- | --- |
${rows.join('\n')}
`
  writeFileSync(join(VENDOR_DIR, 'VENDORED.md'), md)
  return lines
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const source = args[args.indexOf('--source') + 1]
  if (!args.includes('--source') || !source) {
    console.error('usage: node scripts/vendor-telegram.mjs --source <openclaw checkout> [--write]')
    process.exit(2)
  }
  const pluginDir = join(source, PLUGIN_PATH)
  const { files, sdk, packages, unresolved } = closure(pluginDir)
  if (unresolved.length) {
    console.error(`unresolved imports:\n  ${unresolved.join('\n  ')}`)
    process.exit(1)
  }
  const tag = describeTag(source)
  const { added, removed, changed } = diffAgainst(pluginDir, files)
  console.log(`- ${tag}: ${files.length} files, ${sdk.size} plugin-sdk modules, packages: ${[...packages].sort().join(', ')}`)
  console.log(`- against vendor/telegram: ${added.length} added, ${removed.length} removed, ${changed.length} changed`)
  for (const f of added) console.log(`  + ${f}`)
  for (const f of removed) console.log(`  - ${f}`)
  for (const f of changed) console.log(`  ~ ${f}`)
  if (args.includes('--write')) {
    for (const f of listVendored()) rmSync(join(VENDOR_DIR, f))
    for (const f of files) {
      mkdirSync(dirname(join(VENDOR_DIR, f)), { recursive: true })
      copyFileSync(join(pluginDir, f), join(VENDOR_DIR, f))
    }
    copyFileSync(join(source, 'LICENSE'), join(VENDOR_DIR, 'LICENSE'))
    const lines = writeVendoredMd({ tag, files, sdk, packages, pluginDir })
    console.log(`wrote vendor/telegram: ${files.length} files, ${lines} lines, and VENDORED.md`)
  }
}
