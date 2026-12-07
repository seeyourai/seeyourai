// "Show call speed": this device's choice (Appearance). Off until turned on. The timings are always kept
// (call-speed.ts, the host's call-speed log); this only decides whether the figure under a spoken
// answer is drawn. Pure and DOM-free; the hook is useShowCallSpeed (components/CallSpeedRow.tsx).
//
// THE KEY IS A CONTRACT: sya:call-speed = '1' (show the figure) | anything else (hidden, the default).

interface KVLike { get(key: string): string | null; set(key: string, value: string): void }

export const CALL_SPEED_KEY = 'sya:call-speed'
export const CALL_SPEED_EVENT = 'sya:call-speed-changed'
export const readCallSpeedSetting = (kv: KVLike): boolean => kv.get(CALL_SPEED_KEY) === '1'
export const writeCallSpeedSetting = (kv: KVLike, on: boolean): void => kv.set(CALL_SPEED_KEY, on ? '1' : '0')
