/** The page view shares the existing attachment route and its access checks. */
export const HTML_ATTACHMENT_QUERY = 'view=page'

/** The one sandbox an attachment page runs in, wherever it is shown (overlay, side pane, own window). */
export const HTML_ATTACHMENT_SANDBOX = 'allow-scripts'

/** The warning line shown above an attachment page, wherever it is shown. */
export const htmlAttachmentWarning = (agentName: string): string => `Page from ${agentName}. It can't use your dashboard; don't type passwords here.`

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * A small page for the page's own window: the warning bar over the same sandboxed iframe as the overlay's.
 * The server serves an attachment page only into an iframe, so a window cannot open its address directly; it opens this instead.
 * `src` must be absolute. It holds no script.
 */
export function htmlAttachmentWindowDoc(src: string, title: string, agentName: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>`
    + `<style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;font:14px system-ui,sans-serif}`
    + `p{margin:0;padding:8px 12px;background:#fff7e0;border-bottom:1px solid #d9c98a;color:#333}iframe{flex:1;border:0;background:#fff}</style></head>`
    + `<body><p>${esc(htmlAttachmentWarning(agentName))}</p><iframe title="${esc(title)}" src="${esc(src)}" sandbox="${HTML_ATTACHMENT_SANDBOX}" referrerpolicy="no-referrer"></iframe></body></html>`
}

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
