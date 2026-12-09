import { expect, test } from 'bun:test'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { callThread } from '../src/ui/call-session.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport, flush } from './talk-sdk-fakes.ts'

test('routing a live session keeps the same agent, started time, microphone and reply', async () => {
  const { clock, mic, speech, sdk, host } = fixture()
  const started = await begin(sdk, host, speech)
  const connection = callThread(sdk.getState(), 'helperbot')

  for (const routeBot of [null, 'gardenbot', 'helperbot']) {
    clock.advance(1000)
    const routed = callThread(sdk.getState(), routeBot)
    host.setBot(routed.bot)
    expect(routed).toEqual(connection)
    expect(sdk.getState().live.startedAt).toBe(started)
    expect(sdk.getState().speaking).toBe(true)
    expect(mic.tracks).toHaveLength(1)
    expect(mic.tracks[0]?.stopped).toBe(false)
  }
  await sdk.live.stop()
})

test('End detaches the call agent and releases the microphone and playback once', async () => {
  const { speech, sdk, host, trackStops } = fixture()
  await begin(sdk, host, speech)
  const stopsBeforeEnd = speech.stops
  const during = callThread(sdk.getState(), null)
  expect(during).toEqual({ bot: 'helperbot', inCall: true })

  await sdk.live.stop()
  expect(callThread(sdk.getState(), null)).toEqual({ bot: null, inCall: false })
  expect(callThread(sdk.getState(), 'helperbot')).toEqual({ bot: 'helperbot', inCall: false })
  host.setBot(null) // The provider detaches the call agent when finishing outside Talk.
  await sdk.live.stop()
  expect(trackStops()).toBe(1)
  expect(speech.stops - stopsBeforeEnd).toBe(1)
  expect(sdk.getState().speaking).toBe(false)
})

function fixture() {
  const clock = fakeClock()
  const mic = fakeMic(clock)
  const speech = fakeSpeech()
  let stopped = 0
  const { sdk, host } = createPageSDK({
    bot: 'helperbot', profile: 'owner', kv: memoryKV(), mic: true, secure: true,
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    speech: speech.out, transport: fakeTransport().t,
    recorder: {
      ...mic.deps,
      meter: (_stream, onLevel) => {
        const timer = clock.setInterval(() => onLevel(-90), 100)
        return () => clock.clearInterval(timer)
      },
      getStream: async () => {
        const stream = await mic.deps.getStream()
        const track = mic.tracks.at(-1)!
        const stop = track.stop.bind(track)
        track.stop = () => { stopped++; stop() }
        return stream
      },
    },
  })
  return { clock, mic, speech, sdk, host, trackStops: () => stopped }
}

async function begin(sdk: ReturnType<typeof fixture>['sdk'], host: ReturnType<typeof fixture>['host'], speech: ReturnType<typeof fakeSpeech>) {
  await sdk.live.start()
  speech.holdSpeech()
  void host.greet('Hello, helperbot here.')
  await flush()
  expect(sdk.getState().speaking).toBe(true)
  return sdk.getState().live.startedAt
}
