// The owner's real journeys on a brand-new install, driven in a headless browser against
// the real dashboard in this process. Each fails when a path dead-ends. A journey that dead-ends
// TODAY is written as the owner expects it and marked `todo(...)` with its card in the name; it is
// skipped until its fix lands, then changed to `flow(...)`.
//
//   bun run flows                      the journeys
//   FLOWS_RUN_TODO=1 bun run flows     also the todo ones (they should fail, for the reason in their name)

import { expect, spyOn } from 'bun:test'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { chatOf } from '../../src/chat/index.ts'
import { updateAuth } from '../../src/access/auth-store.ts'
import { ageSessions, PIN, setPin, until } from './kit.ts'
import { flow, todo, type Journey } from './flow.ts'
import { LOCAL_WINDOW_MS } from '../../src/access/scope-policy.ts'

const SHEET_SECRET = '[data-testid="owner-signin-secret"]'
const settle = async (p: Page) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(400) }

/** Sign in at the login page with the PIN, and wait for the dashboard. */
async function signInWithPin(p: Page, base: string, next = '/'): Promise<void> {
  await p.goto(`${base}/login?next=${encodeURIComponent(next)}`)
  await p.fill('#pin', PIN)
  await p.click('#pinBtn')
  await p.waitForURL(u => !u.pathname.startsWith('/login'))
  await settle(p)
}

/** Open the quiet Account row (sidebar, in the folded Settings section) to reach Unlock owner actions and Sign out. */
async function openAccount(p: Page): Promise<void> {
  // A string, not a function: this file is checked without the DOM lib.
  await p.evaluate(`document.querySelectorAll('details[data-testid="settings-fold"]').forEach(d => { d.open = true })`)
  const t = p.locator('[data-testid="account-toggle"]:visible').first()
  await t.waitFor({ state: 'visible', timeout: 10_000 })
  await t.click()
}

/** Answer the "Confirm it's you" sheet with the PIN. */
async function confirmInSheet(p: Page): Promise<void> {
  await p.locator(SHEET_SECRET).fill(PIN)
  await p.getByRole('button', { name: 'Sign in and continue' }).click()
}

// ---------------------------------------------------------------- a. a new install

flow('a. new install: with a PIN set, the owner opens localhost, signs in and sees the agent', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await page.goto(`${j.inst.local()}/`)
  // Locked is the new install's profile: this computer's own browser signs in like any other.
  expect(new URL(page.url()).pathname, await j.say(page)).toBe('/login')
  await signInWithPin(page, j.inst.local())
  expect(await j.say(page)).toContain('helperbot')
})

flow('a. new install: nothing is set up yet; the first page names the command that sets a PIN, then asks for that PIN by itself', async j => {
  const { page } = await j.open()
  await page.goto(`${j.inst.local()}/`)
  await page.locator('#firstpin').waitFor({ state: 'visible' })
  expect(await j.say(page)).toContain('seeyourai auth pin')
  await expect(page.locator('#code').isVisible()).resolves.toBe(false) // a code is refused at localhost
  await setPin(j.inst.home) // what the command does
  await page.locator('#pin').waitFor({ state: 'visible', timeout: 10_000 })
  await page.fill('#pin', PIN)
  await page.click('#pinBtn')
  await page.waitForURL(u => !u.pathname.startsWith('/login'))
  await settle(page)
  expect(await j.say(page)).toContain('helperbot')
})

// Still off: a way in with no terminal at all needs a new sign-in rule.
todo('a. new install: nothing is set up yet, and the owner at localhost can get in without a terminal', async j => {
  const { page } = await j.open()
  await page.goto(`${j.inst.local()}/`)
  await settle(page)
  const said = await j.say(page)
  // Today: a bare {"error":"sign-in is required"}; the login page says to run `seeyourai auth pin` in a terminal.
  expect(said, said).not.toMatch(/sign-in is required"|terminal/i)
  // The owner expects a way to choose a PIN (or get a one-time code) on this very page.
  await expect(page.locator('input[type="password"], input[inputmode="numeric"]').first().isVisible(), said).resolves.toBe(true)
})

todo('a. new install: after signing in at localhost the owner can add this computer\'s passkey without a terminal', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/access')
  const said = (await page.locator('body').innerText()).replace(/\s+/g, ' ')
  // Today: "at a terminal on this Mac run seeyourai auth browser to sign it in with Touch ID".
  expect(said).not.toContain('seeyourai auth browser')
  expect(said).toMatch(/Add (a )?(Touch ID|passkey)|Set up (Touch ID|a passkey)/i)
})

