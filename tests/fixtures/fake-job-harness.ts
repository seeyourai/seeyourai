// A stand-in for `claude -p` for the one-machine worker test (tests/worker-e2e.test.ts). It spends no plan.
// It reads the job's prompt, settings and agent package the way Claude Code would be given them, runs
// scripted steps, and writes what it saw to $FAKE_REPORT_DIR/<mode>.json for the test to judge. Its stdout
// is the same stream-json a worker reads from the real thing.
//
// Mode comes from the prompt: "MODE:package" checks the package and asks a question; "MODE:repo" runs git
// in the job's checkout INSIDE a seatbelt sandbox built from the job's own settings file (macOS only: the
// stand-in for Claude Code's Bash sandbox, which denies reads of `denyRead` and writes outside `allowWrite`).

import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const reportDir = process.env.FAKE_REPORT_DIR!
/** Every folder above `p`, not `/` itself. */
const ancestors = (p: string): string[] => { const out: string[] = []; for (let d = dirname(p); d !== dirname(d); d = dirname(d)) out.push(d); return out }
// A job that reads its inbox is sent its prompt as one stream-json user turn with the input left open; any other is sent plain text until the input closes.
const reader = Bun.stdin.stream().getReader()
const decoder = new TextDecoder()
let pending = ''
async function nextLine(): Promise<string | null> {
  for (;;) {
    const i = pending.indexOf('\n')
    if (i >= 0) { const l = pending.slice(0, i); pending = pending.slice(i + 1); return l }
    const { done, value } = await reader.read()
    if (done) { const l = pending; pending = ''; return l || null }
    pending += decoder.decode(value, { stream: true })
  }
}
const turnText = (line: string): string | null => {
  try { const o = JSON.parse(line) as { type?: string; message?: { content?: { text?: string }[] } }; if (o.type === 'user') return (o.message?.content ?? []).map(c => c.text ?? '').join('') } catch { /* plain text */ }
  return null
}
const firstLine = (await nextLine()) ?? ''
const streamMode = turnText(firstLine) !== null
let prompt = streamMode ? turnText(firstLine)! : firstLine
if (!streamMode) { for (let l = await nextLine(); l !== null; l = await nextLine()) prompt += `\n${l}` }
const argv = process.argv.slice(2)
const after = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined }
const say = (o: unknown) => console.log(JSON.stringify(o))
const mode = /MODE:(\w+)/.exec(prompt)?.[1] ?? 'unknown'
const cwd = realpathSync(process.cwd())

say({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'job', status: 'connected' }], plugins: [], tools: ['Bash', 'mcp__job__ask'], skills: [], slash_commands: [], agents: [], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'none', claude_code_version: '2.1.341' })
say({ type: 'assistant', message: { content: [{ type: 'text', text: `Fake harness, mode ${mode}` }] } })

function walk(dir: string, out: Record<string, string> = {}, base = dir): Record<string, string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === '.git') continue
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out, base)
    else if (st.size < 40_000) out[relative(base, p)] = readFileSync(p, 'utf8')
  }
  return out
}

const report: Record<string, unknown> = { mode, cwd, args: argv }

if (mode === 'steer') {
  // Waits for a message sent mid-run (`job say`), which arrives as a further user turn; then ends.
  const turns: string[] = [prompt]
  for (let l = await nextLine(); l !== null; l = await nextLine()) {
    const t = turnText(l)
    if (t !== null) { turns.push(t); break }
  }
  report.turns = turns
}

