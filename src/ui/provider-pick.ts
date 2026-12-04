// What the bot page's "Runs on" fills in when a model is picked. No React and no DOM types,
// because the server-side typecheck reaches this file through the tests.

/**
 * The context field once a model is picked: its num_ctx when it says one, else what was
 * there. A stock model says none, and an emptied field takes BOT_PROVIDER_CONTEXT away.
 */
export const contextOnPick = (m: { name: string; numCtx?: number | null } | undefined, current: string): string => (m?.numCtx ? String(m.numCtx) : current)