// ---------------------------------------------------------------- b. step-up: "confirm it is you"

flow('b. step-up: past the everyday window (12 hours in Locked), the computer itself still starts an agent, and "It\'s me" unlocks the rest in place', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/bot/helperbot')
  await ageSessions(j.inst.home, LOCAL_WINDOW_MS + 1000)
  await page.reload()
  // At the computer itself an old sign-in keeps everything but Terminal-level and Owner: no sheet to start an agent.
  await page.getByRole('button', { name: 'Start helperbot' }).click()
  await until(() => j.inst.sessions.has('helperbot'), true)
  await expect(page.locator(SHEET_SECRET).isVisible()).resolves.toBe(false)
  // The menu offers to unlock the rest: the same sheet, in place; then the offer is gone, no reload.
  await openAccount(page)
  await page.locator('[data-testid="access-unlock"]').click()
  await page.locator(SHEET_SECRET).waitFor({ state: 'visible', timeout: 10_000 })
  await confirmInSheet(page)
  await expect(page.locator('[data-testid="owner-confirmed"] > span').first().innerText()).resolves.toBe('Confirmed: Owner actions open for 5 minutes')
  await until(async () => page.locator('[data-testid="access-unlock"]').isVisible(), false)
  await expect(page.locator('[data-testid="account-line"]').innerText()).resolves.toBe('Owner')
  await expect(page.locator('[data-testid="access-signout"]').isVisible()).resolves.toBe(true)
})

flow('b. step-up: a wrong PIN says so and keeps the sheet open', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/bot/helperbot')
  await ageSessions(j.inst.home, LOCAL_WINDOW_MS + 1000)
  await page.reload()
  // Nothing on the page opens the sheet by itself; the owner's own tap on a guarded action does (Unlock in the account menu).
  await expect(page.locator(SHEET_SECRET).isVisible()).resolves.toBe(false)
  await openAccount(page)
  await page.locator('[data-testid="access-unlock"]').click()
  await page.locator(SHEET_SECRET).fill('000000')
  await page.getByRole('button', { name: 'Sign in and continue' }).click()
  await page.locator('[data-testid="owner-signin-error"]').waitFor({ state: 'visible', timeout: 10_000 })
  await expect(page.locator(SHEET_SECRET).isVisible()).resolves.toBe(true)
})

todo('b. step-up: past 5 minutes, opening an agent\'s Terminal offers to sign in again in place', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/')
  await ageSessions(j.inst.home, LOCAL_WINDOW_MS + 1000)
  await page.goto(`${j.inst.local()}/terminal?bot=helperbot`)
  await settle(page)
  // Today: the page says "confirm it is you" and nothing on it can.
  await page.locator(SHEET_SECRET).waitFor({ state: 'visible', timeout: 10_000 })
  await confirmInSheet(page)
  await until(async () => (await j.say(page)).includes('confirm it is you'), false)
})

todo('b. step-up: past 5 minutes, the Sign-in & devices page offers to sign in again in place', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/')
  await ageSessions(j.inst.home, LOCAL_WINDOW_MS + 1000)
  await page.goto(`${j.inst.local()}/access`)
  await settle(page)
  // Today: "confirm it is you" as text in each box, and no sheet (the sheet only answers a refused tap, not a refused page).
  await page.locator(SHEET_SECRET).waitFor({ state: 'visible', timeout: 10_000 })
  await confirmInSheet(page)
  await until(async () => (await j.say(page)).includes('confirm it is you'), false)
})

// ---------------------------------------------------------------- c. a phone pairs and becomes Owner

