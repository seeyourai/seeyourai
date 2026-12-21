// What this computer has set up to sign in with, read from the sign-in file for a request. A refusal
// ("only the owner can change this") carries it, so the page can offer exactly those ways and the
// words never promise a PIN that is not there. It changes nobody's access: it only describes.

import { remoteSignInMethods, type AuthState } from './auth-store.ts'
import { signInText, type SignInHave, type SignInMethod } from './sign-in-text.ts'

export type { SignInHave, SignInMethod }

/** What `state` has, for a request that is (`local`) or is not from this computer itself. */
export function signInHave(state: Pick<AuthState, 'pinHash' | 'passwordHash' | 'credentials' | 'remoteSignIn'>, local: boolean): SignInHave {
  const remote = remoteSignInMethods(state)
  const setUp = { pin: state.pinHash !== null, password: state.passwordHash !== null, passkeys: state.credentials.filter(c => c.localOnly !== true || local).length }
  const methods: SignInMethod[] = []
  if (setUp.passkeys > 0) methods.push('passkey')
  if (setUp.pin && (local || remote.pin)) methods.push('pin')
  if (setUp.password && (local || remote.password)) methods.push('password')
  return { methods, setUp, text: signInText(setUp, methods) }
}

