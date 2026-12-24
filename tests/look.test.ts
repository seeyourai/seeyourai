// The built-in check (`look`): what a job may ask (workers/look.ts), and the program that opens the pages (workers/look-pages.ts), here
// against a stand-in browser that speaks the real pipe. The real browser in the real sandbox: tests/job-check-phase.test.ts, "live".

import { beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, readdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHECK_LIMITS } from '../src/workers/check-phase.ts'
import { keyOf, LOOK_LIMITS, parseLook, placeLook, type LookAsk } from '../src/workers/look.ts'
import { AFTER_MS, drawsOnCard, FIND, lookPages, siteFile } from '../src/workers/look-pages.ts'
import { mkdtemp } from './tmp.ts'

const temp = async (tag: string) => realpath(await mkdtemp(join(tmpdir(), `syai-look-${tag}-`)))
const good = (v: unknown): LookAsk => { const r = parseLook(v); if (!r.ok) throw new Error(r.error); return r.look }
const why = (v: unknown): string => { const r = parseLook(v); return r.ok ? 'accepted' : r.error }
const one = (page: object) => ({ serve: 'dist', pages: [{ path: '/play', ...page }] })
const step = (...steps: unknown[]) => one({ steps })

describe('what a job may ask', () => {
  test('a page gets a size, a limit and a name; touch makes it a phone', () => {
    const l = good({ serve: 'dist', pages: [{ path: '/' }, { path: '/a/b.html?x=1#y' }, { path: '/', touch: true }] })
    expect(l.pages.map(p => [p.file, p.width, p.height, p.touch, p.limit])).toEqual([['home.png', 1280, 800, false, 120_000], ['a-b.png', 1280, 800, false, 120_000], ['home-2.png', 390, 844, true, 120_000]])
  })
  test('every step', () => {
    const l = good(one({ wait: '#app', steps: [{ click: 'Play' }, { type: ['#name', 'Ann "x"'], limit: 5 }, { wait: 250 }, { wait: 'Your turn', limit: 90_000 }, { tap: [3, 4] }, { drag: [[1, 2], [3, 4]], hold: 200 }, { drag: [[1, 2], [3, 4]] }, { press: 'KeyW' }, { hold: 'ArrowUp', ms: 700 }, { hold: [5, 6], ms: 800 }, { shot: 'end' }] }))
    expect(l.pages[0]!.steps.map(({ said: _, ...s }) => s)).toEqual([
      { do: 'wait', target: '#app', limit: 30_000 }, { do: 'click', target: 'Play', limit: 30_000 }, { do: 'type', target: '#name', text: 'Ann "x"', limit: 5 }, { do: 'sleep', ms: 250 },
      { do: 'wait', target: 'Your turn', limit: 90_000 }, { do: 'tap', at: [3, 4] }, { do: 'drag', from: [1, 2], to: [3, 4], hold: 200 }, { do: 'drag', from: [1, 2], to: [3, 4], hold: 0 },
      { do: 'press', key: { key: 'w', code: 'KeyW', vk: 87, text: 'w' } }, { do: 'holdKey', key: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 }, ms: 700 }, { do: 'holdPoint', at: [5, 6], ms: 800 }, { do: 'shot', file: 'end.png' },
    ])
    expect(l.pages[0]!.steps[1]!.said).toBe('step 1 {"click":"Play"}')
  })
  test('pictures: a named page\'s shots carry its name, so the same steps fit two sizes; a page called by its path makes way for a shot', () => {
    const steps = [{ shot: 'board' }]
    const l = good({ serve: 'dist', pages: [{ path: '/board', steps }, { path: '/', name: 'phone', steps }, { path: '/', name: 'desk', steps }] })
    expect(l.pages.map(p => [p.file, (p.steps[0] as { file: string }).file])).toEqual([['board-2.png', 'board.png'], ['phone.png', 'phone-board.png'], ['desk.png', 'desk-board.png']])
    expect(why({ serve: 'dist', pages: [{ path: '/', steps }, { path: '/', steps: [{ shot: 'Board' }] }] })).toContain('page 2 (/): step 1: two pictures would be called Board.png')
    expect(LOOK_LIMITS.pictures).toBe(CHECK_LIMITS.files.files)
    expect(why({ serve: 'dist', pages: Array.from({ length: 3 }, (_, i) => ({ path: `/${i}`, name: `p${i}`, steps: Array.from({ length: 7 }, (_, n) => ({ shot: `s${n}` })) })) })).toContain('at most 20 pictures in one check, not 21')
  })
  test.each([
    [step({ clik: 'x' }), 'page 1 (/play): step 1: unknown step {"clik":"x"}'],
    [step({ click: 'x' }, { tap: [1, 2], press: 'a' }), 'page 1 (/play): step 2: one thing in a step, not tap and press'],
    [step({ click: 'x', ms: 3 }), 'step 1: unknown key "ms"'],
    [step({ click: '  ' }), 'click must be a selector or words'],
    [step({ type: ['#a'] }), 'type must be [selector, text]'],
    [step({ press: 'Entr' }), 'there is no key "Entr"'],
    [step({ press: '__proto__' }), 'there is no key'],
    [step({ hold: 'a' }), 'ms must be a whole number'],
    [step({ tap: [1280, 5] }), 'tap [1280,5] is outside the page (1280x800)'],
    [step({ tap: ['1', 5] }), 'tap must be a point [x, y]'],
    [step({ drag: [[1, 1], [1, -2]] }), 'drag to [1,-2] is outside the page'],
    [step({ wait: 999_999 }), 'wait (milliseconds) must be a whole number from 0 to 120000'],
    [step({ wait: 5, limit: 5 }), 'limit goes with a wait for a selector'],
    [step({ shot: '../x' }), 'step 1: shot: letters, digits'],
    [step('click'), 'step 1: must be an object'],
    [one({ limit: 600_001 }), 'page 1 (/play): limit (milliseconds) must be a whole number from 1000 to 600000'],
    [one({ width: 9 }), 'width must be a whole number from 200'],
    [one({ storage: { a: 1 } }), 'storage must be an object of texts'],
    [one({ touch: 'yes' }), 'touch must be true or false'],
    [one({ name: 'a b' }), 'name: letters, digits'],
    [one({ colour: 1 }), 'unknown key "colour"'],
    [{ serve: 'dist', pages: [{ path: '/' }, { path: 'x' }] }, 'page 2: path must start with one /'],
    [one({ path: '//example.com' }), 'path must start with one /'],
    [one({ path: '/\\example.com' }), 'path must start with one /'],
    [{ serve: 'dist', pages: [] }, 'at least one page'],
    [{ serve: 'dist', pages: Array(21).fill({ path: '/' }) }, 'at most 20 pages, not 21'],
    [{ serve: 'a\nb', pages: [{ path: '/' }] }, 'serve must be a single line'],
    [{ pages: [{ path: '/' }] }, 'serve is required: a folder'],
    [one({ storage: { a: 'x'.repeat(70_000) } }), 'larger than 64 KB'],
    ['dist', 'look must be an object'],
  ])('refused before anything runs, naming the place: %#', (v, said) => {
    expect(why(v)).toContain(said)
    expect(why(v)).toEndWith('. Nothing was run')
  })
  test('keys by name, by place and by what they type', () => {
    expect([' ', 'Space', 'a', 'A', '7', 'Digit7', '?', 'F5', 'Enter', 'Shift'].map(k => { const g = keyOf(k)!; return [g.key, g.code, g.vk] })).toEqual([
      [' ', 'Space', 32], [' ', 'Space', 32], ['a', 'KeyA', 65], ['A', 'KeyA', 65], ['7', 'Digit7', 55], ['7', 'Digit7', 55], ['?', 'Slash', 191], ['F5', 'F5', 116], ['Enter', 'Enter', 13], ['Shift', 'ShiftLeft', 16],
    ])
    for (const k of ['', 'ab', 'F13', 'constructor', 5, null]) expect(keyOf(k)).toBeNull()
  })
})

