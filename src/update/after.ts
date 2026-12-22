// What follows the swap: the NEW code, in a fresh process of the swapped binary or checkout.

/**
 * Run the migrations, then, only when this run changed the code (or was forced), ask whether channels still work
 * here. Returns the migrations' exit code; the check never fails the update.
 */
export async function migrateAfterUpdate(
  run: readonly string[],
  o: { checkDelivery: boolean; out: (line: string) => void; env?: NodeJS.ProcessEnv },
): Promise<number> {
  const env = o.env ?? process.env
  const code = await Bun.spawn([...run, 'migrate'], { stdout: 'inherit', stderr: 'inherit', env }).exited
  if (code !== 0) {
    o.out('The update itself is done; the migrations did not finish. Run `seeyourai migrate` to see why and try again.')
    return code
  }
  if (!o.checkDelivery || env.SEEYOURAI_TEST_SANDBOX === '1') return code
  // A new Claude Code or harness may change whether channels work here: ask again (a few seconds, no model).
  await Bun.spawn([...run, 'delivery', 'check'], { stdout: 'inherit', stderr: 'ignore', env: { ...env, SEEYOURAI_AFTER_UPDATE: '1' }, timeout: 90_000, killSignal: 'SIGKILL' }).exited.catch(() => {})
  return code
}
