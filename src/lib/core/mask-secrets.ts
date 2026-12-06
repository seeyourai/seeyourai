// Kept apart from telemetry.ts so a small process (a channel server) can mask secrets without
// loading the transcript readers.

// Mask literal secret VALUES, wherever they appear in a surfaced string. Not a
// redaction of structure — tool names, file paths and ordinary args pass
// through untouched; only strings SHAPED like a credential are masked, because a
// key on screen leaks through a screenshot no matter whose network it is.
const SECRET_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\bsk-ant-[A-Za-z0-9_-]{8,}/g, label: 'sk-ant-•••' },
  { re: /\bsk-[A-Za-z0-9_-]{16,}/g, label: 'sk-•••' },
  { re: /\bghp_[A-Za-z0-9]{16,}/g, label: 'ghp_•••' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, label: 'github_pat_•••' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{8,}/g, label: 'xox•-•••' },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, label: 'AKIA•••' },
  { re: /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, label: 'bot-token-•••' }, // Telegram bot token
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, label: 'jwt-•••' },
  // Generic "KEY=value" / "token: value" assignments with a long opaque value.
  { re: /((?:api[_-]?key|secret|token|password|passwd|bearer)\s*[=:]\s*)([A-Za-z0-9_\-./+]{12,})/gi, label: '$1•••' },
]

export function maskSecrets(s: string): string {
  let out = s
  for (const { re, label } of SECRET_PATTERNS) out = out.replace(re, label)
  return out
}
