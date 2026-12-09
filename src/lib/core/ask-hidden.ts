// Ask for something on the terminal without showing it. From a pipe, one line.

let left = '' // read past the line we wanted: the next question's answer
let ended = false
let byReturn = false

/** Did the last answer end with the Return key (not Ctrl-D, not the input closing)? */
export const askEndedWithReturn = (): boolean => byReturn

export async function askHidden(question: string, input: NodeJS.ReadStream = process.stdin): Promise<string> {
  process.stdout.write(question)
  byReturn = false
  const tty = input.isTTY === true
  if (tty) input.setRawMode(true)
  input.setEncoding('utf8')
  try {
    return await new Promise<string>((resolve, reject) => {
      let typed = ''
      const done = (end: () => void) => {
        input.off('data', onData)
        input.off('end', onEnd)
        end()
      }
      const take = (chunk: string) => {
        for (let i = 0; i < chunk.length; i++) {
          const c = chunk[i]!
          if (c === '\r' && chunk[i + 1] === '\n') continue
          if (c === '\r' || c === '\n' || (tty && c === '\x04')) {
            byReturn = c === '\r' || c === '\n'
            left = chunk.slice(i + 1)
            return done(() => resolve(typed))
          }
          if (tty && c === '\x03') return done(() => reject(new Error('cancelled; nothing changed')))
          if (tty && (c === '\x7f' || c === '\b')) typed = typed.slice(0, -1)
          else typed += c
        }
      }
      const onData = (d: string | Buffer) => take(String(d))
      const onEnd = () => { ended = true; done(() => resolve(typed)) }
      input.on('data', onData)
      input.on('end', onEnd)
      const had = left
      left = ''
      if (had) take(had)
      else if (ended) onEnd()
      input.resume()
    })
  } finally {
    input.pause() // or the process would wait for more and never end
    if (tty) input.setRawMode(false)
    process.stdout.write('\n')
  }
}
