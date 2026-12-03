// A tiny argv parser. `valueFlags` take the next token, `boolFlags` stand alone, the rest are
// positionals; an unknown `--flag` throws.

export interface ParsedArgs {
  positionals: string[]
  values: Record<string, string>
  bools: Record<string, boolean>
}

export interface ArgSpec {
  valueFlags?: string[]
  boolFlags?: string[]
}

export function parseArgs(argv: string[], spec: ArgSpec = {}): ParsedArgs {
  const valueFlags = new Set(spec.valueFlags ?? [])
  const boolFlags = new Set(spec.boolFlags ?? [])
  const positionals: string[] = []
  const values: Record<string, string> = {}
  const bools: Record<string, boolean> = {}

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!
    if (tok.startsWith('--')) {
      const name = tok.slice(2)
      if (valueFlags.has(name)) {
        const val = argv[i + 1]
        if (val === undefined) throw new Error(`${tok} needs a value`)
        values[name] = val
        i++
      } else if (boolFlags.has(name)) {
        bools[name] = true
      } else {
        throw new Error(`unknown arg '${tok}'`)
      }
    } else {
      positionals.push(tok)
    }
  }

  return { positionals, values, bools }
}

/**
 * One command's part of the help: its lines, each with the deeper lines under it.
 * `path` is the command's words: ['bot'] is every `seeyourai bot …` line, ['bot', 'new'] the
 * `seeyourai bot new …` ones.
 */
export function usageOf(text: string, path: readonly string[]): string | null {
  if (!path.length || path.some(w => !w)) return null
  const out: string[] = []
  let on = false
  for (const line of text.split('\n')) {
    const head = /^ {2}seeyourai (.*)$/.exec(line)
    if (head) {
      const words = head[1]!.trim().split(/\s+/)
      on = path.every((w, i) => words[i] === w)
    } else if (!/^ {3}/.test(line)) on = false
    if (on) out.push(line)
  }
  return out.length ? out.join('\n') + '\n' : null
}