flow('c. a phone asks to pair, the owner approves it and makes it Owner, and it can then do an owner action', async j => {
  await setPin(j.inst.home)
  const owner = (await j.open()).page
  // Make Owner asks the owner to confirm in a browser dialog.
  owner.on('dialog', d => void d.accept())
  await signInWithPin(owner, j.inst.local(), '/access')

  // The phone, on the network, at the https address (the dashboard sends plain http there to https).
  const phone = (await j.open({ phone: true })).page
  await phone.goto(`${j.inst.remote()}/`)
  await settle(phone)
  expect(phone.url(), await j.say(phone)).toContain('/login')
  // Opening the page asks for nothing; the button sends the request (a code and a QR to scan from a signed-in phone).
  await phone.locator('#askBtn').click()
  await phone.locator('#waitbox').waitFor({ state: 'visible', timeout: 10_000 })
  const code = (await phone.locator('#waitCode').innerText()).replace(/\s+/g, '')
  expect(code).toMatch(/^[A-Z0-9]{4}$/)

  // The owner sees the request with that code (the phone shows it to be checked) and approves it.
  await owner.reload()
  await settle(owner)
  const row = owner.locator('div', { hasText: code }).filter({ has: owner.getByRole('button', { name: 'Approve', exact: true }) }).last()
  await row.getByRole('button', { name: 'Approve', exact: true }).click()
  // The phone is let in by itself.
  await phone.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 30_000 })

  // Approved is not Owner: switching Terminal on is the owner's alone, and the phone is told so.
  const ownerAction = () => phone.evaluate(async () => {
    const r = await fetch('/api/access/terminal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) })
    return { status: r.status, body: await r.text() }
  })
  expect((await ownerAction()).status, 'an approved phone is not Owner yet').toBe(403)

  // The approved device shows in the owner's list, with Make Owner.
  await owner.reload()
  await settle(owner)
  await owner.getByRole('button', { name: 'Make Owner' }).first().click()
  await owner.getByText(/is now Owner for 30 days/).first().waitFor({ state: 'visible', timeout: 15_000 })

  // Owner is not enough to switch Terminal on: it asks the phone to confirm it is the owner (a sign-in under 5 minutes old).
  const confirm = await ownerAction()
  expect(confirm.status, confirm.body).toBe(403)
  expect(JSON.parse(confirm.body).reason, 'asks to confirm it is you').toBe('confirm-it-is-you')

  // The owner allows the PIN from other devices (Access > remote sign-in); the phone signs in again with it, the call the confirm sheet makes, and the same action then works.
  await updateAuth(join(j.inst.home, 'auth'), st => ({ ...st, remoteSignIn: { ...st.remoteSignIn, pin: true } }))
  const signedIn = await phone.evaluate(async pin => (await fetch('/auth/pin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) })).status, PIN)
  expect(signedIn, 'the PIN confirms it').toBe(200)
  const answer = await ownerAction()
  expect(answer.status, answer.body).toBe(200)
}, { https: true, timeout: 90_000 })

// ---------------------------------------------------------------- d. restart

flow('d. restart: the dashboard comes back over the same home, the owner is still in, and the agents can be started', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/bot/helperbot')
  // The agent was running; the computer restarts: the dashboard stops and tmux is gone.
  j.inst.sessions.add('helperbot')
  await j.inst.stop()
  await j.inst.start()
  expect(j.inst.sessions.size, 'nothing of the agents survives a restart').toBe(0)

  await page.goto(`${j.inst.local()}/bot/helperbot`)
  await settle(page)
  // Still signed in: the sign-in is in the home, not in the dashboard's memory.
  expect(new URL(page.url()).pathname, await j.say(page)).toBe('/bot/helperbot')
  await page.getByRole('button', { name: 'Start helperbot' }).click()
  await until(() => j.inst.sessions.has('helperbot'), true)
})

flow('d. restart: after the restart the owner can still sign in with the PIN (nothing needs a terminal)', async j => {
  await setPin(j.inst.home)
  await j.inst.stop()
  await j.inst.start()
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local())
  expect(await j.say(page)).toContain('helperbot')
})

todo('d. restart: one action brings every agent back after a restart (Start all)', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/')
  await j.inst.stop()
  await j.inst.start()
  await page.goto(`${j.inst.local()}/`)
  await settle(page)
  await page.getByRole('button', { name: /start all/i }).click()
  await until(() => j.inst.sessions.has('helperbot'), true)
})

