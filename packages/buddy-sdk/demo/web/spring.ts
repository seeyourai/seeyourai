// A damped spring, solved exactly: where it is `ms` after being let go at `from` (at rest, going
// back to 0). Exact rather than stepped, so it is the same at 30 or 120 frames a second and a test
// needs no clock but a number. Pure (tests/buddy-sdk-spring.test.ts).

export interface Spring {
  /** How fast it swings, in swings a second (default 2.4). */
  hz?: number;
  /** 0 = swings forever, 1 = no overshoot (default 0.32: a little bounce). */
  damping?: number;
}

/** Where a spring let go at `from` is `ms` later. */
export function springAt(from: number, ms: number, s: Spring = {}): number {
  const w = 2 * Math.PI * (s.hz ?? 2.4);
  const z = Math.min(0.999, Math.max(0, s.damping ?? 0.32));
  const t = Math.max(0, ms) / 1000;
  const wd = w * Math.sqrt(1 - z * z);
  return from * Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

/** Whether a spring let go at `from` has settled `ms` later (it stays inside `eps` from then on). */
export function springDone(from: number, ms: number, s: Spring = {}, eps = 0.002): boolean {
  const z = Math.min(0.999, Math.max(0, s.damping ?? 0.32));
  const w = 2 * Math.PI * (s.hz ?? 2.4);
  // The envelope bounds the swing: |x| <= |from| * e^(-z w t) / sqrt(1 - z^2).
  return Math.abs(from) * Math.exp((-z * w * Math.max(0, ms)) / 1000) / Math.sqrt(1 - z * z) < eps;
}
