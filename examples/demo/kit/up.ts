import { cpSync, existsSync, mkdirSync, openSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { COPY, demoEnv, die, down, guard, hasBots, HOME, makeRoot, type Mode, ours, PORT, portTaken, rememberPid, REPO, ROOT, RUN, sh, SOCKET, STUB, URL_BASE } from './env.ts'
import { botNames, botSeed, seed, seedAnswers } from './seed.ts'
import { checkSeed } from './check.ts'

export async function up(m: Mode = 'seeded'): Promise<void> {
  guard()
  if (ours()) await down() // a previous demo: always start fresh
  if (await portTaken()) die(`port ${PORT} is taken (set SEEYOURAI_DEMO_PORT)`)
  checkSeed()
  makeRoot(m)
  // A copy, so no real path shows up anywhere and nothing is written to the checkout.
  const files = join(RUN, 'files')
  await Bun.write(files, await sh(['git', 'ls-files', '-co', '--exclude-standard', '-z', '--', '.', ':!docs', ':!tests'], { cwd: REPO }))
  await sh(['sh', '-c', `mkdir -p '${COPY}' && tar -C '${REPO}' --null -T '${files}' -cf - | tar -C '${COPY}' -xf -`])
  const ollama = 'tests/fixtures/fake-ollama.ts'
  mkdirSync(join(COPY, dirname(ollama)), { recursive: true }); cpSync(join(REPO, ollama), join(COPY, ollama))
  for (const d of ['.', 'channels/web', 'channels/mail']) await sh(['bun', 'install', '--silent'], { cwd: join(COPY, d) })
  await sh(['bun', 'build', join(COPY, 'examples/demo/kit/claude.ts'), '--compile', '--outfile', join(STUB, 'claude')])
  seedAnswers()
  if (hasBots(m)) { await seed(); await startBots() }
  if (m === 'bare') return // the shot installs it
  if (m === 'fresh') { mkdirSync(join(HOME, 'bin')); symlinkSync(join(COPY, 'bin', 'seeyourai'), join(HOME, 'bin', 'seeyourai')) }
  const log = openSync(join(RUN, 'daemon.log'), 'w')
  const d = Bun.spawn([join(STUB, 'bun'), join(COPY, 'examples/demo/kit/serve.ts')], { cwd: ROOT, env: demoEnv(), stdin: 'ignore', stdout: log, stderr: log })
  rememberPid('daemon', d.pid); d.unref()
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/healthz`).then(r => r.ok, () => false)) break
    if (i > 60) die(`the dashboard did not start, see ${RUN}/daemon.log`)
    await Bun.sleep(250)
  }
  await Bun.sleep(2500) // let the bots connect their channels
}

/** Run the stand-in directly in the demo's own tmux server (no watchdog, no service). */
async function startBots(): Promise<void> {
  for (const name of botNames()) {
    if (!botSeed(name).running) continue
    const dir = join(ROOT, 'bots', name)
    const env = demoEnv({ BOT_NAME: name, BOT_DIR: dir })
    await sh([join(STUB, 'tmux'), 'new-session', '-d', '-s', name, '-x', '88', '-y', '22', '-c', dir, '-e', `BOT_NAME=${name}`, '-e', `BOT_DIR=${dir}`,
      'claude --dangerously-skip-permissions --dangerously-load-development-channels server:web server:mail'], { env })
  }
}

if (import.meta.main) {
  await up()
  console.log(`demo: ${URL_BASE}  (made-up bots, scripted replies; tmux socket ${SOCKET}, files in ${ROOT})\ndemo: stop it with examples/demo/down`)
  if (existsSync(join(RUN, 'stub-calls.log'))) console.log(`demo: calls that were stopped are in ${RUN}/stub-calls.log`)
  process.exit(0)
}
