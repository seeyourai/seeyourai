// The words for what this computer can sign in with. Pure (no node), so the dashboard page and the
// daemon say the same thing. Describes only; it changes nobody's access.

export type SignInMethod = 'passkey' | 'pin' | 'password'

export interface SignInHave {
  /** The ways that can work from this request (a PIN or password that is only for this computer is left out elsewhere). */
  methods: SignInMethod[]
  /** What is set up at all, wherever it can be used. */
  setUp: { pin: boolean; password: boolean; passkeys: number }
  /** One plain sentence about it, for the page and the terminal. */
  text: string
}

const joinOr = (xs: string[]): string => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`)

/** The sentence: what is missing, what to use instead, or how to set one up at this computer. */
export function signInText(setUp: SignInHave['setUp'], methods: SignInMethod[]): string {
  const missing: string[] = []
  if (!setUp.pin) missing.push('PIN')
  if (!setUp.password) missing.push('password')
  if (setUp.passkeys === 0) missing.push('passkey')
  if (!setUp.pin && !setUp.password && setUp.passkeys === 0) {
    return 'Nothing to sign in with is set up on this computer yet. At this computer, run: seeyourai auth pin'
  }
  const label = (m: SignInMethod) => (m === 'pin' ? 'PIN' : m)
  const use = methods.length ? `use your ${joinOr(methods.map(label))}` : 'sign in at this computer itself'
  const lead = missing.length ? `No ${joinOr(missing)} is set on this computer; ` : 'This computer has a PIN, a password and a passkey; '
  const gap = methods.length < (setUp.pin ? 1 : 0) + (setUp.password ? 1 : 0) + (setUp.passkeys > 0 ? 1 : 0)
    ? ' (the rest only work at this computer itself)'
    : ''
  return `${lead}${use}${gap}.`
}
