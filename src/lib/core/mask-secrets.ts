// Kept apart from telemetry.ts so a small process (a channel server) can mask secrets without
// loading the transcript readers.

// Mask literal secret VALUES, wherever they appear in a surfaced string, with the kind of
// secret it was (`[redacted: GitHub token]`). Not a
// redaction of structure — tool names, file paths and ordinary args pass
// through untouched; only strings SHAPED like a credential are masked, because a
// key on screen leaks through a screenshot no matter whose network it is.
const redacted = (kind: string) => `[redacted: ${kind}]`

// What `\bsk-(?!ant-)[A-Za-z0-9_-]*?[A-Za-z0-9]{16,}` matches, in linear time: as a regex it rescans the rest of
// the run from every `sk-` in it. Each run of key characters is walked once, its starts and long parts together.
export function* openAiKeys(s: string): Generator<string> {
  for (const [run] of s.matchAll(/[A-Za-z0-9_-]+/g)) {
    const long = /[A-Za-z0-9]{16,}/g
    const start = /\bsk-(?!ant-)/g
    let part = long.exec(run)
    for (let m = start.exec(run); m && part; m = start.exec(run)) {
      while (part && part.index < m.index + 3) part = long.exec(run)
      if (!part) break
      const end = part.index + part[0].length
      yield run.slice(m.index, end)
      start.lastIndex = end
    }
  }
}
// What `\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{7,}\.[A-Za-z0-9_-]{16,}` matches, in linear time: as a regex it reads the rest of a run
// again from every `eyJ` in it. Here each run is looked at once as a token's first part, from the first `eyJ` in it.
export function* jwts(s: string): Generator<string> {
  if (!s.includes('.eyJ')) return
  const rest = /\.eyJ[A-Za-z0-9_-]{7,}\.[A-Za-z0-9_-]{16,}/y
  for (const m of s.matchAll(/[A-Za-z0-9_-]{13,}/g)) {
    const at = m[0].search(/\beyJ[A-Za-z0-9_-]{10}/)
    if (at < 0) continue
    rest.lastIndex = m.index + m[0].length
    const r = rest.exec(s)
    if (r) yield m[0].slice(at) + r[0]
  }
}
// `sure` marks a provider's own token shape or a private key block: what a check may stop a commit over.
// Its pattern is tighter than the masking one where that one would also match prose or a placeholder.
const SECRET_PATTERNS: { re: RegExp; label: string; sure?: RegExp | ((s: string) => Iterable<string>) }[] = [
  { re: /\bsk-ant-[A-Za-z0-9_-]{8,}/g, label: redacted('Anthropic key'), sure: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { re: /\bsk-[A-Za-z0-9_-]{16,}/g, label: redacted('OpenAI key'), sure: openAiKeys },
  { re: /\bghp_[A-Za-z0-9]{16,}/g, label: redacted('GitHub token'), sure: /\bghp_[A-Za-z0-9]{16,}/g },
  { re: /\bgh[ousr]_[A-Za-z0-9]{30,}/g, label: redacted('GitHub token'), sure: /\bgh[ousr]_[A-Za-z0-9]{30,}/g },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, label: redacted('GitHub token'), sure: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{8,}/g, label: redacted('Slack token'), sure: /\bxox[baprs]-[A-Za-z0-9-]{8,}/g },
  { re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g, label: redacted('Stripe key'), sure: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, label: redacted('AWS key'), sure: /\bAKIA[0-9A-Z]{16}\b/g },
  { re: /\bxai-[A-Za-z0-9]{40,}/g, label: redacted('xAI key'), sure: /\bxai-[A-Za-z0-9]{40,}/g },
  { re: /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, label: redacted('Telegram bot token'), sure: /\b\d{6,}:AA[A-Za-z0-9_-]{28,}/g },
  { re: /\beyJ[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, label: redacted('JWT'), sure: jwts },
  { re: /\$argon2(?:id|i|d)\$[A-Za-z0-9$=,+/-]{20,}/g, label: redacted('password hash'), sure: /\$argon2(?:id|i|d)\$v=\d+\$[A-Za-z0-9$=,+/-]{20,}/g },
  // Generic "KEY=value" / "token: value" assignments with a long opaque value: the name stays.
  { re: /((?:api[_-]?key|secret|token|password|passwd|bearer)\s*[=:]\s*)([A-Za-z0-9_\-./+]{12,})/gi, label: '$1[redacted]' },
]

// Secrets as a COMMAND LINE carries them: a credential given by a flag, a URL or a pipe. Always on.
const ARG = `(?:"[^"]*"|'[^']*'|[^\\s'"]+)`
const COMMAND_PATTERNS: { re: RegExp; label: string }[] = [
  // https://user:password@host: the scheme and host stay. The name may be empty (redis://:password@host), and an @ in the password does not end it.
  { re: /(\b[a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/:@]*:[^\s/@]+@(?:[^\s/@"'`<>,;)]+@)*/gi, label: '$1[redacted]@' },
  { re: /\b((?:proxy-)?authorization\s*[:=]\s*(?:(?:bearer|basic|token)\s*)?)[^\s'"]+/gi, label: '$1[redacted]' },
  { re: /\b(bearer\s+)[A-Za-z0-9._~+\/=-]{8,}/gi, label: '$1[redacted]' },
  // --password x, --password=x, --token ..., --api-key ...
  { re: new RegExp(`(--?(?:password|passwd|pass|token|secret|api-?key|auth-?token|auth)(?:=|\\s+))${ARG}`, 'gi'), label: '$1[redacted]' },
  // a bare --key: only a value long enough to be one (`sort --key=2` is a column)
  { re: new RegExp(`(--?key(?:=|\\s+))(?=[^\\s'\"]{6,}|\"[^\"]{6,}\"|'[^']{6,}')${ARG}`, 'gi'), label: '$1[redacted]' },
  // mysql -pSECRET, mysql -p SECRET, sshpass -p SECRET (the flag's value is the password).
  { re: new RegExp(`(\\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\\b[^\\n|;&]{0,2000}?\\s-p)(?:\\s*)(?!-)${ARG}`, 'gi'), label: '$1[redacted]' },
  // curl -u user:pass, curl --user user:pass
  { re: new RegExp(`(\\bcurl\\b[^\\n|;&]{0,2000}?\\s(?:-u|--user)(?:=|\\s+))${ARG}`, 'gi'), label: '$1[redacted]' },
  // echo SECRET | sudo -S
  { re: new RegExp(`(\\b(?:echo|printf)\\s+(?:-[a-zA-Z]+\\s+)*)${ARG}(\\s*\\|\\s*sudo\\s+-S\\b)`, 'g'), label: '$1[redacted]$2' },
  // docker login -u me -p x (only `login`: `docker run -p 8080:80` is a port)
  { re: new RegExp(`(\\bdocker\\s+login\\b[^\\n|;&]{0,2000}?\\s(?:-p|--password)(?:=|\\s+))${ARG}`, 'gi'), label: '$1[redacted]' },
  // redis-cli -a x
  { re: new RegExp(`(\\bredis-cli\\b[^\\n|;&]{0,2000}?\\s-a\\s+)${ARG}`, 'gi'), label: '$1[redacted]' },
  // htpasswd -b file user x
  { re: new RegExp(`(\\bhtpasswd\\b(?:\\s+-[a-zA-Z]+)*\\s+${ARG}\\s+${ARG}\\s+)${ARG}`, 'gi'), label: '$1[redacted]' },
  // npm: _authToken npm_x (the space form; the = form is an assignment)
  { re: /(_authToken\s+)\S+/gi, label: '$1[redacted]' },
  // a Telegram bot token inside a URL: /bot123456:AAAA...
  { re: /(\/bot)\d{6,}:[A-Za-z0-9_-]{30,}/g, label: '$1[redacted]' },
  // Slack incoming-webhook URLs carry their secret in the path.
  { re: /hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g, label: 'hooks.slack.com/services/[redacted]' },
  // a secret in a query string: ?key=x, &token=x, &access_token=x
  { re: /([?&](?:key|api_?key|token|access_token|auth|sig|signature|secret|password)=)[^&\s'"#]+/gi, label: '$1[redacted]' },
  // JSON: "password":"x", "client_secret": "x", "api_token":"x" (any key with pass/secret/token in it)
  { re: /("[^"\s]{0,200}(?:pass|secret|token)[^"\s]{0,200}"\s*:\s*)"[^"]*"/gi, label: '$1"[redacted]"' },
]

// A private key block. With an END, everything up to it goes. Without one (cut off, or the header is only named in prose),
// only the lines directly after the header that can be part of a key: what is said after it stays.
export const KEY_BEGIN = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----/
export const KEY_END = /-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----/
/** What something that printed a block may put before each of its lines: a quote mark, a line number. */
const LINE_FRONT = /^[ \t]*(?:>[ \t]?){0,3}(?:\d{1,6}(?:[ \t]{0,4}[:|\u2192]|\t)[ \t]{0,4})?["'`]?/
/** A whole line of a block: base64 or one of its headers, and what may close a quoted line. */
const KEY_LINE = /^(?:[A-Za-z0-9+/=]*|(?:Proc-Type|DEK-Info|Version|Comment|Charset|Hash|MessageID): [^\\]*)(?:\\[rn]|["'`, \t\r])*$/
export const isKeyLine = (line: string): boolean => KEY_LINE.test(line.replace(LINE_FRONT, ''))

/** How much of `t`, which follows a header that has no END, is key material. */
function keyLength(t: string): number {
  // Lines as they are, or as they are written inside a JSON string.
  const breaks = /\r?\n|(?:\\r)?\\n/g
  let from = 0, length = 0
  while (from <= t.length) {
    const br = breaks.exec(t)
    const line = t.slice(from, br ? br.index : t.length)
    const bare = line.replace(LINE_FRONT, '')
    const whole = KEY_LINE.test(bare)
    // A line that only begins with key material: a key written on one line, or with something after it.
    const some = whole ? null : /^(?:[ \t]*[A-Za-z0-9+/=]{16,})+(?:[ \t]+[A-Za-z0-9+/=]+$)?/.exec(bare)
    if (whole && bare.trim()) length = from + line.length
    else if (some) length = from + line.length - bare.length + some[0].length
    if (!whole || !br) break
    from = br.index + br[0].length
  }
  return length
}

export function maskPrivateKeys(s: string): string {
  if (!s.includes('-----BEGIN ')) return s
  const begin = new RegExp(KEY_BEGIN, 'g')
  let out = '', done = 0
  for (let m = begin.exec(s); m; m = begin.exec(s)) {
    const after = m.index + m[0].length
    // Its END is looked for only up to the next BEGIN, so many headers cost no more than one.
    const next = s.indexOf('-----BEGIN ', after)
    const rest = s.slice(after, next < 0 ? s.length : next)
    const end = KEY_END.exec(rest)
    const to = after + (end ? end.index + end[0].length : keyLength(rest))
    out += `${s.slice(done, m.index)}${redacted('private key')}`
    done = to
    begin.lastIndex = to
  }
  return out + s.slice(done)
}

// Stricter, for a short line on a lock screen, where hiding too much costs little: an assignment of
// ANY length to a name that sounds secret, and long opaque runs (hex, base64, anything token-like).
const STRICT_PATTERNS: { re: RegExp; label: string }[] = [
  { re: new RegExp(`\\b([A-Za-z0-9_.-]*(?:token|secret|passw(?:or)?d|passwd|pwd|pass(?:phrase)?|api[_-]?key|apikey|credential|private[_-]?key)[A-Za-z0-9_.-]*\\s*[=:]\\s*)${ARG}`, 'gi'), label: '$1[redacted]' },
  { re: new RegExp(`((?<![A-Za-z0-9])(?:[A-Za-z0-9]+[_.-])*(?:pass|passwd|password|passphrase|pwd|secret|token|key|apikey)(?:[_.-][A-Za-z0-9]+)*=)(?![\\[\\uE000])${ARG}`, 'gi'), label: '$1[redacted]' },
  { re: /\b[A-Fa-f0-9]{32,}\b/g, label: '[redacted]' },
  // a shorter opaque run (32+) counts when it MIXES letters and digits: a token, not a word.
  { re: /\b(?=[A-Za-z0-9+]*[A-Za-z])(?=[A-Za-z0-9+]*\d)[A-Za-z0-9+]{32,}={0,2}/g, label: '[redacted]' },
]

// After the named kinds, so a known key keeps its kind label.
const ENV_PATTERNS: { re: RegExp; label: string }[] = [
  // export DB_PASS=x, MY_PASSPHRASE=x, ADMIN_PWD=x, STRIPE_KEY=x: an env-style (UPPERCASE) name with a
  // secret-sounding word in it. Lowercase `key=value` (sort --key=2, echo key=value) is left for strict mode.
  { re: new RegExp(`((?<![A-Za-z0-9])(?:[A-Z0-9]+_){0,12}(?:PASS|PASSWD|PASSWORD|PASSPHRASE|PWD|SECRET|TOKEN|KEY|APIKEY)(?:_[A-Z0-9]+){0,20}=)(?![\\[\\uE000])${ARG}`, 'g'), label: '$1[redacted]' },
]

export function maskSecrets(s: string, o: { strict?: boolean } = {}): string {
  // First: a pattern below could take a header for a value and leave the key's lines.
  let out = maskPrivateKeys(s)
  for (const { re, label } of COMMAND_PATTERNS) out = out.replace(re, label)
  for (const { re, label } of SECRET_PATTERNS) out = out.replace(re, label)
  for (const { re, label } of ENV_PATTERNS) out = out.replace(re, label)
  if (o.strict) for (const { re, label } of STRICT_PATTERNS) out = out.replace(re, label)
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

// A private key block with key material after its header (also as written inside a JSON string), not the header line alone.
// Each header is looked at only up to the next one, so many of them cost no more than one.
const KEY_MATERIAL = /^(?:\\[rn]|\s|[A-Za-z-]{1,40}: [^\n\r\\]*(?=[\n\r\\]))*[A-Za-z0-9+/]{16,}/
function* keyBlocks(s: string): Generator<string> {
  const heads = s.matchAll(/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/g)
  for (let h = heads.next().value; h;) {
    const after = heads.next().value
    const body = KEY_MATERIAL.exec(s.slice(h.index + h[0].length, after?.index ?? s.length))
    if (body) yield h[0] + body[0]
    h = after
  }
}

/**
 * Like `secretKinds`, only the sure ones (no assignment or long-random-string guess), for a check that stops
 * something. A value with no digit is a placeholder (`ghp_xxxx…`, `sk-ant-your-key-here`), not a token.
 * Gives the values too, to tell an old one from a new one: they are never to be shown or logged.
 */
export const sureSecrets = (s: string): { kind: string; value: string }[] => [...eachSureSecret(s)]

/** The same one at a time: a text can hold millions, so whoever reads a stranger's text stops when it has enough. */
export function* eachSureSecret(s: string): Generator<{ kind: string; value: string }> {
  for (const { sure, label } of SECRET_PATTERNS) {
    if (!sure) continue
    const kind = label.replace(/^\[redacted: /, '').replace(/\]$/, '')
    if (typeof sure === 'function') { for (const value of sure(s)) if (/\d/.test(value)) yield { kind, value } }
    else for (const [value] of s.matchAll(sure)) if (/\d/.test(value)) yield { kind, value }
  }
  for (const value of keyBlocks(s)) yield { kind: 'private key', value }
}

/** The kinds of the sure secrets in `s`. */
export function sureSecretKinds(s: string): string[] {
  return [...new Set(sureSecrets(s).map(f => f.kind))]
}
