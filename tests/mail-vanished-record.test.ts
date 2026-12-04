// A record that DISAPPEARS between the drain loop's readdir and its read is a
// normal event in a shared spool — another consumer (or a health probe cleaning
// up after itself) took it. It is NOT corrupt mail, and it must not raise a
// "DEAD-LETTERED (malformed)" operator alert.
//
// The false alarm this prevents: `mail doctor` writes an inert probe, the
// channel lists the inbox, the doctor's cleanup unlinks the probe, and the
// channel's readFileSync then hits ENOENT — which a bare catch
// would report to the operator as unparseable mail "from unknown".
//
// A dangling symlink reproduces the vanished-file read deterministically (listed
// by readdir, ENOENT on read) without racing anything.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { handshake } from './mcp-handshake.ts'
import { mkdtemp, rm, mkdir, writeFile, readdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SERVER = join(import.meta.dir, '..', 'channels', 'mail', 'server.ts')
const SELF = 'fixture-recipient'

let mailRoot: string
let proc: ReturnType<typeof Bun.spawn> | null = null

beforeEach(async () => {
  mailRoot = await mkdtemp(join(tmpdir(), 'syai-vanish-'))
  for (const sub of ['inbox', 'seen', 'failed']) await mkdir(join(mailRoot, SELF, sub), { recursive: true })
})
afterEach(async () => {
  if (proc) { proc.kill(); proc = null }
  await rm(mailRoot, { recursive: true, force: true })
})

async function runChannel(): Promise<string> {
  proc = Bun.spawn(['bun', SERVER], {
    cwd: join(import.meta.dir, '..'),
    env: { ...process.env, BOT_NAME: SELF, BOT_MAIL_DIR: mailRoot, BOT_MAIL_HOST: 'fixture-host', NOTIFY_CMD: '', TELEGRAM_BOT_TOKEN: '', TELEGRAM_ADMIN_CHAT_ID: '', CHANNEL_READY_SETTLE_MS: '1' },
    stdin: 'pipe',
    stdout: 'ignore',
    stderr: 'pipe',
  })
  handshake(proc)
  // Give startup drain time to run, then snapshot stderr.
  await new Promise(r => setTimeout(r, 1500))
  proc.kill()
  return await new Response(proc.stderr as ReadableStream).text()
}

describe('a record that vanished before it could be read', () => {
  test('is NOT reported as malformed mail (no false operator alert)', async () => {
    // readdir lists it; readFileSync gets ENOENT — exactly a probe cleaned up mid-drain.
    await symlink(join(mailRoot, SELF, 'inbox', 'gone-forever.json'), join(mailRoot, SELF, 'inbox', `${Date.now()}-a62c6bc88050.json`))

    const err = await runChannel()
    expect(err).not.toContain('DEAD-LETTERED')
    expect(err).not.toContain('malformed')

    // …and it does not manufacture a dead-letter for a file that never existed.
    expect((await readdir(join(mailRoot, SELF, 'failed'))).length).toBe(0)
  }, 15000)

  test('genuinely corrupt content IS still dead-lettered and surfaced', async () => {
    // The real malformed case must keep working — this is the safety net we want.
    await writeFile(join(mailRoot, SELF, 'inbox', `${Date.now()}-deadbeef0001.json`), '{ this is not json')

    const err = await runChannel()
    expect(err).toContain('DEAD-LETTERED')
    expect(err).toContain('malformed')
    expect((await readdir(join(mailRoot, SELF, 'failed'))).length).toBe(1)
  }, 15000)
})
