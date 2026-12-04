// Colours turned round the colour wheel without changing how light they look: in OKLCH, the
// perceptual form of OKLab (Björn Ottosson, 2020). Turning a colour's hue there keeps its
// lightness, so an orange turned to a blue or a yellow is as bright as the orange was, and what
// was readable on a model stays readable. A colour that would fall outside sRGB keeps its
// lightness and hue and loses chroma until it fits.
//
// Colours are [r, g, b] in LINEAR sRGB, 0..1, which is what three.js keeps in a material and in
// vertex colours; `hex` helpers convert from and to '#rrggbb'. No dependencies.

export type Rgb = [number, number, number];

/** A colour as lightness (0..1), chroma (0 = grey) and hue (degrees, 0..360). */
export interface Oklch { l: number; c: number; h: number }

/**
 * Below this chroma a colour counts as grey, and turning it changes nothing: white, black, and a
 * near-grey such as a dark navy screen (chroma about 0.05) stay as they are, while a model's
 * accents (an orange, a pink: 0.15 and up) turn.
 */
export const GREY_CHROMA = 0.06;

/** Linear sRGB to OKLCH. */
export function toOklch([r, g, b]: Rgb): Oklch {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

function oklchToRaw({ l: L, c, h }: Oklch): Rgb {
  const A = c * Math.cos((h * Math.PI) / 180), B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (c: Rgb) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** OKLCH to linear sRGB. Outside sRGB, chroma is lowered (lightness and hue kept) until it fits. */
export function fromOklch(o: Oklch): Rgb {
  let rgb = oklchToRaw(o);
  if (!inGamut(rgb)) {
    let lo = 0, hi = o.c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToRaw({ ...o, c: mid }))) lo = mid; else hi = mid;
    }
    rgb = oklchToRaw({ ...o, c: lo });
  }
  return rgb.map(clamp01) as Rgb;
}

/** `rgb` with its hue turned by `deg`. A grey (chroma under GREY_CHROMA) comes back as it was. */
export function turnHue(rgb: Rgb, deg: number): Rgb {
  const o = toOklch(rgb);
  if (o.c < GREY_CHROMA || deg % 360 === 0) return rgb;
  return fromOklch({ ...o, h: (((o.h + deg) % 360) + 360) % 360 });
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** '#rrggbb' (or '#rgb') to linear sRGB. */
export function hexToRgb(hex: string): Rgb {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.replace(/./g, (x) => x + x);
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`not a colour: ${hex}`);
  return [0, 2, 4].map((i) => toLinear(parseInt(h.slice(i, i + 2), 16) / 255)) as Rgb;
}

/** Linear sRGB to '#rrggbb'. */
export function rgbToHex(rgb: Rgb): string {
  return `#${rgb.map((v) => Math.round(toGamma(clamp01(v)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** '#rrggbb' with its hue turned by `deg`, as '#rrggbb'. */
export const turnHueHex = (hex: string, deg: number): string => rgbToHex(turnHue(hexToRgb(hex), deg));
