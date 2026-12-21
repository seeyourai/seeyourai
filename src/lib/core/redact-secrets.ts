// Taking a known key out of a text before it is logged or sent. For a text whose secrets are not known: mask-secrets.ts.

const KEY_RE = /sk-ant-[A-Za-z0-9_-]+/g

/** `text` with every Anthropic key, and each of `secrets`, replaced. For logs, status, transcript, errors. */
export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join('[redacted]')
  return out.replace(KEY_RE, 'sk-ant-[redacted]')
}
