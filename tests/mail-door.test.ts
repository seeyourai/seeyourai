// Mail's front door (src/mail/index.ts): what it promises. Every test runs twice, against the real mail in a temp home and
// against the fake that other tests use, so the two cannot drift apart.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createJobMail } from '../src/workers/job-mail.ts'
import { fakeMail } from '../src/mail/fake.ts'
import { bodyOf, type Mail, mailAt, parseBotAddress, subjectOf } from '../src/mail/index.ts'
import { mkdtempSync } from './tmp'

const real = (): Mail => {
  const home = mkdtempSync('mail-door-')
  mkdirSync(join(home, 'bots'), { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), 'BOT_NAME=helperbot\n')
  return mailAt(home)
}

const NOTE = { from: 'dashboard', subject: 'Hello' }

for (const [name, make] of [['the real mail', real], ['the fake', () => fakeMail(['helperbot'])]] as const) {
  describe(name, () => {
    test('a note waits until it is taken', async () => {
      const mail = make()
      await mail.tellAgent('helperbot', 'one', NOTE)
      expect(mail.mailbox('helperbot').waiting()).toBe(1)
      const [letter] = await mail.read('helperbot')
      expect([bodyOf(letter), subjectOf(letter), letter!.from]).toEqual(['one', 'Hello', 'dashboard'])
      expect(await mail.read('helperbot', { take: true })).toHaveLength(1)
      expect(mail.mailbox('helperbot').waiting()).toBe(0)
      expect(mail.mailbox('helperbot').letters().map(l => l.body)).toEqual(['one'])
    })

    test('nobody by that name: it fails, and leaves nothing behind', async () => {
      const mail = make()
      await expect(mail.tellAgent('nobody', 'x', NOTE)).rejects.toThrow('nobody')
      expect(mail.mailbox('nobody').waiting()).toBe(0)
    })

    test('a sender that reads answers can be answered', async () => {
      const mail = make()
      await expect(mail.tellAgent('job-1', 'x', NOTE)).rejects.toThrow()
      await mail.tellAgent('helperbot', 'a question', { from: 'job-1', subject: 'Q', answers: true })
      await mail.tellAgent('job-1', 'an answer', { from: 'helperbot', subject: 'A' })
      expect((await mail.read('job-1')).map(bodyOf)).toEqual(['an answer'])
    })

    test('what was taken since a moment can be put back', async () => {
      const mail = make()
      await mail.tellAgent('helperbot', 'one', NOTE)
      const before = Date.now() - 1000
      await mail.read('helperbot', { take: true })
      expect(mail.mailbox('helperbot').putBackSince(before)).toBe(1)
      expect(mail.mailbox('helperbot').waiting()).toBe(1)
    })

    test('send says where a letter went; history has it', async () => {
      const mail = make()
      const r = await mail.send(parseBotAddress('helperbot'), 'hi', { ...NOTE, conversationId: 'c-9' })
      expect([r.remote, r.to, r.conversationId]).toEqual([false, 'helperbot', 'c-9'])
      expect((await mail.history()).map(bodyOf)).toEqual(['hi'])
    })
  })
}

test('code that takes a Mail runs on the fake: a job writes to its agent and reads the answer', async () => {
  const mail = fakeMail(['helperbot'])
  const jobs = createJobMail({ home: '/nowhere', mail })
  await jobs.send({ agent: 'helperbot', jobId: 'j-1', subject: 'Done', body: 'It is built.' })
  expect(mail.written).toEqual([{ from: expect.stringContaining('j-1'), to: 'helperbot', subject: 'Done', text: 'It is built.' }])
  await mail.tellAgent(mail.written[0]!.from, 'Thanks', { from: 'helperbot', subject: 'Re' })
  expect(await jobs.replies('helperbot', 'j-1')).toEqual([{ from: 'helperbot', body: 'Thanks' }])
})
