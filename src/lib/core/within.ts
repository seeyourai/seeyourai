/** What `p` gives, or `late` when it takes longer than `ms`. `p` is not stopped: it goes on, and a failure after that is dropped. */
export async function within<T>(p: Promise<T>, ms: number | undefined, late: T): Promise<T> {
  if (ms === undefined) return p
  p.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<T>(done => { timer = setTimeout(() => done(late), ms) })])
  } finally {
    clearTimeout(timer)
  }
}
