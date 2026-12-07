// A whole text of plain chat words with its code set apart: fenced blocks (and `$ ` lines) as
// code blocks, the rest as LinkedText (addresses linked, `inline code` marked). For the places
// that show a message in full outside the chat thread: the Mail view and a card's notes.

import { splitCode } from '../chat-code.ts'
import { CodeBlock } from './CodeBlock.tsx'
import { LinkedText } from './LinkedText.tsx'

export function RichText({ text, bot }: { text: string; bot?: string }) {
  return (
    <>
      {splitCode(text).map((c, i) => c.kind === 'code'
        ? <CodeBlock key={i} code={c.code} copy={c.copy} lang={c.lang} />
        : <div key={i} className="chat-text"><LinkedText text={c.text} links bot={bot} /></div>)}
    </>
  )
}
