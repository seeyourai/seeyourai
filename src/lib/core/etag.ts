/** Does the request's If-None-Match name this ETag? Weak and strong forms compare alike. */
export function etagMatches(req: Request, etag: string): boolean {
  const bare = (t: string) => t.trim().replace(/^W\//, '')
  return !!req.headers.get('if-none-match')?.split(',').some(t => bare(t) === bare(etag))
}
