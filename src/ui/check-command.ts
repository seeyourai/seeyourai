// A schedule's `when:` check command, as the owner is shown it before approving. What is approved is the exact
// text (its hash), so nothing may be cut or hidden: every character is shown. Line breaks and tabs stay as they
// are; a character that would draw nothing, or would change how the rest is drawn (control characters, zero-width
// and direction marks), is shown as its code, ⟨U+202E⟩, so a command cannot look like something it is not.

/** Characters that draw nothing or reorder the text around them. Line feed and tab are kept as they are. */
const HIDDEN_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]/g

const code = (ch: string): string => `⟨U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`

/** The command with every hidden character made visible. Nothing is dropped or shortened. */
export function visibleCommand(command: string): string {
  return command.replace(HIDDEN_RE, code)
}

/** Does it hold a character that was made visible? The page says so next to it. */
export function hasHiddenChars(command: string): boolean {
  HIDDEN_RE.lastIndex = 0
  const hit = HIDDEN_RE.test(command)
  HIDDEN_RE.lastIndex = 0
  return hit
}
