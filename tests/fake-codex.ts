import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const CODEX_CATALOG = { models: [
  { slug: 'demo-mini', display_name: 'Demo Mini', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }] },
  { slug: 'demo-hidden', display_name: 'Demo Hidden', visibility: 'hide' },
] }

export const CODEX_USAGE = {
  rateLimits: {
    primary: { usedPercent: 17, windowDurationMins: 300, resetsAt: 1_800_000_000 },
    secondary: { usedPercent: 41, windowDurationMins: 10080, resetsAt: 1_800_200_000 },
  },
}

export function writeFakeCodex(binDir: string): string {
  mkdirSync(binDir, { recursive: true })
  const bin = join(binDir, 'codex')
  writeFileSync(bin, `#!${process.execPath}
import { createInterface } from 'node:readline'
const command = process.argv.slice(2).join(' ')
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
} else {
  process.exit(1)
}
`, { mode: 0o755 })
  return bin
}
