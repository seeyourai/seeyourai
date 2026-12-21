// One change at a time per agent, for code that reads a file, adds to it and writes it back (canvas taps, page notes).

const queue = new Map<string, Promise<unknown>>()
export function inTurn<T>(bot: string, fn: () => Promise<T>): Promise<T> {
  const run = (queue.get(bot) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => {})
  queue.set(bot, tail)
  void tail.then(() => { if (queue.get(bot) === tail) queue.delete(bot) })
  return run
}
