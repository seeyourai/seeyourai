#!/usr/bin/env bun
// Claude Code's `auth login` and `auth status`, as far as the dashboard's sign-in sees
// them (modelled on 2.1.333). FAKE_CLAUDE_DIR holds its state: `signed-in`, `log`.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

const dir = process.env.FAKE_CLAUDE_DIR!
const mode = process.env.FAKE_CLAUDE_MODE ?? ''
const args = process.argv.slice(2).join(' ')
const url = process.env.FAKE_CLAUDE_URL ?? 'https://claude.com/cai/oauth/authorize?code=true&client_id=fake&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&code_challenge=abc&code_challenge_method=S256&state=xyz'
appendFileSync(join(dir, 'log'), `${args}\n`)

if (args === '--version') { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args === 'auth status') {
  const loggedIn = existsSync(join(dir, 'signed-in')) || !!process.env.ANTHROPIC_API_KEY?.startsWith('sk-counts')
  console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? 'claude.ai' : 'none' }, null, 2))
  process.exit(loggedIn ? 0 : 1)
}
if (args !== 'auth login') { console.error('fake claude: ' + args); process.exit(2) }

appendFileSync(join(dir, 'log'), `tty=${!!process.stdout.isTTY} browser=${process.env.BROWSER} key=${process.env.ANTHROPIC_API_KEY ?? ''}\n`)
if (mode === 'stubborn') process.on('SIGTERM', () => {})
if (mode === 'stubborn') process.on('SIGHUP', () => {})
if (mode === 'silent') await new Promise(() => setInterval(() => {}, 1000))
process.stdout.write('Opening browser to sign in…\n')
process.stdout.write(`If the browser didn't open, visit: \x1b]8;;${url}\x07\x1b[94m${url}\x1b[39m\x1b]8;;\x07\n`)
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY })
rl.on('SIGINT', () => process.exit(130))
rl.on('close', () => { if (mode !== 'stubborn') process.exit(130) })
if (mode === 'stubborn') setInterval(() => {}, 1000)
rl.setPrompt('Paste code here if prompted > ')
rl.prompt()
rl.on('line', async line => {
  const code = line.trim()
  if (!code) return rl.prompt()
  if (code.startsWith('https://')) { console.log("That's a web address, not the code. Paste the code shown after you sign in."); return rl.prompt() }
  if (!code.includes('#')) { console.log("That doesn't look like the full code. Copy all of it, including the # in the middle."); return rl.prompt() }
  console.log('Signing in…')
  await Bun.sleep(150)
  if (mode === 'hang') return
  if (mode === 'keychain') { console.error("Couldn't log in: credentials could not be saved to the macOS Keychain"); process.exit(1) }
  if (mode === 'elsewhere') writeFileSync(join(dir, 'signed-in'), '')
  if (code.startsWith('wrong')) { console.error("Couldn't log in: Request failed with status code 400"); process.exit(1) }
  if (mode !== 'unsaved') writeFileSync(join(dir, 'signed-in'), '')
  console.log('Login successful.')
  process.exit(0)
})
