import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { makeSeed } from './seed.mjs'
import { startTestServer } from './test-server.mjs'

const seed = makeSeed()
const { history: [morning, afternoon] } = seed
const now = new Date()
const nearby = (offset, hours = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hours)
const day = (offset) => nearby(offset).toLocaleDateString('sv-SE')
const today = day(0)
morning.startedAt = +nearby(-3, 9)
afternoon.startedAt = +nearby(-3, 14)
for (const lesson of seed.history) lesson.endedAt = lesson.startedAt + 30 * 60000
const task = (lesson, n, dueOn, dueTime) => ({ id: `${lesson.id}:r${n}`, lessonId: lesson.id, studentId: lesson.studentId, wordbookId: lesson.wordbookId, n, dueOn, dueTime, wordIds: lesson.studied, doneAt: null, mode: null, forgot: [] })
const timed = task(morning, 2, today, '16:30')
const untimed = task(afternoon, 2, today, null)
const overdue = task(morning, 1, day(-1), '08:30')
const future = task(morning, 3, day(1), null)
const oldDone = { ...task(afternoon, 1, day(-1), '13:30'), doneAt: +nearby(-1, 14), mode: 'meaning-to-word', forgot: afternoon.studied.slice(0, 1) }
const otherLesson = { ...morning, id: 'L3', studentId: 'S-hong' }
seed.history.push(otherLesson)
const otherDone = { ...task(otherLesson, 1, today, '11:30'), doneAt: +nearby(0, 11), mode: 'word-to-meaning' }
seed.reviews = [untimed, overdue, future, otherDone, oldDone, timed]
seed.notes = {}

let server, browser, audioDir
before(async () => {
  audioDir = await mkdtemp(join(tmpdir(), 'wt-review-audio-'))
  const port = await new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close((error) => error ? reject(error) : resolve(port))
    })
  })
  server = await startTestServer({ port, audioDir })
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
})
after(async () => {
  await browser?.close()
  await server?.stop()
  if (audioDir) await rm(audioDir, { recursive: true, force: true })
})

async function openApp(t) {
  await server.replaceData(seed)
  const page = await browser.newPage({ viewport: { width: 1280, height: 600 } })
  t.after(() => page.close())
  page.setDefaultTimeout(3000)
  await page.route('**/api/voice?*', (route) => route.fulfill({ status: 404 }))
  await page.goto(server.base)
  await page.getByRole('heading', { name: '词课堂', exact: true }).waitFor()
  return page
}

const savedData = async () => (await (await fetch(`${server.base}/api/data`)).json()).data
const agenda = (page) => page.getByRole('button', { name: '抗遗忘日程', exact: true })

test('总日程按日和学生展示旧任务，逾期不计入今天，改期只改一项', async (t) => {
  const page = await openApp(t)
  await agenda(page).click()
  const overdueGroup = page.getByRole('region', { name: '逾期待复习' })
  const todayGroup = page.getByRole('region', { name: /^今天 / })
  const todayLabels = await todayGroup.getByRole('button', { name: /^开始复习/ }).allTextContents()
  assert.equal(todayLabels.length, 2)
  const origin = `${new Date(morning.startedAt).getMonth() + 1}月${new Date(morning.startedAt).getDate()}日`
  assert.equal(todayLabels[0], `16:30${origin} 09:00 第2次`)
  assert.equal(todayLabels[1], `未定时间${origin} 14:00 第2次`)
  assert.match(await todayGroup.innerText(), /共 3 次.*待复习 2.*已完成 1/s)
  const ming = todayGroup.locator('.agenda-student', { hasText: '小明' })
  assert.equal(await ming.locator('.agenda-avatar').innerText(), '小')
  assert.equal(await ming.locator('.agenda-count').innerText(), '共 2 次')
  assert.equal(await todayGroup.locator('.agenda-student', { hasText: '小红' }).locator('.agenda-count').innerText(), '共 1 次')
  assert.deepEqual(await page.locator('.agenda-legend li').allInnerTexts(), ['单词', '完成'])
  assert.equal(await overdueGroup.getByRole('button', { name: /^开始复习/ }).count(), 1)
  assert.equal(await todayGroup.locator('.agenda-card.is-done').count(), 1)
  if (process.env.WT_REVIEW_SHOTS) await page.screenshot({ path: join(process.env.WT_REVIEW_SHOTS, 'agenda.png') })
  const past = page.getByText('查看往日已完成的复习', { exact: true })
  await past.click()
  assert.equal(await page.locator('.agenda-past .agenda-card.is-done:visible').count(), 1)
  await past.click()
  const search = page.getByRole('searchbox', { name: '搜索学生' })
  await search.fill('小明')
  assert.match(await todayGroup.innerText(), /共 2 次.*待复习 2.*已完成 0/s)
  await todayGroup.getByRole('button', { name: /^改时间.*09:00/ }).click()
  const dialog = page.getByRole('dialog', { name: '修改复习时间' })
  await dialog.getByLabel('日期', { exact: true }).fill(day(1))
  await dialog.getByLabel('时间', { exact: true }).fill('10:45')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const tomorrow = page.getByRole('region', { name: /^明天 / })
  await tomorrow.getByRole('button', { name: /开始复习.*10:45/ }).waitFor()
  await tomorrow.getByRole('button', { name: /开始复习.*10:45/ }).click()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  assert.equal(await search.inputValue(), '小明')
  const saved = await savedData()
  assert.deepEqual(saved.reviews, seed.reviews.map((r) => r.id === timed.id ? { ...r, dueOn: day(1), dueTime: '10:45' } : r))
  assert.deepEqual(saved.history, seed.history)
  assert.deepEqual(saved.progress, seed.progress)

  await tomorrow.getByRole('button', { name: /开始复习.*10:45/ }).click()
  await page.getByRole('button', { name: '自动选择' }).click()
  await page.reload()
  assert.equal((await savedData()).reviews.find((r) => r.id === timed.id).doneAt, null)
  await agenda(page).click()
  await tomorrow.getByRole('button', { name: /开始复习.*10:45/ }).click()
  // 抗遗忘草稿自动恢复：之前自动选择的标记仍在，可直接提交
  assert.equal(await page.locator('.ok.is-on').count(), 7)
  await page.getByRole('button', { name: '提交', exact: true }).click()
  const fb = page.getByRole('dialog', { name: '英语复习反馈' })
  await fb.waitFor()
  await fb.getByRole('button', { name: '关闭', exact: true }).click()
  await tomorrow.locator('.agenda-card.is-done').waitFor()
  assert.match(await tomorrow.innerText(), /共 2 次.*待复习 1.*已完成 1/s)
})

