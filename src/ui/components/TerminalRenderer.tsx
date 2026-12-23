// TerminalRenderer — a terminal-styled block: traffic-light chrome + a
// monospace pre.
//
// Three window dots, a mono pre and a stdout/stderr split. The body keeps the legacy
// `term-body` class (the Setup view and the terminal's scroll-follow use it too).

interface TerminalRendererProps {
  content: string | { stdout?: string; stderr?: string }
  label?: string
  emptyText?: string
}

export function TerminalRenderer({ content, label = 'Terminal', emptyText = '(no output)' }: TerminalRendererProps) {
  let output = ''
  let isError = false

  if (typeof content === 'string') {
    // A tmux pane capture is already plain text; only try to unwrap the
    // {stdout,stderr} shape when the string actually parses as that object.
    try {
      const parsed = JSON.parse(content)
      if (parsed && typeof parsed === 'object' && ('stdout' in parsed || 'stderr' in parsed)) {
        output = parsed.stdout || ''
        if (parsed.stderr) { output += `\nSTDERR:\n${parsed.stderr}`; isError = true }
      } else {
        output = content
      }
    } catch {
      output = content
    }
  } else if (content && typeof content === 'object') {
    output = content.stdout || ''
    if (content.stderr) { output += `\nSTDERR:\n${content.stderr}`; isError = true }
  }

  return (
    <div data-no-pull className="border border-line rounded-card overflow-hidden bg-(--code-bg)">
      <div className="flex items-center gap-2.5 py-2 px-3 border-b border-line bg-raised">
        <span className="inline-flex gap-1.5">
          <i className="size-2.5 rounded-full inline-block opacity-85 bg-[#ef4444]" />
          <i className="size-2.5 rounded-full inline-block opacity-85 bg-[#f5a524]" />
          <i className="size-2.5 rounded-full inline-block opacity-85 bg-[#22c55e]" />
        </span>
        <span className="text-xs text-faint font-mono">{label}</span>
      </div>
      <pre className={`term-body ${isError ? 'err' : ''}`}>{output || emptyText}</pre>
    </div>
  )
}
