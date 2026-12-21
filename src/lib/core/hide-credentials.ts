// What may be shown of a URL that can have a password or token in it, or of text with an API key in it.

/** A secret typed into a URL may itself have / or @ in it, so when in doubt more is hidden. */
export function hideCredentials(text: string, mask = '***'): string {
  // An Anthropic API key, wherever it is in the text (a Claude Agent SDK agent's, pasted by hand).
  return hideUrlCredentials(text, mask).replace(/sk-ant-[A-Za-z0-9_-]+/g, mask)
}

function hideUrlCredentials(text: string, mask: string): string {
  return text.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s'"]+)/gi, (all, scheme: string, rest: string) => {
    const last = rest.lastIndexOf('@')
    if (last < 0) return all
    const authority = rest.split('/')[0]!
    const host = authority.slice(authority.lastIndexOf('@') + 1)
    // `@` only in the path: what is before it is a plain host, and what is after it is not.
    const isHost = (s: string) => /^([\w-]+(\.[\w-]+)+|localhost|\[[\da-f:]+\])(:\d+)?$/i.test(s)
    if (!authority.includes('@') && isHost(host) && !isHost(rest.slice(last + 1).split('/')[0]!)) return all
    // ssh://git@host: a user name.
    if (/^ssh:/i.test(scheme) && /^[\w.-]+@/.test(rest) && rest.indexOf('@') === last) return all
    return `${scheme}${mask}@${rest.slice(last + 1)}`
  })
}