describe('how it is put in place', () => {
  test('the line that starts it holds nothing of the job\'s; its words are in a file', async () => {
    const [a, b] = [await temp('a'), await temp('b')]
    const l1 = await placeLook(a, good({ serve: 'echo "$(id)"; true', pages: [{ path: '/', steps: [{ click: '`id`' }] }] }), 600)
    const l2 = await placeLook(b, good({ serve: 'dist', pages: [{ path: '/' }] }), 600)
    expect(l1).toBe(l2)
    expect(l1).toMatch(/^cd \.\.\/look && exec \.\/program [\w./= -]+$/)
    expect(JSON.parse(await readFile(join(a, 'look', 'request.json'), 'utf8'))).toMatchObject({ look: { serve: 'echo "$(id)"; true' }, work: '../work', ms: 585_000 })
  })
})

describe('a folder as a site', () => {
  test('files, folders with an index, pages without .html; never out of the folder', async () => {
    const d = await temp('site')
    const root = join(d, 'dist')
    await mkdir(join(root, 'docs'), { recursive: true })
    for (const f of ['index.html', 'docs/index.html', 'about.html', 'a b.txt']) await writeFile(join(root, f), f)
    await writeFile(join(d, 'private.txt'), 'x')
    await symlink(join(d, 'private.txt'), join(root, 'link.txt'))
    const got = async (p: string) => (await siteFile(root, p))?.slice(root.length + 1) ?? null
    expect(await Promise.all(['/', '/docs', '/docs/', '/about', '/a%20b.txt'].map(got))).toEqual(['index.html', 'docs/index.html', 'docs/index.html', 'about.html', 'a b.txt'])
    expect(await Promise.all(['/nope', '/link.txt', '/../private.txt', '/%2e%2e/private.txt', '/%00', '/%zz'].map(got))).toEqual([null, null, null, null, null, null])
  })
})

