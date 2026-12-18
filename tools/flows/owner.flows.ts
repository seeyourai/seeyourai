// The owner's real journeys on a brand-new install, driven in a headless browser against
// the real dashboard in this process. Each fails when a path dead-ends. A journey that dead-ends
// TODAY is written as the owner expects it and marked `todo(...)` with its card in the name; it is
// skipped until its fix lands, then changed to `flow(...)`.
//
//   bun run flows                      the journeys
//   FLOWS_RUN_TODO=1 bun run flows     also the todo ones (they should fail, for the reason in their name)

import { expect } from 'bun:test'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { updateAuth } from '../../src/lib/access/auth-store.ts'
import { ageSessions, PIN, REPO, setPin, until } from './kit.ts'
import { flow, todo, type Journey } from './flow.ts'
import { LOCAL_WINDOW_MS } from '../../src/lib/access/scope-policy.ts'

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
  // The sign-in page asks for the owner's approval by itself (a code and a QR to scan from a signed-in phone).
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

// ---------------------------------------------------------------- e. commitments

/** `seeyourai board …` as the agent runs it in its own session: the real command, as a real process, on this home. */
async function asAgent(j: Journey, ...args: string[]): Promise<{ code: number; out: string }> {
  const dir = join(j.inst.root, 'helperbot')
  const p = Bun.spawn([process.execPath, join(REPO, 'src', 'cli.ts'), 'board', ...args], {
    cwd: dir, stdout: 'pipe', stderr: 'pipe',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: j.inst.root, SEEYOURAI_HOME: j.inst.home, BOT_NAME: 'helperbot', BOT_DIR: dir, TZ: 'UTC' },
  })
  const out = await new Response(p.stdout).text() + await new Response(p.stderr).text()
  return { code: await p.exited, out }
}

/** Type a message in helperbot's chat, send it, and give back the id the server saved it under. */
async function sayInChat(j: Journey, p: Page, text: string): Promise<string> {
  const box = p.locator('textarea:visible').first()
  await box.fill(text)
  const [sent] = await Promise.all([p.waitForResponse(r => r.url().endsWith('/send') && r.request().method() === 'POST'), box.press('Enter')])
  expect(sent.status(), await j.say(p)).toBe(200)
  return String(((await sent.json()) as { id?: string }).id)
}

const inDays = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

flow('e. commitments: the owner types a next step in chat, the agent keeps it as a card, and the owner moves its date and finishes it', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/bot/helperbot')
  // Hours after signing in, at the computer: the ordinary case, still the owner's own words.
  await ageSessions(j.inst.home, LOCAL_WINDOW_MS - 60 * 60_000)
  const id = await sayInChat(j, page, 'The shed is built. Next I have to book the electrician.')
  const made = await asAgent(j, 'commit', 'Book the electrician', '--who', 'you', '--due', inDays(2), '--from', id)
  expect(made.code, made.out).toBe(0)
  const card = /HELP-\d+/.exec(made.out)![0]
  await page.goto(`${j.inst.local()}/bot/helperbot/task/${card}`)
  await page.locator('[data-testid="commitment-actions"]').waitFor({ state: 'visible', timeout: 15_000 })
  expect(await j.say(page)).toContain('Next I have to book the electrician')
  await page.getByRole('button', { name: 'Later' }).click()
  await page.getByLabel('New due date').fill(inDays(20))
  await page.getByRole('button', { name: 'Move it' }).click()
  await until(async () => (await asAgent(j, 'show', card)).out.includes(`Later: due ${inDays(20)}`), true)
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await until(async () => /Status: Done/.test((await asAgent(j, 'show', card)).out), true)
})

flow('e. commitments: a sign-in past its window is not enough, for the words or for the card', async j => {
  await setPin(j.inst.home)
  const { page } = await j.open()
  await signInWithPin(page, j.inst.local(), '/bot/helperbot')
  const fresh = await sayInChat(j, page, 'Next I have to book the electrician.')
  const made = await asAgent(j, 'commit', 'Book the electrician', '--who', 'you', '--due', inDays(2), '--from', fresh)
  expect(made.code, made.out).toBe(0)
  const card = /HELP-\d+/.exec(made.out)![0]
  await ageSessions(j.inst.home, LOCAL_WINDOW_MS + 1000)
  const stale = await sayInChat(j, page, 'Next I have to wire money abroad.')
  const refused = await asAgent(j, 'commit', 'Wire money abroad', '--who', 'you', '--due', inDays(2), '--from', stale)
  expect(refused.code, refused.out).toBe(1)
  expect(refused.out).toContain('Owner level')
  // Done on the card opens "Confirm it's you" in place; with the PIN it goes through.
  await page.goto(`${j.inst.local()}/bot/helperbot/task/${card}`)
  await page.locator('[data-testid="commitment-actions"]').waitFor({ state: 'visible', timeout: 15_000 })
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.locator(SHEET_SECRET).waitFor({ state: 'visible', timeout: 10_000 })
  await confirmInSheet(page)
  await until(async () => /Status: Done/.test((await asAgent(j, 'show', card)).out), true)
})

export type { Journey }