test('从学生行选择同日的指定课程并重新生成计划', async (t) => {
  const page = await openApp(t)
  await page.getByRole('button', { name: '抗遗忘：小明', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '小明的抗遗忘' })
  assert.equal(await picker.getByRole('button', { name: /09:00/ }).count(), 1)
  await picker.getByRole('button', { name: /14:00/ }).click()
  const plan = page.getByRole('dialog', { name: '重新生成抗遗忘' })
  await plan.getByLabel('日期', { exact: true }).fill(day(2))
  await plan.getByLabel('时间', { exact: true }).fill('15:20')
  const counts = plan.getByRole('group', { name: '复习次数' })
  assert.equal(await counts.getByRole('button').count(), 10)
  assert.equal(await counts.getByRole('button', { name: '2 次', exact: true }).getAttribute('aria-pressed'), 'true')
  await counts.getByRole('button', { name: '5 次', exact: true }).click()
  await plan.getByRole('button', { name: '确认重新生成', exact: true }).click()
  await picker.waitFor()
  const saved = await savedData()
  const rebuilt = saved.reviews.filter((r) => r.lessonId === afternoon.id).sort((a, b) => a.n - b.n)
  assert.deepEqual(rebuilt[0], oldDone)
  assert.deepEqual(rebuilt.slice(1).map((r) => [r.n, r.dueOn, r.dueTime]), [[2, day(2), '15:20'], [3, day(3), null], [4, day(5), null], [5, day(7), null]])
  assert.deepEqual(saved.reviews.filter((r) => r.lessonId !== afternoon.id), seed.reviews.filter((r) => r.lessonId !== afternoon.id))
  assert.deepEqual(saved.progress, seed.progress)
})

