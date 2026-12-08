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
import { rm, mkdir, writeFile, readdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startChannelServer } from './channel-server.ts'
import { mkdtemp } from './tmp'

const SELF = 'fixture-recipient'

let mailRoot: string

beforeEach(async () => {
  mailRoot = await mkdtemp(join(tmpdir(), 'syai-vanish-'))
  for (const sub of ['inbox', 'seen', 'failed']) await mkdir(join(mailRoot, SELF, sub), { recursive: true })
})
afterEach(async () => {
  await rm(mailRoot, { recursive: true, force: true })
})

/** Its stderr, from start to the end of the drain it makes once the client is ready. */
async function runChannel(): Promise<string> {
  const s = startChannelServer('channels/mail/server.ts', { BOT_NAME: SELF, BOT_MAIL_DIR: mailRoot, BOT_MAIL_HOST: 'fixture-host' }, { cwd: join(import.meta.dir, '..') })
  try {
    await s.handshake()
    // That drain follows this line at once, and is over before the server answers the next request.
    await s.logged('mail: client ready')
    await s.settled()
  } finally {
    await s.stop() // and its stderr has been read to the end
  }
  return s.stderr()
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
  })

  test('genuinely corrupt content IS still dead-lettered and surfaced', async () => {
    // The real malformed case must keep working — this is the safety net we want.
    await writeFile(join(mailRoot, SELF, 'inbox', `${Date.now()}-deadbeef0001.json`), '{ this is not json')

    const err = await runChannel()
    expect(err).toContain('DEAD-LETTERED')
    expect(err).toContain('malformed')
    expect((await readdir(join(mailRoot, SELF, 'failed'))).length).toBe(1)
  })
})
