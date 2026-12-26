// What a job says through its tools, and what its landing file printed, leave it masked by the function its final words go
// through (terminal-feed.ts maskTerminal), whole and before any cut. The secrets here are made up, and put together at run time.

import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { copiesWorld, git, REPO } from './helpers/copies.ts'
import { listChanges } from '../src/brain/brain-changes.ts'
import { maskSecrets } from '../src/lib/core/mask-secrets.ts'
import { HELPER_LIMITS, helperPrompt, helperResultText } from '../src/workers/job-helper.ts'
import { LAND_LIMITS, landingFile, saveLandings } from '../src/workers/job-landing.ts'
import type { Job } from '../src/workers/job-store.ts'
import { cloneMail } from '../src/workers/job-tools.ts'
import { maskWhole } from '../src/workers/terminal-feed.ts'

const BODY = 'Qz7'.repeat(12)
const TOKEN = ['gh', 'p_', BODY].join('')
/** Secrets with no shape of their own: only what stands around them says so. */
const URL_PW = ['https://demo:', BODY, '@example.com/app.git'].join('')
const FLAG = `deploy --password ${BODY} now`
const HEADER = `Authorization: Basic ${BODY}`
const SECRETS = `${URL_PW}\n${FLAG}\n${HEADER}`
/** Looks a little like one, and is none. */
const PLAIN = `see https://example.com/demo/app.git and git@example.com:demo/app.git at ${'0a1b2c3d4e'.repeat(4)}\nin /srv/demo/${'a-long-folder/'.repeat(8)}file.ts, http://127.0.0.1:8080/@scope/x`

/** No eight characters in a row of the secret are in it. */
const clean = (v: unknown) => { const s = JSON.stringify(v); for (let i = 0; i < 3; i++) expect(s).not.toContain(BODY.slice(i, i + 8)) }

async function landing(script: string) {
  const t = await copiesWorld()
  const into = join(t.home, 'checkout')
  await git(t.home, 'clone', '-q', t.src, into)
  await git(into, 'remote', 'set-url', 'origin', REPO)
  await mkdir(join(t.botDir, 'config'), { recursive: true })
  await writeFile(landingFile(t.botDir), script)
  await chmod(landingFile(t.botDir), 0o755)
  await saveLandings(t.home, [{ agent: 'helperbot', repo: REPO, into }])
  const j = await t.start()
  await t.commit('change')
  await t.review(j, 'VERDICT: SHIP')
  const land = async (title: string, text: string) => {
    expect(await t.tool(j, { tool: 'land', title, text })).toMatchObject({ ok: true })
    for (let i = 0; i < 100; i++) { const r = await t.tool(j, { tool: 'land_wait', waitS: 1 }) as { ended?: boolean; text?: string }; if (r.ended) return r.text!; await Bun.sleep(20) }
    throw new Error('it never ended')
  }
  return { ...t, into, j, land }
}

describe('a landing', () => {
  /** What the landing file prints, then exit 3. */
  const printed = async (out: string) => {
    const t = await landing('#!/bin/sh\ncat "$(dirname "$0")/out.txt"\nexit 3\n')
    await writeFile(join(t.botDir, 'config', 'out.txt'), out)
    const text = await t.land('Say hello', 'It says hello now.')
    return { text, record: (await t.job(t.j.id)).land }
  }
  /** `secret` with the start of what is kept `inside` characters before its end. */
  const cutIn = (secret: string, inside: number) => `${'x '.repeat(3000)}\n${secret}${' y'.repeat(LAND_LIMITS.outputChars).slice(0, LAND_LIMITS.outputChars - inside)}`

  test('its output is masked before it is cut: a token, a URL password and a flag across the cut', async () => {
    for (const secret of [TOKEN, `clone https://demo:${BODY}@example.com/app.git`, `deploy --password ${BODY}`]) {
      const r = await printed(cutIn(secret, secret.includes('@') ? 40 : 20))
      expect(r.text).toContain('> ')
      expect(r.record!.output!.length).toBeLessThanOrEqual(LAND_LIMITS.outputChars)
      clean(r)
    }
  }, 60_000)

  test('its output: secrets a command or a header carries, and one that colour codes split; normal text stays', async () => {
    const r = await printed(`${SECRETS}\n${TOKEN.slice(0, 9)}\x1b[31m${TOKEN.slice(9)}\n${PLAIN}\n`)
    clean(r)
    expect(r.record!.output).toContain('https://[redacted]@example.com/app.git')
    expect(r.record!.output).toContain(PLAIN)
  }, 30_000)

  test('its title and text, in the files, the commit, the record and on the card', async () => {
    const t = await landing('#!/bin/sh\nexport GIT_CONFIG_GLOBAL=/dev/null\ncat "$LAND_TITLE_FILE" "$LAND_TEXT_FILE" > seen.txt\ngit log -1 --format=%B "$LAND_COMMIT" > msg.txt\n')
    expect(await t.land(`Fetch from ${URL_PW}`, `${SECRETS}\n${PLAIN}`)).toContain('Merged')
    const seen = await readFile(join(t.into, 'seen.txt'), 'utf8')
    clean([seen, await readFile(join(t.into, 'msg.txt'), 'utf8'), await t.job(t.j.id), await t.notes(t.j.card)])
    expect(seen).toContain('Fetch from https://[redacted]@example.com/app.git\n')
    expect(seen).toContain(PLAIN)
  }, 30_000)
})

