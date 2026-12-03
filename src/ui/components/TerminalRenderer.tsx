// TerminalRenderer — a terminal-styled block: traffic-light chrome + a
// monospace pre.
//
// Three window dots, a mono pre and a stdout/stderr split, styled with the See
// Your AI CSS classes: this dashboard has no Tailwind and uses a dark ramp.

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
    <div className="term">
      <div className="term-bar">
        <span className="term-lights">
          <i style={{ background: '#ef4444' }} />
          <i style={{ background: '#f5a524' }} />
          <i style={{ background: '#22c55e' }} />
        </span>
        <span className="term-title">{label}</span>
      </div>
      <pre className={`term-body ${isError ? 'err' : ''}`}>{output || emptyText}</pre>
    </div>
  )
}
