// Draws a seeyourai agent's picture as a PNG for Buzz, which needs a real image file. Started by
// bridge.ts (compiled once into $SEEYOURAI_HOME/buzz/render).
//
//   render crop  <sheet> <frame> <px> <out.png>   one square frame of a strip of stills (Eye-bot)
//   render badge <text> <#rrggbb> <out.png>       an emoji or letters on a colour, like seeyourai draws them
import AppKit

let SIZE = 256

func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }

func bitmap() -> NSBitmapImageRep {
  NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: SIZE, pixelsHigh: SIZE, bitsPerSample: 8,
                   samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                   bytesPerRow: 0, bitsPerPixel: 0)!
}

func write(_ rep: NSBitmapImageRep, _ path: String) {
  guard let data = rep.representation(using: .png, properties: [:]) else { fail("could not encode PNG") }
  do { try data.write(to: URL(fileURLWithPath: path)) } catch { fail("could not write \(path)") }
}

func draw(_ body: () -> Void) -> NSBitmapImageRep {
  let rep = bitmap()
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  body()
  NSGraphicsContext.restoreGraphicsState()
  return rep
}

func color(_ hex: String) -> NSColor {
  var v: UInt64 = 0
  Scanner(string: hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))).scanHexInt64(&v)
  return NSColor(srgbRed: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255,
                 blue: CGFloat(v & 0xff) / 255, alpha: 1)
}

let a = CommandLine.arguments
guard a.count >= 2 else { fail("usage: render crop|badge …") }

switch a[1] {
case "crop":
  guard a.count == 6, let frame = Int(a[3]), let px = Int(a[4]),
        let sheet = NSImage(contentsOfFile: a[2]),
        let cg = sheet.cgImage(forProposedRect: nil, context: nil, hints: nil) else { fail("usage: render crop <sheet> <frame> <px> <out>") }
  // The sheet's pixels, not its points: a 2x sheet is still `px` per frame in pixels × scale.
  let scale = CGFloat(cg.width) / sheet.size.width
  let side = Int(CGFloat(px) * scale)
  guard let piece = cg.cropping(to: CGRect(x: frame * side, y: 0, width: side, height: min(side, cg.height))) else { fail("frame \(frame) is outside the sheet") }
  write(draw {
    NSGraphicsContext.current!.imageInterpolation = .high
    NSGraphicsContext.current!.cgContext.draw(piece, in: CGRect(x: 0, y: 0, width: SIZE, height: SIZE))
  }, a[5])
case "badge":
  guard a.count == 5 else { fail("usage: render badge <text> <#rrggbb> <out>") }
  let text = a[2]
  let isEmoji = text.unicodeScalars.contains { $0.properties.isEmojiPresentation || $0.properties.isEmoji && $0.value > 0x2000 }
  write(draw {
    color(a[3]).setFill()
    NSRect(x: 0, y: 0, width: SIZE, height: SIZE).fill()
    let font = isEmoji ? NSFont(name: "Apple Color Emoji", size: 150)! : NSFont.systemFont(ofSize: 112, weight: .semibold)
    let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color("#0f172a")]
    let s = NSAttributedString(string: text, attributes: attrs)
    let b = s.size()
    s.draw(at: NSPoint(x: (CGFloat(SIZE) - b.width) / 2, y: (CGFloat(SIZE) - b.height) / 2))
  }, a[4])
default:
  fail("usage: render crop|badge …")
}
