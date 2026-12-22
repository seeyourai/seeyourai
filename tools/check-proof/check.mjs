// A repo's check, end to end: a local server, a headless browser, one picture.
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
const { PORT, CHECK_BROWSER, CHECK_FILES } = process.env
const server = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<h1 id=t>waiting</h1><button onclick="t.textContent=\'clicked\'">Press</button>') })
await new Promise(ok => server.listen(Number(PORT), '127.0.0.1', ok))
const browser = await chromium.launch({ executablePath: CHECK_BROWSER, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 480, height: 240 } })
await page.goto(`http://127.0.0.1:${PORT}/`)
await page.click('button')
const text = await page.textContent('#t')
await page.screenshot({ path: join(CHECK_FILES, 'page.png') })
const out = await fetch('https://example.com', { signal: AbortSignal.timeout(4000) }).then(() => 'REACHED', () => 'closed')
writeFileSync(join(CHECK_FILES, 'result.txt'), `text ${text}, internet ${out}\n`)
console.log(`text ${text}, internet ${out}`)
await browser.close(); server.close()
process.exit(text === 'clicked' && out === 'closed' ? 0 : 1)
