import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const CODEX_CATALOG = { models: [
  { slug: 'demo-model', display_name: 'Demo Model', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }] },
  { slug: 'demo-hidden', display_name: 'Demo Hidden', visibility: 'hide' },
] }

export const CODEX_USAGE = {
  rateLimits: {
    primary: { usedPercent: 17, windowDurationMins: 300, resetsAt: 1_800_000_000 },
    secondary: { usedPercent: 41, windowDurationMins: 10080, resetsAt: 1_800_200_000 },
  },
}

export const CODEX_STARTUP_SCREENS = {
  trust: `Folder access
~/projects/demo
Trust this folder? Codex can read, edit, and run files here
› 1. Trust and continue   2. Back to Agent Command Center   enter continue · esc back · ⌃c quit`,
  'command-center': `Agent command center  Group: Project  g
All 3   Needs you 0   Working 0   Ready 0   Inactive 3
Tasks   Status   Updated
~/projects/other-demo  2
› ● Review the demo notes   Inactive   11m ago
  ● Sign in with ChatGPT help text   Inactive   2h ago
? help · ↑/↓ move · enter open · n new`,
  'resume-directory': `Working directory · resume
Session = latest cwd recorded in the resumed session / Current = ~/projects/demo
› 1. Use session directory (~/projects/other-demo)  2. Use current directory (~/projects/demo)
3. Always use session directory  4. Always use current directory  enter continue · esc use session`,
} as const

export function writeFakeCodex(binDir: string): string {
  mkdirSync(binDir, { recursive: true })
  const bin = join(binDir, 'codex')
  writeFileSync(bin, `#!${process.execPath}
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
const command = args.join(' ')
if (command === 'debug models') {
  console.log(${JSON.stringify(CODEX_CATALOG)})
} else if (command === 'app-server') {
  let initialized = false
  for await (const line of createInterface({ input: process.stdin })) {
    const msg = JSON.parse(line)
    if (msg.method === 'initialize' && msg.params.clientInfo.name === 'seeyourai') {
      console.log(JSON.stringify({ id: msg.id, result: {} }))
    } else if (msg.method === 'initialized') {
      initialized = true
    } else if (initialized && msg.method === 'account/rateLimits/read') {
      if (process.env.DEMO_CODEX_SIGNED_OUT) {
        console.log(JSON.stringify({ id: msg.id, error: { code: -32600, message: 'ChatGPT authentication required' } }))
      } else {
        console.log(JSON.stringify({ method: 'account/rateLimits/updated', params: {} }))
        console.log(JSON.stringify({ id: msg.id, result: ${JSON.stringify(CODEX_USAGE)} }))
      }
    } else {
      process.exit(1)
    }
  }
} else if (process.env.DEMO_CODEX_LAUNCH_LOG) {
  writeFileSync(process.env.DEMO_CODEX_LAUNCH_LOG, JSON.stringify({ args, cwd: process.cwd() }))
} else {
  process.exit(1)
}
`, { mode: 0o755 })
  return bin
}
