// 名单、详情、词库、弹窗的截图（会点几下切页面）：npm run shots:app（自己启动独立的测试服务）
import { chromium } from 'playwright-core'
import { makeSeed } from './seed.mjs'
import { startTestServer } from './test-server.mjs'

const SP = new URL('./shots', import.meta.url).pathname
const [w = '1600', h = '900'] = process.argv.slice(2)
const server = await startTestServer()
await server.replaceData(makeSeed())
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage({ viewport: { width: +w, height: +h } })
const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`) })

await page.goto(server.base)
const shot = (name) => page.screenshot({ path: `${SP}/app-${name}-${w}x${h}.png` })

await page.waitForSelector('.s-row')
await shot('home-students')
await page.getByRole('tab', { name: /词库/ }).click()
await shot('home-wordbooks')
await page.getByRole('tab', { name: /学生/ }).click()
await page.locator('.s-row', { hasText: '小明' }).click()
await page.waitForSelector('.card')
await shot('student')
await page.getByRole('button', { name: '返回' }).click()
await page.getByRole('button', { name: '新建学生' }).click()
await shot('new-student')
console.log('ERRORS', errors.length ? errors : 'none')
await browser.close()
await server.stop()