if (mode === 'bg') {
  // Starts background processes the way a job's Bash would (`sleep 300 &`, and one started by a shell), reports their pids, then waits to be cancelled.
  const direct = Bun.spawn(['sleep', '300'], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
  const viaShell = Bun.spawnSync(['/bin/sh', '-c', 'sleep 300 >/dev/null 2>&1 & echo $!'])
  // And one that double-forks and calls setsid(): it leaves the job's process group; it stands in the job's folder (this harness's cwd).
  const pidFile = join(reportDir, 'escapee.pid')
  Bun.spawnSync(['perl', '-e', 'use POSIX; fork and exit; POSIX::setsid(); fork and exit; open(F, ">", $ARGV[0]); print F $$; close F; exec "sleep", "300"', pidFile], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
  let escapee = 0
  for (let i = 0; i < 100 && !escapee; i++) { escapee = Number(existsSync(pidFile) ? readFileSync(pidFile, 'utf8') : 0); if (!escapee) await Bun.sleep(50) }
  writeFileSync(join(reportDir, 'bg.json'), JSON.stringify({ mode, pids: [direct.pid, Number(viaShell.stdout.toString().trim()), escapee] }))
  await Bun.sleep(120_000)
}

// What any job was given of the agent (a repo job too): the files, the flags that load things.
if (mode !== 'steer') {
  const sys = after('--append-system-prompt-file')
  report.systemPromptFile = sys ?? null
  report.instructions = sys && existsSync(sys) ? readFileSync(sys, 'utf8') : null
  report.packageFiles = sys ? walk(dirname(sys)) : {}
  report.packageDir = sys ? dirname(sys) : null
  report.pluginDir = after('--plugin-dir') ?? null
  report.liveSkillFolder = existsSync(join(cwd, '.claude', 'skills'))
  report.loadFlags = argv.filter(a => ['--plugin-dir', '--add-dir', '--agents'].includes(a))
  const mcp0 = JSON.parse(after('--mcp-config') ?? '{}') as { mcpServers?: Record<string, unknown> }
  report.mcpServers = Object.keys(mcp0.mcpServers ?? {})
  report.mcpConfigText = after('--mcp-config') ?? ''
  report.cwdFiles = Object.keys(walk(cwd))
  // Files it brings back: a small one, and one over the 8 MB every other worker call may carry.
  if (existsSync(join(cwd, '.seeyourai-files'))) {
    writeFileSync(join(cwd, '.seeyourai-files', 'notes.txt'), 'the latch is fixed\n')
    writeFileSync(join(cwd, '.seeyourai-files', 'clip.mp4'), Buffer.alloc(9 * 1024 * 1024, 7))
  }
}

if (mode === 'package') {
  const mcp = JSON.parse(after('--mcp-config') ?? '{}') as { mcpServers?: Record<string, { command: string; args: string[] }> }
  // ask-back: the job's own tool server, called the way its `ask` tool would (a question over the bridge to the primary).
  const srv = mcp.mcpServers?.job
  if (srv) {
    const args = srv.args.map(a => (a === 'job-tools' ? 'job-call' : a))
    const p = Bun.spawn([srv.command, ...args], { stdin: new TextEncoder().encode(JSON.stringify({ tool: 'ask', question: 'Which tomato bed should I water first?' })), stdout: 'pipe', stderr: 'pipe' })
    // The tool waits up to ~20 minutes for an answer; a test cannot, so it gives up after 40 s and says so.
    const timer = setTimeout(() => p.kill(), 40_000)
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    clearTimeout(timer)
    report.ask = { code, out: out.trim(), err: err.trim().slice(-400) }
  } else report.ask = { code: -1, out: '', err: 'no job tool server was given' }
} else if (mode === 'repo') {
  const settings = JSON.parse(readFileSync(after('--settings')!, 'utf8')) as { sandbox?: { filesystem?: { allowWrite?: string[]; denyRead?: string[]; allowRead?: string[] } } }
  const fsx = settings.sandbox?.filesystem ?? {}
  const real = (p: string) => { try { return realpathSync(p) } catch { return p } }
  const q = (p: string) => JSON.stringify(real(p))
  const profile = [
    '(version 1)', '(allow default)', '(deny file-write*)',
    `(allow file-write* ${(fsx.allowWrite ?? []).map(p => `(subpath ${q(p)})`).join(' ')} (subpath "/dev"))`,
    ...(fsx.denyRead ?? []).map(p => `(deny file-read* (subpath ${q(p)}))`),
    // allowRead opens places inside a denied folder again (the job's own folder in the closed jobs folder), as Claude Code does.
    ...(fsx.allowRead ?? []).map(p => `(allow file-read* (subpath ${q(p)}))`),
    // ...and, as Claude Code's own profile does, the folders above them may be looked at (stat), never listed or read:
    // git resolves its working folder through them (git 2.56 does; older ones may not), so without this every git step fails.
    ...(fsx.allowRead ?? []).flatMap(p => ancestors(real(p))).map(a => `(allow file-read-metadata (literal ${JSON.stringify(a)}))`),
  ].join('\n')
  report.sandbox = process.platform === 'darwin' ? 'seatbelt from the job settings' : 'unavailable'
  report.allowWrite = fsx.allowWrite ?? []
  report.denyRead = fsx.denyRead ?? []
  const steps: { cmd: string; code: number; out: string }[] = []
  if (process.platform === 'darwin') {
    for (const cmd of ['git log --oneline -3', 'git checkout feature-x', 'echo more > more.txt && git add more.txt && git commit -q -m "demo change" && git log --format=%an,%ae -1', 'echo again > again.txt && git add again.txt && git commit -q -m "second change"', `git push origin HEAD:refs/heads/${prompt.includes('CALLDONE') ? 'job-branch-done' : 'job-branch'}`]) {
      const p = Bun.spawn(['/usr/bin/sandbox-exec', '-p', profile, '/bin/sh', '-c', cmd], { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? cwd, GIT_TERMINAL_PROMPT: '0' } })
      const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
      steps.push({ cmd, code, out: (o + e).trim().slice(0, 400) })
    }
  }
  report.steps = steps
  // CALLDONE: the job ends the way a real one does, through its done tool, and then exits with its commits still to be packed.
  const srv = (JSON.parse(after('--mcp-config') ?? '{}') as { mcpServers?: Record<string, { command: string; args: string[] }> }).mcpServers?.job
  if (prompt.includes('CALLDONE') && srv) {
    const p = Bun.spawn([srv.command, ...srv.args.map(a => (a === 'job-tools' ? 'job-call' : a))], { stdin: new TextEncoder().encode(JSON.stringify({ tool: 'done', summary: 'Made two commits on the repo.' })), stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    report.done = { code, out: out.trim(), err: err.trim().slice(-400) }
  }
}

writeFileSync(join(reportDir, `${mode}${prompt.includes('CALLDONE') ? '-done' : ''}.json`), JSON.stringify(report, null, 2))
say({ type: 'result', subtype: 'success', is_error: false, result: `Done. Checked the ${mode} job and wrote the report.` })
