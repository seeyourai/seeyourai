// The paperclip's menu, like Telegram's: take a photo, pick a photo or video, or pick any file.
// Three hidden file inputs (the camera one carries capture="environment"); whatever is chosen goes to
// `onFiles`, the composer's one staging path. "Take a photo" is offered on touch screens only.

import { useRef, useState, type ReactNode } from 'react'
import { Button } from './ui/button.tsx'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from './ui/sheet.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'

export type AttachKind = 'camera' | 'media' | 'file'

export interface AttachChoice { kind: AttachKind; label: string; accept?: string; capture?: 'environment'; multiple: boolean }

/** The menu's choices, in order; the camera one only where there is a camera to hand (a touch screen). */
export function attachChoices(touch: boolean): AttachChoice[] {
  const all: AttachChoice[] = [
    { kind: 'camera', label: 'Take a photo', accept: 'image/*', capture: 'environment', multiple: false },
    { kind: 'media', label: 'Photo or video', accept: 'image/*,video/*', multiple: true },
    { kind: 'file', label: 'File', multiple: true },
  ]
  return touch ? all : all.filter(c => c.kind !== 'camera')
}

/** True on a touch screen (a coarse pointer). */
export const isTouch = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

/** The hidden inputs, one per choice. */
export function AttachInputs({ choices, refs, onFiles }: {
  choices: AttachChoice[]
  refs?: (kind: AttachKind, el: HTMLInputElement | null) => void
  onFiles: (files: FileList | null) => void
}) {
  return (
    <>
      {choices.map(c => (
        <input key={c.kind} ref={el => refs?.(c.kind, el)} type="file" hidden data-attach={c.kind} data-testid={`attach-input-${c.kind}`} accept={c.accept} capture={c.capture} multiple={c.multiple}
          onChange={e => { onFiles(e.target.files); e.target.value = '' }} />
      ))}
    </>
  )
}

/** On a touch screen the menu is a bottom sheet with big rows ("Take a photo" first); on a computer a small dropdown. */
export function AttachMenu({ disabled, onFiles, children }: { disabled?: boolean; onFiles: (files: FileList | null) => void; children: ReactNode }) {
  const [touch] = useState(isTouch)
  const choices = attachChoices(touch)
  const [open, setOpen] = useState(false)
  const inputs = useRef<Partial<Record<AttachKind, HTMLInputElement | null>>>({})
  const pick = (k: AttachKind) => inputs.current[k]?.click()
  return (
    <>
      <AttachInputs choices={choices} refs={(k, el) => { inputs.current[k] = el }} onFiles={onFiles} />
      {touch ? (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild disabled={disabled}>{children}</SheetTrigger>
          <SheetContent side="bottom" showCloseButton={false} className="rounded-t-xl gap-1 p-3 pb-6 attach-menu" data-testid="attach-sheet">
            <SheetTitle className="sr-only">Attach</SheetTitle>
            <SheetDescription className="sr-only">Take a photo, or choose a photo, video or file</SheetDescription>
            {choices.map(c => (
              <Button key={c.kind} type="button" variant="ghost" data-attach-item={c.kind} onClick={() => { setOpen(false); pick(c.kind) }}
                className={`h-auto w-full justify-start gap-3 rounded-lg px-4 font-normal text-foreground ${c.kind === 'camera' ? 'py-5 text-lg font-semibold bg-accent' : 'py-4 text-base'}`}>
                <span aria-hidden="true" className="text-2xl">{ICON[c.kind]}</span>{c.label}
              </Button>
            ))}
          </SheetContent>
        </Sheet>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={disabled}>{children}</DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-56 attach-menu">
            {choices.map(c => (
              <DropdownMenuItem key={c.kind} className="py-2.5 text-base" data-attach-item={c.kind} onSelect={() => pick(c.kind)}>{c.label}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )
}

const ICON: Record<AttachKind, string> = { camera: '📷', media: '🖼️', file: '📄' }
