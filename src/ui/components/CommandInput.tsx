// The slash-command input with autocomplete: ↑↓ to pick, Tab to complete. What a submit means
// is the caller's.

import { useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Command } from '../api.ts'
import { MODEL_CHOICES } from '../botcmd.ts'

export interface Completion { value: string; hint?: string }

// Argument completions, keyed by command name. A command belongs here only if
// its arguments come from a knowable, finite set. /compact takes free-form
// focus text and some commands take prose — completing those would fight the
// operator, so they are deliberately absent and fall through to no suggestions.
const ARG_COMPLETIONS: Record<string, Completion[]> = {
  model: MODEL_CHOICES.map(m => ({ value: m.value, hint: m.label.split('—')[1]?.trim() })),
}

/**
 * Suggestions for the half-typed command: the NAME before the first space (from the bot's own
 * inventory), after it the ARGUMENT, if the command has a known set. Matching is substring.
 * `prefix` is the token the caller replaces on accept.
 */
function completeCommand(raw: string, commands: Command[]): {
  kind: 'command' | 'arg'
  prefix: string
  items: Completion[]
} {
  const text = raw.startsWith('/') ? raw.slice(1) : raw
  const spaceAt = text.indexOf(' ')
  if (spaceAt === -1) {
    const p = text.toLowerCase()
    return {
      kind: 'command',
      prefix: text,
      items: commands
        .filter(c => c.name.toLowerCase().includes(p))
        .map(c => ({ value: c.name, hint: c.description || c.source })),
    }
  }
  const arg = text.slice(spaceAt + 1)
  const p = arg.toLowerCase()
  return {
    kind: 'arg',
    prefix: arg,
    items: (ARG_COMPLETIONS[text.slice(0, spaceAt)] ?? []).filter(o => o.value.toLowerCase().includes(p)),
  }
}

/** Apply a suggestion to the current input, returning the new input text. */
function applyCompletion(raw: string, kind: 'command' | 'arg', value: string): string {
  const text = raw.startsWith('/') ? raw.slice(1) : raw
  if (kind === 'arg') return `/${text.slice(0, text.indexOf(' '))} ${value}`
  // Leave the caret past a trailing space only when there is something to
  // complete next; otherwise the box looks like it wants an argument it has no
  // suggestions for.
  return ARG_COMPLETIONS[value] ? `/${value} ` : `/${value}`
}

export function CommandInput({ text, onChange, onSubmit, commands, disabled, placeholder, className, requireSlash }: {
  text: string
  onChange: (text: string) => void
  onSubmit: () => void
  commands: Command[]
  disabled?: boolean
  placeholder?: string
  className?: string
  /** Complete only when the text starts with `/`: the Terminal's box also carries answers to
   *  prompts and plain prose. */
  requireSlash?: boolean
}) {
  const [sel, setSel] = useState(0)
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const completing = !requireSlash || text.startsWith('/')
  const { kind, items } = useMemo(
    () => (completing ? completeCommand(text, commands) : { kind: 'command' as const, prefix: '', items: [] }),
    [completing, text, commands],
  )
  const shown = items.slice(0, 8)
  // `sel` is an index into a list that shrinks as you type; clamp rather than
  // reset so the highlight stays put while the list narrows around it.
  const active = Math.min(sel, Math.max(0, shown.length - 1))

  const take = (value: string) => {
    onChange(applyCompletion(text, kind, value))
    setSel(0)
    inputRef.current?.focus()
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (open && completing && shown.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSel((active + 1) % shown.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSel((active - 1 + shown.length) % shown.length); return }
      // Tab always completes. Enter completes only when the highlighted item is
      // not already what is typed — otherwise Enter on an exact match would
      // complete-in-place and swallow the send the operator meant.
      if (e.key === 'Tab' || (e.key === 'Enter' && shown[active]!.value !== completeCommand(text, commands).prefix)) {
        e.preventDefault()
        take(shown[active]!.value)
        return
      }
    }
    if (e.key === 'Enter') { e.preventDefault(); onSubmit(); return }
    if (e.key === 'Escape') { setOpen(false); return }
  }

  return (
    <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
      <input
        ref={inputRef}
        className={className ?? 'mono-sm'}
        style={{ width: '100%' }}
        placeholder={placeholder}
        value={text}
        disabled={disabled}
        onChange={e => { onChange(e.target.value); setSel(0); setOpen(true) }}
        onFocus={() => setOpen(true)}
        // A click on a suggestion blurs the input before the click lands,
        // so closing on blur immediately would cancel the selection.
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
      />
      {open && completing && shown.length > 0 && (
        <div
          className="card"
          style={{
            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20,
            marginTop: 4, padding: 4, maxHeight: 260, overflowY: 'auto',
          }}
        >
          {shown.map((c, i) => (
            <div
              key={c.value}
              onMouseDown={e => { e.preventDefault(); take(c.value) }}
              onMouseEnter={() => setSel(i)}
              style={{
                padding: '5px 8px', borderRadius: 5, cursor: 'pointer',
                background: i === active ? '#ffffff14' : 'transparent',
              }}
            >
              <span className="mono-sm">{kind === 'command' ? `/${c.value}` : c.value}</span>
              {c.hint && <span className="tiny faint" style={{ marginLeft: 8 }}>{c.hint}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