flow('e. a new agent: after Create, at the foot of a long form, the screen shows how its start goes', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/new')
  await page.locator('[data-testid="create"]').scrollIntoViewIfNeeded()
  expect(await page.evaluate<number>('scrollY'), 'the form is longer than the window').toBeGreaterThan(0)
  // Where Create goes, without making an agent.
  await page.evaluate("history.pushState(null, '', '/new?made=helperbot'); dispatchEvent(new PopStateEvent('popstate'))")
  await page.locator('[data-testid="progress"]').waitFor()
  await until(() => page.evaluate<number>('scrollY'), 0, 3_000)
})

flow('f. read on one device: a message read at the computer goes from the phone and is no longer unread there; the next one stays', async j => {
  await setPin(j.inst.home)
  const chat = chatOf(j.inst.home, 'helperbot')
  await chat.say('voice', 'An earlier hello.')
  // The other device: its own browser with its own sign-in, asking what the Android app asks.
  const phone = await j.open()
  await signInWithPin(phone.page, j.inst.local(), '/unread')
  type Page1 = { cursor: string; items: { id: string }[]; reads?: { id: string }[] }
  const feed = (cursor = '', wait = 0) => phone.page.evaluate<Page1>(`fetch('/api/notify/feed?reads=1&cursor=${cursor}&waitMs=${wait}').then(r => r.json())`)
  const first = await feed()
  const { id } = (await chat.say('voice', 'The report is ready.'))!
  const got = await feed(first.cursor, 10_000)
  expect(got.items.map(i => i.id)).toEqual([id])

  const { page } = await j.open()
  const held = feed(got.cursor, 20_000)
  await signInWithPin(page, j.inst.local(), '/bot/helperbot/chat')
  await page.getByText('The report is ready.').first().waitFor()
  await page.mouse.wheel(0, 40)
  // The chat's lines come one by one, so an earlier message may be told first.
  let read = await held
  if (read.reads?.[0]?.id !== id) read = await feed(read.cursor, 10_000)
  expect(read.reads?.map(m => m.id), await j.say(page)).toEqual([id])
  const unread = () => phone.page.evaluate<string | undefined>(`fetch('/api/bots').then(r => r.json()).then(d => d.bots[0].read && d.bots[0].read.id)`)
  expect(await unread()).toBe(id)
  // The person walks away with the chat open: what comes then keeps its notification.
  await page.close()
  const next = (await chat.say('voice', 'And one more thing.'))!
  const after = await feed(read.cursor, 10_000)
  expect([after.items.map(i => i.id), after.reads]).toEqual([[next.id], undefined])
  expect(await unread()).toBe(id)
})

