// Which Claude account this computer is signed in with.

/** The whole email, or null when it cannot be told. Mask it (maskAccount) before anyone but the owner sees it. */
export async function signedInEmail(): Promise<string | null> {
  const { ClaudeLogin } = await import('./claude-login.ts' /* loaded only when asked: it starts a terminal */)
  const viaServer = (await new ClaudeLogin().status(true)).account
  if (viaServer) return viaServer
  // A computer with no agents' tmux server (a worker) or one whose server environment differs from the tick's
  // may not find the login that way: ask once more with this process's own environment and PATH.
  const own = await new ClaudeLogin({ botsEnv: async () => process.env as Record<string, string>, path: async () => process.env.PATH ?? '' }).status(true)
  return own.account ?? null
}
