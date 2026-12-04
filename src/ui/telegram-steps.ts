// The checklist at the top of a bot's Telegram section: each step to a bot you can message on
// Telegram, whether it is done, and the one thing to do when it is not. In the order they can
// be done: the bot only hands out a pairing code once it is running with Telegram connected.
// Pure, and free of the page's types (api.ts uses the DOM), so tests check it directly.

/** What the steps read of the section's state (TelegramState in api.ts has these). */
export interface StepsState {
  hasToken: boolean
  enabled: boolean
  plugin: { state: 'installed' | 'disabled' | 'missing' }
  observed: { running: boolean; health: 'connected' | 'not-connected' | 'unknown'; detail: string } | null
  access: { dmPolicy: 'pairing' | 'allowlist' | 'disabled'; allowFrom: string[]; pending: { expired: boolean }[] }
}

/** A getMe test's answer (TelegramTest in api.ts). */
export type TokenTest = { ok: true; username: string } | { ok: false; reason: string }

export type StepId = 'plugin' | 'token' | 'tested' | 'on' | 'connected' | 'allowed'

export interface SetupStep {
  id: StepId
  label: string
  done: boolean
  /** The one thing to do, when it is not done. */
  todo?: string
  /** Its button, when the section has one for it. */
  action?: 'install' | 'test' | 'restart'
}

/**
 * The steps, from the section's state and the last getMe test of the SAVED token (a test of a
 * typed, unsaved token does not count). `connected` is what the fleet observes, not the config.
 */
export function telegramSteps(st: StepsState, savedTest: TokenTest | null): SetupStep[] {
  const plugin: SetupStep = st.plugin.state === 'installed'
    ? { id: 'plugin', label: 'Telegram plugin installed', done: true }
    : { id: 'plugin', label: 'Telegram plugin installed', done: false, action: 'install',
        todo: st.plugin.state === 'disabled' ? 'It is installed but turned off. Press "Turn plugin on" above.' : 'Press "Install plugin" above. Claude Code needs it to hear Telegram.' }

  const token: SetupStep = { id: 'token', label: 'Bot token saved', done: st.hasToken,
    todo: 'In Telegram, message @BotFather, send /newbot, and paste the token it gives you below.' }

  const tested: SetupStep = !st.hasToken
    ? { id: 'tested', label: 'Token works', done: false, todo: 'Save a token first.' }
    : savedTest?.ok
      ? { id: 'tested', label: `Token works (@${savedTest.username})`, done: true }
      : { id: 'tested', label: 'Token works', done: false, action: 'test',
          todo: savedTest ? `Telegram said: ${savedTest.reason}` : 'Press "Test connection".' }

  const on: SetupStep = { id: 'on', label: 'Telegram on', done: st.enabled, todo: 'Tick "Telegram on".' }

  const o = st.observed
  const connected: SetupStep = !st.enabled
    ? { id: 'connected', label: 'Connected', done: false, todo: 'Turn Telegram on, then restart the bot.' }
    : o?.health === 'connected'
      ? { id: 'connected', label: 'Connected', done: true }
      : st.plugin.state !== 'installed'
        ? { id: 'connected', label: 'Connected', done: false, todo: 'Install the plugin, then restart the bot.' }
        : !o?.running
          ? { id: 'connected', label: 'Connected', done: false, todo: 'Start the bot. Telegram starts with it.' }
          : o.health === 'unknown'
            ? { id: 'connected', label: 'Connected', done: false, todo: `Could not check: ${o.detail}` }
            : { id: 'connected', label: 'Connected', done: false, action: 'restart', todo: 'Restart the bot so it starts Telegram.' }

  const a = st.access
  const waiting = a.pending.filter(p => !p.expired).length
  const allowed: SetupStep = a.dmPolicy === 'disabled'
    ? { id: 'allowed', label: 'Someone can message it', done: false, todo: 'Nobody may message it: change "Who can message it" below.' }
    : a.allowFrom.length > 0
      ? { id: 'allowed', label: `Someone can message it (${a.allowFrom.length})`, done: true }
      : waiting > 0
        ? { id: 'allowed', label: 'Someone can message it', done: false, todo: 'Approve the code below that the bot sent you in Telegram.' }
        : a.dmPolicy === 'allowlist'
          ? { id: 'allowed', label: 'Someone can message it', done: false, todo: 'Add your Telegram user id below.' }
          : { id: 'allowed', label: 'Someone can message it', done: false, todo: 'Send your bot a message in Telegram. It answers with a code. Approve that code below.' }

  return [plugin, token, tested, on, connected, allowed]
}

/** How long ago, in a few words: for a pairing's age. */
export function ageOf(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return `${Math.round(s / 3600)} h ago`
}