// ------------------------------------------------------------------ in the page

describe('finding what to click', () => {
  /** A page of a few elements, as much of one as FIND asks for. `shown: false` = it takes no room. */
  interface El { tag: string; text?: string; label?: string; css?: string; shown?: boolean; kids?: El[]; at?: number }
  function find(tree: El[], target: string, act = 'click', cover?: string): unknown {
    const all: Record<string, unknown>[] = []
    const make = (e: El): Record<string, unknown> => {
      const n: Record<string, unknown> = { tagName: e.tag.toUpperCase(), css: e.css ?? e.tag, id: '' }
      all.push(n)
      const kids = (e.kids ?? []).map(make)
      n.textContent = (e.text ?? '') + kids.map(k => String(k.textContent)).join(' ')
      n.getBoundingClientRect = () => ({ width: e.shown === false ? 0 : 10, height: 10, left: e.at ?? 0, top: 0 })
      n.getAttribute = (a: string) => (a === 'aria-label' ? e.label ?? null : null)
      n.contains = (o: unknown): boolean => o === n || kids.some(k => (k.contains as (x: unknown) => boolean)(o))
      n.scrollIntoView = () => {}
      n.closest = () => null
      return n
    }
    tree.forEach(make)
    const document = {
      querySelectorAll: (q: string) => { if (!/^[\w#.-]+$/.test(q)) throw new Error('not a selector'); return all.filter(n => n.css === q || String(n.tagName).toLowerCase() === q.toLowerCase()) },
      body: { querySelectorAll: () => all },
      elementFromPoint: (x: number) => cover ? { tagName: cover, id: 'veil', contains: () => false, closest: () => null } : all.findLast(n => (n.getBoundingClientRect as () => { left: number })().left + 5 === x),
    }
    return new Function('document', 'getComputedStyle', `return (${FIND})`)(document, () => ({ visibility: 'visible' }))(target, act)
  }
  const at = (n: number) => ({ x: n + 5, y: 5 })

  test('a selector first, and only what shows', () => {
    expect(find([{ tag: 'a', css: '#go', shown: false, at: 100 }, { tag: 'a', css: '#go', at: 200 }], '#go')).toEqual(at(200))
    expect(find([{ tag: 'a', css: '#go', shown: false }], '#go')).toBeNull()
  })
  test('else words: exactly these before ones that hold them, the innermost element, or an aria-label', () => {
    const page: El[] = [{ tag: 'div', at: 100, kids: [{ tag: 'p', text: 'Play again later', at: 200 }, { tag: 'button', at: 300, kids: [{ tag: 'span', text: 'Play  again', at: 400 }] }, { tag: 'button', label: 'Close the menu', at: 500 }] }]
    expect(find(page, 'Play again')).toEqual(at(400))
    expect(find(page, 'play again')).toEqual(at(400))
    expect(find(page, 'again later')).toEqual(at(200))
    expect(find(page, 'Close the menu')).toEqual(at(500))
    expect(find(page, 'Stop')).toBeNull()
  })
  test('a word that is also a tag: a capital, or text=, means the word', () => {
    const page: El[] = [{ tag: 'menu', at: 100 }, { tag: 'a', text: 'Menu', at: 200 }]
    expect(find(page, 'menu')).toEqual(at(100))
    expect(find(page, 'Menu')).toEqual(at(200))
    expect(find(page, 'text=menu')).toEqual(at(200))
  })
  test('what is covered is not clicked, and may be waited for', () => {
    expect(find([{ tag: 'a', css: '#go' }], '#go', 'click', 'DIV')).toEqual({ covered: 'div#veil' })
    expect(find([{ tag: 'a', css: '#go' }], '#go', 'wait', 'DIV')).toEqual({ x: 0, y: 0 })
  })
})

// ------------------------------------------------------------------ the program, with a stand-in browser

test('what counts as drawn on a card: not a stand-in program, nor a driver known to draw wrong', () => {
  const intel = (chip: string) => `ANGLE (Intel, Vulkan 1.2.354 (Intel(R) Graphics (${chip}) (0x00000001)), Intel open-source Mesa driver)`
  for (const yes of [intel('TGL GT2'), 'ANGLE (Intel, Mesa Intel(R) Graphics (HSW GT3), OpenGL ES 3.1)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)']) expect([yes, drawsOnCard(yes)]).toEqual([yes, true])
  for (const no of [intel('HSW GT3'), intel('IVB GT2'), intel('BYT'), 'ANGLE (Mesa, llvmpipe, OpenGL ES 3.2)', '', undefined]) expect([no, drawsOnCard(no)]).toEqual([no, false])
})

describe('looking at pages', () => {
  let dir = ''
  beforeAll(async () => { dir = await temp('run') })
  let n = 0
  async function look(ask: unknown, o: { ms?: number; gpu?: string; platform?: string; /** What the browser says it draws with, by a word of its flags. */ draws?: Record<string, string>; answering?: () => Promise<string | null> } = {}) {
    const at = join(dir, `r${++n}`)
    const [files, work, log] = [join(at, 'files'), join(at, 'work'), join(at, 'asked')]
    await mkdir(files, { recursive: true })
    await mkdir(join(work, 'dist'), { recursive: true })
    await writeFile(log, '')
    const chrome = join(at, 'chrome-headless-shell')
    await writeFile(chrome, `#!/bin/sh\nprintf '%s\\n' "$@" >> ${JSON.stringify(join(at, 'flags'))}\ncase "$*" in ${Object.entries(o.draws ?? {}).map(([k, v]) => `*${k}*) export FAKE_RENDERER='${v}';; `).join('')}esac\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(import.meta.dir, 'helpers', 'fake-chrome.ts'))} ${JSON.stringify(log)} "$@"\n`)
    await chmod(chrome, 0o755)
    await writeFile(join(at, 'request.json'), JSON.stringify({ look: good(ask), work, ms: o.ms ?? 30_000 }))
    let out = ''
    const served: string[] = []
    const ok = await lookPages(join(at, 'request.json'), {
      env: { PORT: '41000', CHECK_BROWSER: chrome, CHECK_FILES: files, CHECK_GPU: o.gpu }, platform: o.platform ?? 'darwin',
      parts: { write: t => { out += t }, serveFolder: (root, port) => { served.push(`${root.slice(work.length + 1)} ${port}`); return { stop: () => { served.push('stopped') } } }, answering: o.answering ?? (async () => null) },
    })
    const asked = (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(l => JSON.parse(l) as [string, Record<string, unknown>])
    const flags = (await readFile(join(at, 'flags'), 'utf8').catch(() => '')).split('\n')
    return { ok, out, served, flags, files: (await readdir(files)).sort(), asked, inputs: asked.filter(a => a[0].startsWith('Input.')).map(a => a[1]) }
  }

  test('a clean page: its picture, its title, and one line that says nothing is wrong; opened once', async () => {
    const r = await look({ serve: 'dist', pages: [{ path: '/' }] })
    expect(r.ok).toBe(true)
    expect(r.files).toEqual(['home.png'])
    expect(r.served).toEqual(['dist 41000', 'stopped'])
    expect(r.out).toContain('title: page /')
    expect(r.out).toContain('no console errors, no failed requests, nothing wider than the page')
    expect(r.out).toContain('1 of 1 page opened and did every step')
    expect(r.asked.filter(a => a[0] === 'Page.navigate').map(a => a[1].url)).toEqual(['http://127.0.0.1:41000/'])
  }, 20_000)

  test('the graphics chip only where the check has it; software drawing stays allowed, so the browser can fall back to it', async () => {
    const metal = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    for (const [gpu, want] of [['1', metal], [undefined, []]] as const) {
      const { flags } = await look({ serve: 'dist', pages: [{ path: '/' }] }, { gpu })
      expect(flags.filter(f => metal.includes(f))).toEqual([...want])
      expect(flags).toContain('--enable-unsafe-swiftshader')
    }
  }, 20_000)

  test('Linux: software drawing is named, for a browser left to choose loses its canvas', async () => {
    const r = await look({ serve: 'dist', pages: [{ path: '/' }] }, { platform: 'linux' })
    expect(r.flags.filter(f => /angle|gpu|swift/.test(f))).toEqual(['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    expect(r.out).not.toContain('graphics card')
  }, 20_000)
  test('Linux with a card: OpenGL, else Vulkan, else software, which the report says; the browser is asked what it draws with', async () => {
    const angles = async (draws: Record<string, string>) => {
      const r = await look({ serve: 'dist', pages: [{ path: '/' }] }, { platform: 'linux', gpu: '1', draws, ms: 6_000 })
      return [r.flags.filter(f => f.startsWith('--use-angle=')).map(f => f.slice(12)), r.out.split('3D was drawn in software').length - 1] as const
    }
    const soft = 'ANGLE (Mesa, llvmpipe (LLVM 1.0, 256 bits), OpenGL ES 3.2)'
    expect(await angles({ 'gl-egl': 'ANGLE (Demo, Demo Graphics, OpenGL ES 3.2)' })).toEqual([['gl-egl'], 0])
    expect(await angles({ 'gl-egl': soft, vulkan: 'ANGLE (Demo, Vulkan 1.4 (Demo Graphics))' })).toEqual([['gl-egl', 'vulkan'], 0])
    expect(await angles({ 'gl-egl': '', vulkan: soft })).toEqual([['gl-egl', 'vulkan', 'swiftshader'], 1])
  }, 20_000)

  test('what is wrong with a page is told: errors, failed requests, dialogs, too wide', async () => {
    const r = await look({ serve: 'dist', pages: [{ path: '/bad' }] })
    expect(r.ok).toBe(true)
    for (const s of ['console errors (2):', '- TypeError: board is undefined', '- no sound 7', '- GET https://fonts.example.com/a.woff: net::ERR_ACCESS_DENIED', 'alert: hello', 'WIDER THAN THE PAGE: 1500 of 1280 pixels (div.hero)']) expect(r.out).toContain(s)
    expect(r.out).not.toContain('only a log')
    expect(r.asked.some(a => a[0] === 'Page.handleJavaScriptDialog')).toBe(true)
  }, 20_000)

  test('a mouse on a page, a finger on a touch page: never both', async () => {
    const steps = [{ click: '#go' }, { tap: [30, 40] }, { drag: [[0, 0], [120, 60]], hold: 40 }, { hold: [7, 8], ms: 20 }]
    const mouse = await look({ serve: 'dist', pages: [{ path: '/', steps }] })
    expect(mouse.inputs.filter(i => i.type === 'mousePressed').map(i => [i.x, i.y])).toEqual([[10, 20], [30, 40], [0, 0], [7, 8]])
    expect(mouse.inputs.filter(i => i.type === 'mouseReleased').map(i => [i.x, i.y])).toEqual([[10, 20], [30, 40], [120, 60], [7, 8]])
    expect(mouse.inputs.some(i => String(i.type).startsWith('touch'))).toBe(false)
    const touch = await look({ serve: 'dist', pages: [{ path: '/', touch: true, steps }] })
    expect(touch.inputs.filter(i => i.type === 'touchStart').map(i => i.touchPoints)).toEqual([[{ x: 10, y: 20 }], [{ x: 30, y: 40 }], [{ x: 0, y: 0 }], [{ x: 7, y: 8 }]])
    expect(touch.inputs.filter(i => i.type === 'touchMove').at(-1)!.touchPoints).toEqual([{ x: 120, y: 60 }])
    expect(touch.inputs.some(i => String(i.type).startsWith('mouse'))).toBe(false)
    expect(touch.asked.find(a => a[0] === 'Emulation.setDeviceMetricsOverride')![1]).toEqual({ width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  }, 30_000)

  test('typing, keys, storage before the first load only, and named shots in place of the one at the end', async () => {
    const r = await look({ serve: 'dist', pages: [{ path: '/', storage: { theme: 'dark </script>' }, steps: [{ type: ['#name', 'Ann'] }, { shot: 'typed' }, { press: 'Enter' }, { hold: 'ArrowUp', ms: 30 }, { shot: 'end' }] }] })
    expect(r.files).toEqual(['end.png', 'typed.png'])
    expect(r.inputs.find(i => i.text === 'Ann')).toBeDefined()
    expect(r.inputs.filter(i => i.key).map(i => [i.type, i.code])).toEqual([['keyDown', 'Enter'], ['keyUp', 'Enter'], ['rawKeyDown', 'ArrowUp'], ['keyUp', 'ArrowUp']])
    const names = r.asked.map(a => a[0])
    expect(names.indexOf('Page.addScriptToEvaluateOnNewDocument')).toBeLessThan(names.indexOf('Page.navigate'))
    expect(names.indexOf('Page.removeScriptToEvaluateOnNewDocument')).toBeGreaterThan(names.indexOf('Page.navigate'))
    expect(r.asked.find(a => a[0] === 'Page.addScriptToEvaluateOnNewDocument')![1].source).toContain('[["theme","dark </script>"]]')
  }, 20_000)

  test('a step that fails is named, with a picture of that moment; the other pages go on, each with its own limit', async () => {
    const r = await look({
      serve: 'dist', pages: [
        { path: '/a', steps: [{ click: '#go' }, { wait: '#never', limit: 1500 }, { shot: 'after' }] }, { path: '/b', steps: [{ click: '#under', limit: 1500 }] }, { path: '/c', steps: [{ click: '#busy', limit: 200 }] },
        { path: '/missing' }, { path: '/refused' }, { path: '/slow', limit: 1000 }, { path: '/crash' }, { path: '/dies' }, { path: '/last' },
      ],
    })
    expect(r.ok).toBe(false)
    expect(r.out).toContain('failed at step 2 {"wait":"#never","limit":1500}: nothing that shows matches "#never" after 1.5s (a.png shows that moment)')
    expect(r.out).toContain('"#under" is covered by div#veil after 1.5s')
    expect(r.out).toContain('the page was too busy to look for "#busy" after 0.2s')
    expect(r.out).toContain('the server answered 404')
    expect(r.out).toContain('net::ERR_CONNECTION_REFUSED')
    expect(r.out).toContain('the page\'s time was over (1s) before the page had loaded; it still waited for GET /slow')
    expect(r.out).toContain('the page crashed')
    expect(r.out).toContain('the browser ended by itself')
    expect(r.out).toContain('ok /last')
    expect(r.out).toContain('1 of 9 pages opened and did every step')
    expect(r.files).toEqual(['a.png', 'b.png', 'c.png', 'last.png', 'missing.png', 'refused.png', 'slow.png'])
  }, 60_000)

  test('when the check\'s time is over the report still comes, and says what was not looked at', async () => {
    const r = await look({ serve: 'dist', pages: [{ path: '/slow' }, { path: '/b' }] }, { ms: 2500 })
    expect(r.ok).toBe(false)
    expect(r.out).toContain('NOT LOOKED AT /b')
  }, 20_000)

  test('a browser that stops answering near the end: the report of the other pages still comes in the time kept back for it', async () => {
    expect(AFTER_MS + 3000).toBeLessThanOrEqual(LOOK_LIMITS.spareMs)
    const ms = 4000
    const started = Date.now()
    const r = await look({ serve: 'dist', pages: [{ path: '/a' }, { path: '/hangs' }] }, { ms })
    expect(Date.now() - started).toBeLessThan(ms + LOOK_LIMITS.spareMs)
    expect(r.ok).toBe(false)
    expect(r.out).toContain('ok /a ')
    expect(r.out).toContain('FAILED /hangs ')
  }, 40_000)

  test('a server of the job\'s own: waited for until it answers; one that ends first says so', async () => {
    let asked = 0
    const r = await look({ serve: 'echo serving on $((1 + 1)); exec sleep 60', pages: [{ path: '/' }] }, { answering: async () => (++asked < 3 ? null : '[::1]') })
    expect(r.ok).toBe(true)
    expect(r.out).toContain('serving on 2')
    expect(r.asked.find(a => a[0] === 'Page.navigate')![1].url).toBe('http://[::1]:41000/')
    const typo = await look({ serve: 'build-output', pages: [{ path: '/' }] })
    expect(typo.out).toContain('there is no folder "build-output" in your working folder, so it was run as a command, and it exited 127')
    expect((await look({ serve: '..', pages: [{ path: '/' }] })).served).toEqual([])
  }, 30_000)
})
