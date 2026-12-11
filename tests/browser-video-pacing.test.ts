// Frame pacing and encoder choice for the live browser video. Fakes and injected clocks only: no ffmpeg, no sleeps.

import { beforeEach, describe, expect, test } from 'bun:test'
import { DEFAULT_MIN_FRAME_INTERVAL_MS, frameIntervalFor, VIDEO_MIN_FRAME_INTERVAL_MS } from '../src/lib/browser/cdp-screencast.ts'
import { chooseEncoder, createVideoEncoder, ffmpegArgs, probeEncoders, resetEncoderChoice, type EncoderProc } from '../src/lib/browser/video-encoder.ts'

const size = { width: 1000, height: 700 }
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 2, 188, 3, 232, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])

describe('frame pacing', () => {
  test('about 30 fps with a video viewer, the slow JPEG pace with none', () => {
    expect(VIDEO_MIN_FRAME_INTERVAL_MS).toBe(33)
    expect(frameIntervalFor(0)).toBe(DEFAULT_MIN_FRAME_INTERVAL_MS)
    expect(frameIntervalFor(1)).toBe(VIDEO_MIN_FRAME_INTERVAL_MS)
    expect(frameIntervalFor(3)).toBe(VIDEO_MIN_FRAME_INTERVAL_MS)
  })
})

describe('choosing the encoder', () => {
  const all = new Set(['libx264', 'h264_videotoolbox'])
  test('VideoToolbox only on a Mac that lists it and has not failed', () => {
    expect(chooseEncoder({ platform: 'darwin', available: all, hardwareFailed: false })).toBe('h264_videotoolbox')
    expect(chooseEncoder({ platform: 'darwin', available: all, hardwareFailed: true })).toBe('libx264')
    expect(chooseEncoder({ platform: 'darwin', available: new Set(['libx264']), hardwareFailed: false })).toBe('libx264')
    expect(chooseEncoder({ platform: 'linux', available: all, hardwareFailed: false })).toBe('libx264')
  })
  test('the probe reads the encoder list once per binary', () => {
    resetEncoderChoice()
    let calls = 0
    const run = () => { calls++; return ' V....D libx264              libx264 H.264\n V....D h264_videotoolbox    VideoToolbox H.264 Encoder\n A....D aac   AAC\n' }
    const a = probeEncoders('/x/ffmpeg', run)
    expect(a.has('h264_videotoolbox')).toBe(true)
    expect(a.has('aac')).toBe(false)
    probeEncoders('/x/ffmpeg', run)
    expect(calls).toBe(1)
    expect(probeEncoders('/y/ffmpeg', () => '').size).toBe(0)
  })
  test('the hardware command is realtime at a set bitrate; the default stays libx264', () => {
    const hw = ffmpegArgs('/x/ffmpeg', { crf: 16, profile: 'high', size, encoder: 'h264_videotoolbox' }).join(' ')
    expect(hw).toContain('-c:v h264_videotoolbox -realtime 1')
    expect(hw).toContain('-b:v 8M -bf 0 -g 120')
    expect(hw).not.toContain('libx264')
    expect(ffmpegArgs('/x/ffmpeg', { crf: 16, profile: 'high', size }).join(' ')).toContain('-c:v libx264')
  })
})

describe('VideoToolbox failing to start', () => {
  beforeEach(() => resetEncoderChoice())
  test('ends with no picture: logged once, the next stream is libx264', async () => {
    const cmds: string[][] = []
    const logs: string[] = []
    const spawn = (cmd: string[]): EncoderProc => {
      cmds.push(cmd)
      return { stdin: { write: () => {} }, stdout: (async function* () {})(), kill: () => {} }
    }
    const enc = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn, encoder: 'h264_videotoolbox', now: () => 0, schedule: () => 0, cancelSchedule: () => {}, onUnit: () => {}, log: l => logs.push(l) })
    enc.push(jpeg)
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    enc.push(jpeg)
    expect(cmds[0]!.join(' ')).toContain('h264_videotoolbox')
    expect(cmds[1]!.join(' ')).toContain('libx264')
    expect(logs.filter(l => l.includes('did not start'))).toHaveLength(1)
    enc.stop()
  })
})
