// A job's terminal, laid out as Claude Code lays its own out: "⏺ Bash(git status)", under it the first lines of what came back and
// how many more there are, "⏺ Update(src/a.ts)" with its lines added and removed, and what it said. Pure; components/JobTerminal.tsx draws it.

import { leftOutWords, type TerminalEntry } from '../workers/view.ts'

/** What came back from a command, as lines. */
export interface TermOutput { lines: string[]; failed: boolean }

export type TermBlock =
  | { kind: 'say' | 'owner' | 'note'; at: number; text: string }
  /** A command or another tool; `out` once it has ended. */
  | { kind: 'call'; at: number; id: string; name: string; arg: string; command: boolean; out?: TermOutput }
  | { kind: 'edit'; at: number; path: string; add: number; del: number }
  /** What came back from a command that is not held any more. */
  | { kind: 'orphan'; at: number; out: TermOutput }

/** The lines of output shown before "… +37 lines". */
export const OUTPUT_SHOWN = 4
/** A shown line longer than this is cut until the rest is opened. */
export const LINE_SHOWN = 300

const linesOf = (s: string | undefined): string[] => (s?.trim() ? s.replace(/^\n+|\s+$/g, '').split('\n') : [])

function outputOf(e: Extract<TerminalEntry, { k: 'done' }>): TermOutput {
  return { lines: [...linesOf(e.text), ...(e.left ? [leftOutWords(e.left)] : []), ...linesOf(e.tail)], failed: !!e.failed }
}

/** The entries as blocks: each output is with its own command, also when two ran at once. */
export function terminalBlocks(entries: readonly TerminalEntry[]): TermBlock[] {
  const out: TermBlock[] = []
  const calls = new Map<string, Extract<TermBlock, { kind: 'call' }>>()
  for (const e of entries) {
    switch (e.k) {
      case 'cmd': case 'tool': {
        // "Read src/login.ts" is Read(src/login.ts).
        const space = e.k === 'tool' ? e.text.indexOf(' ') : -1
        const call = {
          kind: 'call' as const, at: e.at, id: e.id, command: e.k === 'cmd',
          name: e.k === 'cmd' ? 'Bash' : space > 0 ? e.text.slice(0, space) : e.text, arg: e.k === 'cmd' ? e.text : space > 0 ? e.text.slice(space + 1) : '',
        }
        calls.set(e.id, call)
        out.push(call)
        break
      }
      case 'done': {
        const call = calls.get(e.id)
        const o = outputOf(e)
        if (call) call.out = o
        else if (o.lines.length || o.failed) out.push({ kind: 'orphan', at: e.at, out: o })
        break
      }
      case 'edit': out.push({ kind: 'edit', at: e.at, path: e.path, add: e.add, del: e.del }); break
      default: out.push({ kind: e.k, at: e.at, text: e.text })
    }
  }
  return out
}

/** What shows of some lines while they are folded, and how many are behind "… +N lines" (0 = nothing more, or only a longer line). */
export function foldedLines(lines: readonly string[]): { shown: string[]; more: number; cut: boolean } {
  // One line over is shown: "+1 line" takes the same room.
  const keep = lines.length <= OUTPUT_SHOWN + 1 ? lines.length : OUTPUT_SHOWN
  const shown = lines.slice(0, keep).map(l => (l.length > LINE_SHOWN ? `${l.slice(0, LINE_SHOWN)}…` : l))
  return { shown, more: lines.length - keep, cut: lines.slice(0, keep).some(l => l.length > LINE_SHOWN) }
}

/** A long message as it is first shown: its first lines. Null = short enough to show whole. */
export function foldedText(text: string, lines = 6, chars = 480): string | null {
  const head = text.split('\n').slice(0, lines).join('\n')
  const cut = head.length > chars ? head.slice(0, chars).replace(/\s+\S*$/, '') : head
  // Cut between two lines, the mark gets a line of its own: "done.…" reads as a slip.
  return cut.length < text.trimEnd().length ? `${cut.trimEnd()}${cut === head ? '\n' : ''}…` : null
}