describe('the other tools', () => {
  test('a proposal: the record in the queue and the mail', async () => {
    const t = await copiesWorld()
    const j = await t.start()
    expect(await t.tool(j, { tool: 'propose', kind: 'note', name: 'deploy', content: `${SECRETS}\n${PLAIN}` })).toMatchObject({ ok: true })
    const [change] = await listChanges(t.home, 'helperbot', t.clock.t)
    const mail = await t.inbox()
    clean([change, mail])
    expect(change!.content).toContain(PLAIN)
    expect(mail.join('\n')).toContain(PLAIN.split('\n')[0]!)
  })

  test('a text with no secret keeps its hidden characters: the owner is warned of them', () => {
    for (const t of [`${PLAIN}\u202e\r\n`, 'a\x1b[31mb']) expect(maskWhole(t)).toBe(t)
    clean(maskWhole(`\u202e${TOKEN.slice(0, 9)}\u202e${TOKEN.slice(9)}`))
  })

  test('a question and a note: the record, the mail and the card, where the words are cut', async () => {
    const t = await copiesWorld()
    const j = await t.start()
    const split = `${TOKEN.slice(0, 9)}\x1b[31m${TOKEN.slice(9)}`
    expect(await t.tool(j, { tool: 'ask', question: `${'x '.repeat(290)}${URL_PW} or ${split}? ${PLAIN}` })).toMatchObject({ ok: true })
    expect(await t.tool(j, { tool: 'note', text: `${FLAG} ${split}\n${PLAIN}` })).toMatchObject({ ok: true })
    const job = await t.job(j.id)
    clean([job, await t.inbox(), await t.notes(j.card), await t.jobs.events(j.id, 0)])
    expect(job.questions![0]!.text).toContain(PLAIN)
  })

  test('a clone\'s mail: subject, body and the task it names; also a token that invisible characters split', () => {
    const split = `${TOKEN.slice(0, 9)}\u200b${TOKEN.slice(9)}`
    for (const outside of [undefined, 'mail']) {
      const m = cloneMail({ agent: 'helperbot', id: 'i-0000abcd', task: `${'x'.repeat(50)} ${URL_PW}`, ...(outside ? { outside } : {}) }, { to: 'otherbot', subject: `about ${URL_PW}`, body: `${SECRETS}\n${split}\n${PLAIN}` })
      clean(m)
      for (const line of PLAIN.split('\n')) expect(m.body).toContain(line)
    }
  })

  test('the brief of a helper', () => {
    const p = helperPrompt({ id: 'j-0123456789' }, { commit: 'c'.repeat(40), base: 'b'.repeat(40), commits: 1 }, `${SECRETS}\n${PLAIN}`, 600)
    clean(p)
    for (const line of PLAIN.split('\n')) expect(p).toContain(`> ${line}`)
  })

  test('the answer of a helper: a secret across the cut, and one of an older record that was not masked', () => {
    const h = { id: 'j-0123456789', worker: 'demo-host', status: 'done', outcome: 'done', helper: { commit: 'c'.repeat(40) } } as unknown as Job
    const tail = `\n${PLAIN}\nVERDICT: SHIP`
    for (const secret of [TOKEN, URL_PW, FLAG]) {
      const inside = secret.length - secret.indexOf(BODY) - 12
      const text = helperResultText({ ...h, result: `${'x '.repeat(9000)}\n${secret}${' y'.repeat(HELPER_LIMITS.resultBytes).slice(0, HELPER_LIMITS.resultBytes - tail.length - inside)}${tail}` })
      clean(text)
      expect(text).toContain('[the beginning was cut]')
      expect(text).toContain('> VERDICT: SHIP')
      expect(text).toContain(`> ${PLAIN.split('\n')[0]}`)
    }
  })
})

describe('a password in a URL', () => {
  test.each([
    ['a name and a password', `postgres://demo:${BODY}@db.example.com:5432/app`, 'postgres://[redacted]@db.example.com:5432/app'],
    ['a password with an @ in it', `https://demo:ab@${BODY}@example.com/app.git`, 'https://[redacted]@example.com/app.git'],
    ['a password and no name', `redis://:${BODY}@cache.example.com:6379/0`, 'redis://[redacted]@cache.example.com:6379/0'],
  ])('%s', (_n, url, out) => expect(maskSecrets(`open ${url} now`)).toBe(`open ${out} now`))

  test('no password: left as it is, and what follows a masked one too', () => {
    for (const t of [PLAIN, 'ssh://git@example.com/demo/app.git', 'https://example.com:8443/x, mail me@example.com']) expect(maskSecrets(t)).toBe(t)
    expect(maskSecrets(`"https://a:${BODY}@example.com","me@example.com"`)).toBe('"https://[redacted]@example.com","me@example.com"')
    const t = performance.now()
    for (const unit of ['a://:', 'a@', 'a://b:c@', ':@']) maskSecrets(`x://y:${unit.repeat(200_000 / unit.length)}`)
    expect(performance.now() - t).toBeLessThan(10_000)
  }, 60_000)
})

test('a secret a terminal would not show is not handed back with the text as it came', () => {
  const E = '\x1b'
  const hidden = [
    `Cloning ${URL_PW} 10%\rDone. Which branch?`, `login ${TOKEN}\rlogged in`, `run --password ${BODY}\rok`,
    `see ${E}]8;;${URL_PW}${E}\\the repo${E}]8;;${E}\\ first`, `cut off ${E}]0;${URL_PW}`, `${E}P${URL_PW}${E}\\ then`,
    `-----BEGIN PRIVATE KEY-----\n${BODY}\n-----END PRIVATE KEY-----\rok`,
  ]
  for (const t of hidden) clean(maskWhole(t))
  // With no secret in it, a text keeps what a terminal would hide: the owner is warned of it.
  for (const t of [PLAIN, `10%\rDone`, `a\u200bb`, `see ${E}]8;;https://example.com${E}\\it${E}]8;;${E}\\`]) expect(maskWhole(t)).toBe(t)
})
