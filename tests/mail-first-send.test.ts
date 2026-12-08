// The Mail tab on a fresh install: no mail directory, nobody has registered
// the operator's mailbox, and the first message still goes through and can be
// answered.
import { expect, test } from 'bun:test'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { presenceStatus } from '../channels/mail/mail.ts'
import { mkdtemp } from './tmp'

test('the first message from the Mail tab reaches the bot', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-first-send-'))
  const prev = process.env.BOT_MAIL_DIR
  delete process.env.BOT_MAIL_DIR
  try {
    await mkdir(join(home, 'bots'))
    await writeFile(join(home, 'bots', 'mybot.env'), `BOT_DIR=${home}\n`)
    const route = webRoute({ seeyouraiHome: home, botsDir: join(home, 'bots') } as Parameters<typeof webRoute>[0])
    const send = (from: string) =>
      route(new Request('http://localhost/api/mailgraph/send', { method: 'POST', body: JSON.stringify({ from, to: 'mybot', body: 'hello' }) }))

    expect((await send('claude_dispatch'))!.status).toBe(200)
    expect((await readdir(join(home, 'mail', 'mybot', 'inbox'))).length).toBe(1)
    expect(presenceStatus(join(home, 'mail'), 'claude_dispatch')).toBe('turn-based')
    expect((await send('somebody'))!.status).toBe(400)
  } finally {
    if (prev !== undefined) process.env.BOT_MAIL_DIR = prev
    await rm(home, { recursive: true, force: true })
  }
})
