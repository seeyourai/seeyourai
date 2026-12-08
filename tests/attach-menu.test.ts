// The paperclip's menu: three choices (camera first, only on a touch screen), and the camera input
// asks the phone's camera directly.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const MOD = '../src/ui/components/' + 'AttachMenu.tsx'
const { attachChoices, AttachInputs } = (await import(MOD)) as {
  attachChoices: (touch: boolean) => { label: string }[]
  AttachInputs: (p: { choices: unknown[]; onFiles: () => void }) => unknown
}

describe('attach menu', () => {
  test('a touch screen gets three choices, the camera first', () => {
    expect(attachChoices(true).map(c => c.label)).toEqual(['Take a photo', 'Photo or video', 'File'])
  })
  test('a computer gets no camera choice', () => {
    expect(attachChoices(false).map(c => c.label)).toEqual(['Photo or video', 'File'])
  })
  test('the camera input has capture, pictures only; the others have none', () => {
    const html = renderToStaticMarkup(createElement(AttachInputs as never, { choices: attachChoices(true), onFiles: () => {} }))
    const input = (kind: string) => html.match(new RegExp(`<input[^>]*data-attach="${kind}"[^>]*>`))?.[0] ?? ''
    expect(input('camera')).toContain('capture="environment"')
    expect(input('camera')).toContain('accept="image/*"')
    expect(input('media')).toContain('accept="image/*,video/*"')
    expect(input('media')).not.toContain('capture')
    expect(input('file')).not.toContain('accept')
    expect(input('file')).not.toContain('capture')
  })
})
