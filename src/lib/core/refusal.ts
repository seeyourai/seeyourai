// The answers a route gives over and over: never cached, and a refusal `{ error, ...more }`.

/** The header that keeps an answer out of every cache. */
export const NO_STORE = { 'cache-control': 'no-store' } as const

/** Response options for an answer that is never cached: `Response.json(body, nostore)`. */
export const nostore = { headers: NO_STORE }

/** A refusal or a failure, `{ error, ...more }`, never cached. */
export function no(error: string, status: number, more: object = {}): Response {
  return Response.json({ error, ...more }, { status, ...nostore })
}
