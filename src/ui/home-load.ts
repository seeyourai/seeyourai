// What Home shows while the list of agents is read: loading, "can't reach <computer>" (with Retry), or the
// list. Pure, so the tests step it. A read that failed shows can't-reach at once; Retry shows loading again
// until the next read of the list has come back (`seq` counts the reads that came back).

export interface HomeRead { data: unknown | null; error: string | null; seq?: number }
export type HomeLoad = { kind: 'loading' } | { kind: 'cant-reach'; error: string } | { kind: 'loaded' }

/** `retryAt`: the `seq` when Retry was tapped, or null when it was not. */
export function homeLoad(read: HomeRead, retryAt: number | null = null): HomeLoad {
  if (read.data) return { kind: 'loaded' }
  if (!read.error) return { kind: 'loading' }
  if (retryAt !== null && (read.seq ?? 0) === retryAt) return { kind: 'loading' }
  return { kind: 'cant-reach', error: read.error }
}

/** The computer's name for the line: the page's own host name, without a port. */
export function computerLabel(host: string | undefined): string {
  const h = (host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  return h && h !== 'localhost' && h !== '127.0.0.1' ? h : 'this computer'
}
