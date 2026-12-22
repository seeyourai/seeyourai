// A box to write in and its button: an answer, a message to a job, or a message to one you have taken over.

import { useState } from 'react'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'
import { Textarea } from './ui/textarea.tsx'

export function Reply({ label, placeholder, send, testid, multiline, max }: { label: string; placeholder: string; send: (text: string) => Promise<string | void>; testid: string; multiline?: boolean; /** The most characters. */ max?: number }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const go = async () => {
    if (!text.trim() || busy) return
    setBusy(true); setNote(null)
    try { const n = await send(text.trim()); setText(''); if (n) setNote(n) } catch (e) { setNote(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid={testid}>
      {multiline
        ? <Textarea aria-label={label} maxLength={max} placeholder={placeholder} value={text} onChange={e => setText(e.target.value)} />
        : <Input aria-label={label} placeholder={placeholder} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void go() }} />}
      <Button type="button" size="sm" className="self-start" disabled={busy || !text.trim()} onClick={() => void go()}>{busy ? 'Sending…' : label}</Button>
      {note && <p className="m-0 text-xs text-warn" role="status" data-testid={`${testid}-note`}>{note}</p>}
    </div>
  )
}