flow('g. a Claude cloud account from a phone: each refusal says why and keeps what was typed, an unprotected branch needs a yes, and the token is shown nowhere', async j => {
  const TOKEN = 'sk-ant-oat01-EXAMPLE0000000000000000000000000000000000', REPO = 'https://github.com/example/shop'
  const typed = { label: 'you@example.com', name: 'main', repo: REPO, address: 'https://api.anthropic.com/v1/claude_code/routines/trig_EXAMPLE/fire', token: TOKEN, model: 'opus' }
  await setPin(j.inst.home)
  const { page } = await j.open()
  await page.setViewportSize({ width: 390, height: 844 })
  // Everything the daemon answers and logs, and what the page prints, from here on.
  const out: string[] = [], reading: Promise<unknown>[] = []
  page.on('response', r => { if (new URL(r.url()).pathname.startsWith('/api/')) reading.push(r.text().then(t => out.push(t), () => {})) })
  page.on('console', m => out.push(m.text()))
  const spies = (['log', 'warn', 'error'] as const).map(k => spyOn(console, k).mockImplementation((...a) => { out.push(a.map(String).join(' ')) }))
  try {
    await signInWithPin(page, j.inst.local(), '/machines')
    const box = (k: string) => page.locator(`#cloud-${k}`)
    const add = page.getByRole('button', { name: 'Add the account' })
    const error = page.getByTestId('add-cloud-error'), accept = page.getByTestId('add-cloud-accept')
    const accounts = () => page.evaluate<{ repos: unknown[] }[]>("fetch('/api/workers').then(r => r.json()).then(d => d.cloud)")
    const refused = async (words: string, now = typed) => {
      await add.click()
      await error.filter({ hasText: words }).waitFor()
      // In sight without a scroll, with every field as it was.
      const at = (await error.boundingBox())!
      expect(at.y >= 0 && at.y + at.height <= 844 && at.x >= 0 && at.x + at.width <= 390, JSON.stringify(at)).toBe(true)
      for (const [k, v] of Object.entries(now)) expect(await box(k).inputValue(), k).toBe(v)
      expect(await accounts()).toEqual([])
    }
    await page.getByTestId('add-cloud').click()
    expect(await box('token').getAttribute('type')).toBe('password')
    for (const [k, v] of Object.entries(typed)) await box(k).fill(v)

    // The token put into the wrong box is not kept in the browser and the address there stays: a reload brings back the harmless fields only, Cancel nothing.
    const stored = () => page.evaluate<string>('JSON.stringify([{ ...sessionStorage }, { ...localStorage }])')
    await box('address').fill(TOKEN)
    expect((await stored()).includes(TOKEN), 'the token was stored').toBe(false)
    await page.reload()
    await page.getByTestId('add-cloud').click()
    expect([await box('label').inputValue(), await box('repo').inputValue(), await box('address').inputValue(), await box('token').inputValue()]).toEqual([typed.label, typed.repo, typed.address, ''])
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByTestId('add-cloud').click()
    expect([await box('label').inputValue(), await box('repo').inputValue()]).toEqual(['', ''])
    for (const [k, v] of Object.entries(typed)) await box(k).fill(v)

    // Half of it on another line, as a phone's copy can give; then the other box's text. GitHub is not asked.
    for (const token of [`${TOKEN.slice(0, 20)} ${TOKEN.slice(20)}`, typed.address]) {
      await box('token').fill(token)
      await refused('That is not a token', { ...typed, token })
    }
    expect(j.inst.github.asked).toEqual([])
    await box('token').fill(TOKEN)

    j.inst.github.private = false
    await refused('The repo is public')
    expect(await accept.isVisible(), 'a public repo cannot be accepted').toBe(false)

    Object.assign(j.inst.github, { private: true, protected: false })
    await refused('Its default branch is not protected')
    expect(await add.isDisabled(), 'not without the yes').toBe(true)
    // The yes is for that repo: another one is asked about again.
    await accept.getByRole('switch').click()
    await box('repo').fill(`${REPO}2`)
    expect(await accept.isVisible()).toBe(false)
    await box('repo').fill(REPO)
    await refused('Its default branch is not protected')
    await accept.getByRole('switch').click()
    expect(await error.isVisible()).toBe(false)
    await add.click()
    await page.waitForURL(u => u.pathname === '/machines/cloud.main')
    await page.getByText('Its default branch is not protected: a session could push to it. You accepted that.').waitFor()
    expect(await j.say(page)).toContain('Claude cloud · you@example.com')

    // A good one, on the account's own page.
    j.inst.github.protected = true
    await page.getByRole('button', { name: 'Add a repo' }).click()
    await box('repo').fill('https://github.com/example/garden')
    await box('address').fill(typed.address)
    expect(await box('token').inputValue()).toBe('')
    await box('token').fill(TOKEN)
    await page.getByRole('button', { name: 'Add the repo' }).click()
    await page.getByTestId('cloud-repo-example/garden').waitFor()
    expect((await accounts())[0]!.repos).toEqual([{ repo: REPO, model: 'opus', on: true, mainNotProtected: true }, { repo: 'https://github.com/example/garden', on: true }])

    // The token: in the accounts file, and in no answer, log line, page or thing the browser keeps.
    expect(await Bun.file(join(j.inst.home, 'auth', 'cloud-accounts.json')).text()).toContain(TOKEN)
    await settle(page)
    out.push(await page.content(), page.url(), await page.evaluate<string>('JSON.stringify([{ ...sessionStorage }, { ...localStorage }])'))
    await Promise.all(reading)
    const said = out.join('\n')
    expect(said, 'the refusals and the log are in what was read').toMatch(/branch-not-protected[\s\S]*CLAUDE CLOUD 'main'/)
    for (const part of [TOKEN, TOKEN.slice(20)]) expect(said.includes(part), 'the token was shown').toBe(false)
  } finally { for (const s of spies) s.mockRestore() }
})

export type { Journey }
