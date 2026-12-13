/** The page view shares the existing attachment route and its access checks. */
export const HTML_ATTACHMENT_QUERY = 'view=page'

export function isHtmlAttachmentFrame(headers: Headers): boolean {
  return headers.get('sec-fetch-dest') === 'iframe' && headers.get('sec-fetch-site') === 'same-origin'
}

export function isHtmlAttachment(name: string): boolean {
  return /^[a-z0-9][a-z0-9_-]*\.html?$/i.test(name)
}

export const HTML_ATTACHMENT_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': "sandbox allow-scripts; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
}
