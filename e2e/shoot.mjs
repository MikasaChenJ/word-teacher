// 只导航和截图，不点击：npm run shots -- 1600 900 training eliminate（自己启动独立的测试服务，不需要先 npm run dev；不带阶段名就拍全部）
import { chromium } from 'playwright-core'
import { startTestServer } from './test-server.mjs'

const SP = new URL('./shots', import.meta.url).pathname
const [w = '1600', h = '900', ...names] = process.argv.slice(2)
const all = ['pretest', 'training', 'review', 'listening', 'eliminate', 'segment-mix', 'all-mix', 'posttest', 'done']
const list = names.length ? names : all

const server = await startTestServer()
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage({ viewport: { width: +w, height: +h } })
const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error' && !/dictvoice|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`) })

for (const name of list) {
  await page.goto(`${server.base}/?preview=${name}`)
  try { await page.waitForSelector('.panel', { timeout: 4000 }) } catch { console.log(name, 'NO PANEL', errors.splice(0)); continue }
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${SP}/${name}-${w}x${h}.png` })
  // 顺便检查：正文是否能滚到顶（顶部是否被截）
  const info = await page.evaluate(() => {
    const body = document.querySelector('.stage-body')
    const first = document.querySelector('.row, .cleared, .summary')
    if (!body || !first) return null
    const b = body.getBoundingClientRect()
    const f = first.getBoundingClientRect()
    return { scrollable: body.scrollHeight > body.clientHeight, firstTopVisibleWhenScrolledToTop: f.top >= b.top - 1 }
  })
  const bottom = await page.evaluate(() => {
    const body = document.querySelector('.stage-body')
    if (!body || body.scrollHeight <= body.clientHeight) return null
    body.scrollTop = body.scrollHeight
    const rows = [...document.querySelectorAll('.row')]
    const last = rows[rows.length - 1]
    const b = body.getBoundingClientRect(); const f = last.getBoundingClientRect()
    return { lastRowFullyVisibleAtBottom: f.bottom <= b.bottom + 1, rows: rows.length }
  })
  if (bottom) await page.screenshot({ path: `${SP}/${name}-${w}x${h}-bottom.png` })
  console.log(name, JSON.stringify(info), bottom ? JSON.stringify(bottom) : '')
}
console.log('ERRORS', errors.length ? errors : 'none')
await browser.close()
await server.stop()
