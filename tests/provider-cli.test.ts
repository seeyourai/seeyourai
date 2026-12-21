import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { mkdtemp } from './tmp'

let home: string
let sock: string
let env: string
const CMD = 'claude --dangerously-skip-permissions --remote-control'

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-provcli-'))
  sock = await mkdtemp('/tmp/bhc-')
  await mkdir(join(home, 'bots'))
  await mkdir(join(home, 'brain'))
  env = join(home, 'bots', 'scout.env')
  await writeFile(env, `BOT_DIR=${join(home, 'brain')}\nBOT_CMD="${CMD}"\nSECRET=x\n`)
})
afterEach(async () => {
  await killTestServer(sock)
  await rm(home, { recursive: true, force: true })
  await rm(sock, { recursive: true, force: true })
})

async function run(...args: string[]) {
  const p = Bun.spawn(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), 'provider', ...args], { env: { ...process.env, SEEYOURAI_HOME: home, TMUX_TMPDIR: sock }, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited }
}
const raw = async () => parseEnvFile(await readFile(env, 'utf8'))

test('says what it runs on', async () => {
  const r = await run('scout')
  expect(r.code).toBe(0)
  expect(r.out).toContain('scout runs on Claude')
})

test('refuses until BOT_CMD suits, writes nothing, and --fix-cmd does it', async () => {
  const before = await readFile(env, 'utf8')
  const no = await run('scout', 'ollama', '--model', 'qwen3.5:2b')
  expect(no.code).toBe(1)
  expect(no.err).not.toBe('')
  expect(await readFile(env, 'utf8')).toBe(before)
  const yes = await run('scout', 'ollama', '--model', 'qwen3.5:2b', '--context', '65536', '--fix-cmd')
  expect(yes.err).toBe('')
  expect(yes.out).toContain('seeyourai agent restart scout')
  expect(yes.out).toContain('BOT_CMD is now:')
  expect(yes.out).toContain(`BOT_CMD was: ${CMD}`)
  expect(yes.out).toContain('does not bring back')
  let e = await raw()
  // Without --replies: the fallback.
  expect([e.BOT_PROVIDER, e.BOT_PROVIDER_MODEL, e.BOT_PROVIDER_CONTEXT, e.BOT_PROVIDER_REPLY_FALLBACK, e.SECRET]).toEqual(['ollama', 'qwen3.5:2b', '65536', '1', 'x'])
  expect(e.BOT_CMD).not.toContain('dangerously-skip-permissions')
  expect((await run('scout')).out).toContain('Ollama: qwen3.5:2b, context 65536, replies fallback')
  // What is left out stays: another model keeps the context, and the reply tool chosen.
  expect((await run('scout', 'ollama', '--replies', 'tool')).code).toBe(0)
  expect((await run('scout', 'ollama', '--model', 'qwen3.5:4b')).code).toBe(0)
  e = await raw()
  expect([e.BOT_PROVIDER_MODEL, e.BOT_PROVIDER_CONTEXT, e.BOT_PROVIDER_REPLY_FALLBACK]).toEqual(['qwen3.5:4b', '65536', '0'])
  const back = await run('scout', 'claude')
  expect(back.code).toBe(0)
  expect(back.out).toContain('are not put back')
  e = await raw()
  expect([e.BOT_PROVIDER, e.BOT_PROVIDER_MODEL, e.SECRET]).toEqual([undefined, undefined, 'x'])
  expect((await run('scout', 'claude')).out).toContain('nothing to change')
})

test('does not print a key in front of the command, nor a hint that does not help', async () => {
  await writeFile(env, `BOT_DIR=${join(home, 'brain')}\nBOT_CMD="FOO_API_KEY=sekret ${CMD}"\n`)
  const r = await run('scout', 'ollama', '--model', 'm', '--fix-cmd')
  expect(r.out + r.err).not.toContain('sekret')
  expect(r.out).toContain('BOT_CMD was: FOO_API_KEY=… claude')
  await writeFile(env, `BOT_DIR=${join(home, 'brain')}\nBOT_CMD="cd /x; claude --dangerously-skip-permissions"\n`)
  expect((await run('scout', 'ollama', '--model', 'm')).err).not.toContain('--fix-cmd')
})

test('refuses what makes no sense', async () => {
  expect((await run('nobody')).code).toBe(1)
  expect((await run('scout', 'gpt')).err).toContain('usage:')
  expect((await run('scout', 'claude', '--model', 'x')).err).toContain('--model is for ollama')
  expect((await run('scout', 'ollama', '--replies', 'sometimes', '--model', 'm', '--fix-cmd')).err).toContain('choose how it answers')
  expect((await raw()).BOT_PROVIDER).toBeUndefined()
})
