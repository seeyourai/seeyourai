// Kept apart from telemetry.ts so a small process (a channel server) can mask secrets without
// loading the transcript readers.

// Mask literal secret VALUES, wherever they appear in a surfaced string, with the kind of
// secret it was (`[redacted: GitHub token]`). Not a
// redaction of structure — tool names, file paths and ordinary args pass
// through untouched; only strings SHAPED like a credential are masked, because a
// key on screen leaks through a screenshot no matter whose network it is.
const redacted = (kind: string) => `[redacted: ${kind}]`
const SECRET_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\bsk-ant-[A-Za-z0-9_-]{8,}/g, label: redacted('Anthropic key') },
  { re: /\bsk-[A-Za-z0-9_-]{16,}/g, label: redacted('OpenAI key') },
  { re: /\bghp_[A-Za-z0-9]{16,}/g, label: redacted('GitHub token') },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, label: redacted('GitHub token') },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{8,}/g, label: redacted('Slack token') },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, label: redacted('AWS key') },
  { re: /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, label: redacted('Telegram bot token') },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, label: redacted('JWT') },
  { re: /\$argon2(?:id|i|d)\$[A-Za-z0-9$=,+/-]{20,}/g, label: redacted('password hash') },
  // Generic "KEY=value" / "token: value" assignments with a long opaque value: the name stays.
  { re: /((?:api[_-]?key|secret|token|password|passwd|bearer)\s*[=:]\s*)([A-Za-z0-9_\-./+]{12,})/gi, label: '$1[redacted]' },
]

export function maskSecrets(s: string): string {
  let out = s
  for (const { re, label } of SECRET_PATTERNS) out = out.replace(re, label)
  return out
}

/** What kinds of secret `s` holds, by name (never the value): for a check that must stop, not mask. */
export function secretKinds(s: string): string[] {
  const kinds = new Set<string>()
  for (const { re, label } of SECRET_PATTERNS) {
    re.lastIndex = 0
    if (re.test(s)) kinds.add(label.startsWith('$1') ? 'key, token or password assignment' : label.replace(/^\[redacted: /, '').replace(/\]$/, ''))
    re.lastIndex = 0
  }
  return [...kinds]
}
