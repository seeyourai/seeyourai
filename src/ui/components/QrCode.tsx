// A QR code (qr.ts) drawn as an SVG: black on white with its quiet zone, so a phone camera
// reads it on the dark page. Nothing at all when the text is too long for one.

import { useMemo } from 'react'
import { qrMatrix, qrPath } from '../qr.ts'

export function QrCode({ text, size = 116 }: { text: string; size?: number }) {
  const m = useMemo(() => { try { return qrMatrix(text) } catch { return null } }, [text])
  if (!m) return null
  const n = m.length + 8
  return (
    <svg className="qr" viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={`QR code: ${text}`} shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#fff" />
      <path d={qrPath(m)} fill="#000" />
    </svg>
  )
}