test('课堂默认英文，切换保留乱序并分别记录中英两方向，只有保存成功才完成', async (t) => {
  const page = await openApp(t)
  await page.locator('.s-row', { hasText: '小明' }).click()
  await page.getByRole('button', { name: /^第 2 次，.*16:30/ }).click()
  await page.locator('.rv-detail').getByRole('button', { name: '开始复习', exact: true }).click()
  const rows = page.locator('.row')
  const prompts = page.locator('.row-main')
  await rows.first().waitFor()
  const toggle = page.getByRole('button', { name: '中／英' })
  const finish = page.getByRole('button', { name: '提交', exact: true })
  assert.equal(await rows.count(), 7)
  assert.equal(await page.locator('.row-zh').count(), 0)
  assert.equal(await finish.isDisabled(), true)
  assert.equal(await page.locator('.ribbon h1', { hasText: '抗遗忘' }).count(), 1)
  const footerOrder = await page.locator('.stage-footer').evaluate((el) => [...el.querySelectorAll('.review-counts > span, button')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()))
  assert.deepEqual(footerOrder, ['正确 0', '错误 0', '音标', '乱序', '中／英', '自动选择', '提交'])
  const phonetics = timed.wordIds.filter((id) => seed.wordbooks[0].words.find((w) => w.id === id).phonetic).length
  assert.ok(phonetics > 0)
  const phoneticToggle = page.getByRole('button', { name: '音标', exact: true })
  assert.equal(await phoneticToggle.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('.row-ph').count(), 0)
  await phoneticToggle.click()
  assert.equal(await phoneticToggle.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.row-ph').count(), phonetics)
  await phoneticToggle.click()
  assert.equal(await page.locator('.row-ph').count(), 0)
  for (const viewport of [{ width: 1280, height: 600 }, { width: 820, height: 540 }, { width: 390, height: 568 }]) {
    await page.setViewportSize(viewport)
    const fifth = await rows.nth(4).boundingBox()
    const list = await page.locator('.stage-body').boundingBox()
    const footer = await page.locator('.stage-footer').boundingBox()
    assert.ok(fifth.y + fifth.height <= list.y + list.height + 1, `第五行被裁掉：${JSON.stringify(viewport)}`)
    assert.ok(footer.y + footer.height <= viewport.height && footer.x + footer.width <= viewport.width)
  }
  await page.setViewportSize({ width: 1280, height: 600 })
  if (process.env.WT_REVIEW_SHOTS) await page.screenshot({ path: join(process.env.WT_REVIEW_SHOTS, 'classroom.png') })
  await rows.last().scrollIntoViewIfNeeded()
  assert.ok(await page.locator('.stage-body').evaluate((el) => el.scrollTop > 0))
  await rows.first().scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: '乱序' }).click()
  const order = await page.locator('.row-no').allTextContents()
  const firstIndex = Number(order[0]) - 1
  const secondIndex = Number(order[1]) - 1
  // 英转中：标第 1 行不会
  await rows.first().getByRole('button', { name: '不会', exact: true }).click()
  assert.match(await page.locator('.review-counts').innerText(), /正确\s*0\s*错误\s*1/)
  await prompts.first().click()
  assert.equal(await page.locator('.row-zh').count(), 1)
  // 切到中转英：乱序保留，但标记独立（第 1 行未标）
  await toggle.click()
  assert.equal(await page.locator('.row-zh').count(), 7)
  assert.equal(await page.getByText(seed.wordbooks[0].words.find((w) => w.id === timed.wordIds[firstIndex]).word, { exact: true }).count(), 0)
  assert.deepEqual(await page.locator('.row-no').allTextContents(), order)
  assert.equal(await rows.first().locator('.bad.is-on').count(), 0)
  // 中转英：标第 2 行不会，再自动选择补全中转英；此时英转中只标了 1 个，不允许提交
  await rows.nth(1).getByRole('button', { name: '不会', exact: true }).click()
  await page.getByRole('button', { name: '自动选择' }).click()
  assert.equal(await page.locator('.ok.is-on').count(), 6)
  assert.equal(await page.locator('.stage-footer .btn-green').isDisabled(), true)
  // 切回英转中：第 1 行仍是不会，补全英转中后允许提交
  await toggle.click()
  assert.equal(await page.locator('.row-zh').count(), 0)
  assert.equal(await rows.first().locator('.bad.is-on').count(), 1)
  await page.getByRole('button', { name: '自动选择' }).click()
  assert.equal(await page.locator('.ok.is-on').count(), 6)
  await toggle.click()
  assert.equal(await savedData().then((d) => d.reviews.find((r) => r.id === timed.id).doneAt), null)
  const action = '**/api/data/action'
  await page.route(action, (route) => route.fulfill({ status: 500, json: { error: '模拟保存失败' } }))
  await finish.click()
  await page.getByText(/没能保存/).waitFor()
  await page.waitForFunction(() => !document.querySelector('.stage-footer .btn-green')?.disabled)
  assert.equal(await rows.nth(1).locator('.bad.is-on').count(), 1)
  assert.equal(await savedData().then((d) => d.reviews.find((r) => r.id === timed.id).doneAt), null)
  await page.unroute(action)
  await finish.click()
  const feedback = page.getByRole('dialog', { name: '英语复习反馈' })
  await feedback.waitFor()
  assert.deepEqual(await feedback.locator('.feedback-stats dd b').allInnerTexts(), ['7', '5', '2'])
  assert.equal(await feedback.getByRole('list', { name: '看英文说中文 · 遗忘的单词' }).count(), 1)
  assert.equal(await feedback.getByRole('list', { name: '看中文说英文 · 遗忘的单词' }).count(), 1)
  await feedback.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('heading', { name: '小明', exact: true, level: 1 }).waitFor()
  const saved = await savedData()
  const result = saved.reviews.find((r) => r.id === timed.id)
  const enForgot = timed.wordIds[firstIndex]
  const zhForgot = timed.wordIds[secondIndex]
  assert.ok(result.doneAt > 0)
  assert.equal(result.mode, 'meaning-to-word')
  assert.deepEqual(result.forgot, [enForgot, zhForgot])
  assert.deepEqual(result.results, {
    'word-to-meaning': { forgot: [enForgot] },
    'meaning-to-word': { forgot: [zhForgot] },
  })
  assert.equal(result.testedCount, 7)
  assert.equal(result.testedWords.length, 7)
  assert.deepEqual(saved.reviews.filter((r) => r.id !== timed.id), seed.reviews.filter((r) => r.id !== timed.id))
  const key = `${timed.studentId}:${timed.wordbookId}`
  assert.deepEqual(saved.progress, { ...seed.progress, [key]: { ...seed.progress[key], [enForgot]: 'unmastered', [zhForgot]: 'unmastered' } })
})
