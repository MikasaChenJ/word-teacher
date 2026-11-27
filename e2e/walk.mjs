// 无头 Chrome 从空白数据开始，把整条流程点一遍并逐条检查：npm run e2e。
// 它自己启动一个独立的测试服务（端口 5181 + 临时数据目录），不需要先 npm run dev，
// 也绝不会碰你真实的学生数据（结束时会核对真实数据文件一个字节都没变）。
// 覆盖：连不上服务的提示 → 载入词库 → 新建学生 → 上课（识记 / 消词 / 学后检测 / 发音延迟）→ 完成后进度只记一次 →
//       第二节课的出词顺序 → 中途退出再继续 → 放弃不记录 → 重新导入同一本词库进度保留 → 导入 xlsx →
//       备份导出 / 导入 → 把浏览器里的旧数据迁移到数据文件 → 两个窗口同步。
// 默认不碰你真实的发音缓存。想同时测"没缓存的词先用朗读顶上"，用 COLD=1 npm run e2e（会清空缓存，之后要重新下载）。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import * as XLSX from 'xlsx'
import { unzipSync } from 'fflate'
import { makeSeed } from './seed.mjs'
import { realDataFingerprint, startTestServer } from './test-server.mjs'

const SP = process.env.WT_E2E_SHOTS ?? new URL('./shots', import.meta.url).pathname
const COLD = process.env.COLD === '1'
const demo = JSON.parse(readFileSync(new URL('../src/demo/wordbook.json', import.meta.url), 'utf8'))
const realBefore = realDataFingerprint()
const server = await startTestServer()
const BASE = server.base
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(ok ? 'PASS' : 'FAIL', name, detail) }

const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`) })

// 记录点击时间和每次发音的时间，用来量"点击 → 出声"的延迟
await page.addInitScript(() => {
  window.__events = []
  window.addEventListener('click', () => window.__events.push({ kind: 'click', t: performance.now() }), true)
  const start = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (...a) {
    window.__events.push({ kind: 'buffer', t: performance.now() })
    return start.apply(this, a)
  }
  if (window.speechSynthesis) {
    const speak = window.speechSynthesis.speak.bind(window.speechSynthesis)
    window.speechSynthesis.speak = (u) => { window.__events.push({ kind: 'tts', t: performance.now() }); return speak(u) }
  }
})

const title = () => page.locator('.ribbon h1').innerText()
const stage = title
const data = () => page.evaluate(() => fetch('/api/data').then((r) => r.json()).then((j) => j.data))
// 界面上的修改会先显示、再异步保存到数据文件；读文件前稍等一下
const dataSettled = async () => { await page.waitForTimeout(400); return data() }
const lastSound = async () => page.evaluate(() => {
  const ev = window.__events
  const click = [...ev].reverse().find((e) => e.kind === 'click')
  const sound = ev.find((e) => e.kind !== 'click' && click && e.t >= click.t)
  return sound && click ? { kind: sound.kind, ms: Math.round(sound.t - click.t) } : null
})
const same = (a, b) => a && b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1
const primary = () => page.locator('.stage-footer .btn-pill.btn-green')

// =============== 一、空白数据：载入词库、新建学生 ===============
// ---------- 连不上本机服务：不让进来，给出明确的提示，恢复后点重试 ----------
await page.route('**/api/data', (route) => route.abort())
await page.goto(BASE + '/')
await page.locator('.card h3', { hasText: '连不上本机服务' }).waitFor()
check('连不上本机服务：显示提示页，不让进入', (await page.locator('.card').innerText()).includes('黑色窗口') && (await page.getByRole('button', { name: '新建学生' }).count()) === 0)
await page.screenshot({ path: `${SP}/walk-service-down.png` })
await page.unroute('**/api/data')
await page.getByRole('button', { name: '重试' }).click()
await page.getByText('还没有学生').waitFor() // 注意：加载页也用 .empty，不能只等 .empty
check('服务恢复后点重试：进入首页', (await page.getByRole('button', { name: '新建学生' }).count()) === 1)

if (COLD) {
  const cleared = await page.evaluate(async () => (await fetch('/api/voice/clear', { method: 'POST', headers: { 'x-wt': '1' } })).json())
  console.log('已清空发音缓存', JSON.stringify(cleared))
}
await page.reload()
await page.getByText('还没有学生').waitFor()
check('空白数据：首页提示还没有学生', true)

await page.getByRole('tab', { name: /词库/ }).click()
check('空白数据：词库页提示还没有词库', (await page.locator('.empty').innerText()).includes('还没有词库'))
await page.getByRole('button', { name: '载入示例词库' }).click()
check('载入示例词库后出现一本词库', (await page.locator('.s-row').count()) === 1)
check('载入示例词库后，载入按钮消失', (await page.getByRole('button', { name: '载入示例词库' }).count()) === 0)

await page.getByRole('tab', { name: /学生/ }).click()
await page.getByRole('button', { name: '新建学生' }).click()
check('没填姓名时不能创建', await page.getByRole('button', { name: '创建' }).isDisabled())
await page.getByPlaceholder('学生姓名').fill('测试学生')
await page.getByRole('dialog').getByLabel('年级', { exact: true }).fill(' 高二 ')
await page.getByRole('dialog').getByLabel('代课老师', { exact: true }).fill('武琳琳')
await page.getByRole('button', { name: '创建' }).click()
check('创建后直接进入学生页', (await title()) === '测试学生')
{
  const created = (await dataSettled()).students.find((s) => s.name === '测试学生')
  check('新建学生：年级和代课老师存下来了，首尾空格去掉', created?.grade === '高二' && created?.teacher === '武琳琳', JSON.stringify(created))
  const gradeInput = page.locator('.card', { hasText: '学生设置' }).getByLabel('年级', { exact: true })
  check('学生设置里显示年级和代课老师', (await gradeInput.inputValue()) === '高二' &&
    (await page.locator('.card', { hasText: '学生设置' }).getByLabel('代课老师', { exact: true }).inputValue()) === '武琳琳')
  await gradeInput.fill('高三')
  await gradeInput.blur()
  check('学生设置里改年级：失焦后保存', (await dataSettled()).students.find((s) => s.name === '测试学生')?.grade === '高三')
}
await page.screenshot({ path: `${SP}/walk-student-new.png` })

await page.getByRole('radio', { name: '30 分钟' }).click()
const info1 = await page.locator('.card-text.num').first().innerText()
check('第一次学前检测会出全部词，没有"上次没掌握"', info1.includes(`${demo.words.length} 个词`) && !info1.includes('上次没掌握'), info1)

// =============== 二、第一节课 ===============
await page.getByRole('button', { name: '开始上课' }).click()
await page.waitForSelector('.row')
check('开课后是学前检测', (await stage()) === '学前检测')
const lesson1Words = await page.locator('.row-en').allInnerTexts() // 学前检测第一页（30 个）
check('学前检测按词库顺序出词', lesson1Words[0] === demo.words[0].word && lesson1Words[1] === demo.words[1].word, lesson1Words.slice(0, 2).join(','))

// ---------- 发音延迟 ----------
if (COLD) {
  // 刚开课，靠后的词还没下载好 → 应该很快改用浏览器朗读，而不是干等
  await page.locator('.row-main').nth(27).click()
  await page.waitForTimeout(1200)
  const cold = await lastSound()
  check('发音·没缓存的词：不干等，很快出声（朗读顶上）', cold && cold.ms < 700, JSON.stringify(cold))
}
// 先确认前 12 个词已经下载到服务器（有道有时很慢，失败就重试），测的才是"已缓存"的表现，而不是有道当时的网速
const prewarm = await page.evaluate(async (list) => {
  const failed = []
  for (const w of list) {
    let ok = false
    for (let i = 0; i < 5 && !ok; i++) ok = (await fetch('/api/voice?w=' + encodeURIComponent(w))).ok
    if (!ok) failed.push(w)
  }
  return failed
}, lesson1Words.slice(0, 12))
check('测试准备·前 12 个词都已下载到服务器', prewarm.length === 0, prewarm.join(','))
await page.waitForTimeout(2500) // 让前端把它们解码进内存
await page.locator('.row-main').nth(1).click()
await page.waitForTimeout(300)
const warm = await lastSound()
check('发音·已缓存的词：点击后 80ms 内播放真人发音', warm && warm.kind === 'buffer' && warm.ms < 80, JSON.stringify(warm))

// ---------- 学前检测：无限下拉（无翻页器），前 7 个不会，第 8 个会 ----------
check('学前检测：没有翻页器，默认加载前 30 词', (await page.locator('.pager').count()) === 0 && (await page.locator('.row').count()) === 30)
await page.locator('.stage-body').evaluate((el) => { el.scrollTop = el.scrollHeight })
await page.waitForFunction(() => document.querySelectorAll('.row').length > 30)
check('学前检测：下拉自动加载更多单词', (await page.locator('.row').count()) === demo.words.length)
await page.locator('.stage-body').evaluate((el) => { el.scrollTop = 0 })
const bad = page.locator('.circle-btn.bad')
for (let i = 0; i < 7; i++) await bad.nth(i).click()
await page.locator('.circle-btn.ok').nth(7).click()
await page.getByRole('button', { name: '开始识记' }).click()
check('学前检测 → 单词识记', (await stage()) === '单词识记')

// ---------- 单词识记 ----------
async function doTraining(label) {
  await page.waitForSelector('.row.is-target')
  const rowsInfo = await page.evaluate(() => {
    const t = document.querySelector('.row.is-target')
    const css = getComputedStyle(t)
    return { glow: css.boxShadow, hasNumber: Boolean(t.querySelector('.row-no')), radius: parseFloat(css.borderTopLeftRadius) }
  })
  const footer = await page.locator('.stage-footer').innerText()
  const targetBefore = await page.locator('.row.is-target').getAttribute('data-row')
  await page.locator('.row:not(.is-target)').first().locator('.row-main').click()
  const after = await page.evaluate(() => ({
    target: document.querySelector('.row.is-target')?.getAttribute('data-row') ?? null,
    selected: document.querySelector('.row.is-selected')?.getAttribute('data-row') ?? null,
    selBg: document.querySelector('.row.is-selected') ? getComputedStyle(document.querySelector('.row.is-selected')).backgroundColor : null,
  }))
  check(`${label}·误点只选中，提示行不变`, after.target === targetBefore && after.selected !== after.target, JSON.stringify(after))
  await page.locator('.stage-body').click({ position: { x: 6, y: 6 } })
  const blank = await page.evaluate(() => ({ selected: document.querySelector('.row.is-selected'), target: document.querySelector('.row.is-target')?.getAttribute('data-row') ?? null }))
  check(`${label}·点空白处取消高亮，提示行不变`, blank.selected === null && blank.target === targetBefore, JSON.stringify(blank))
  await page.locator('.row:not(.is-target)').first().locator('.row-main').click() // 重新选中，继续下面的样式检查
  check(`${label}·选中是实心绿底，提示是橙色光晕`, after.selBg === 'rgb(29, 171, 128)' && rowsInfo.glow.includes('255, 150, 50'), `${after.selBg} | ${rowsInfo.glow.slice(0, 40)}`)
  check(`${label}·底栏不显示"还有几步"，显示第几组 / 共几组`, !/\/\s*24|步/.test(footer) && /\d+\s*\/\s*\d+/.test(footer), footer.replace(/\s+/g, ' '))
  check(`${label}·和学前检测同样式：带序号的胶囊`, rowsInfo.hasNumber && rowsInfo.radius >= 40, `圆角 ${rowsInfo.radius}px`)
  let guard = 0
  while ((await stage()) === '单词识记' && guard++ < 60) {
    const t = page.locator('.row.is-target .row-main')
    if ((await t.count()) === 0) { await page.waitForTimeout(150); continue }
    await t.click()
  }
  check(`${label}·走完后自动进入本组复习`, (await stage()) === '本组复习', await stage())
}
await doTraining('识记 第1组')

// ---------- 单词笔记：本组复习里给第 1 行写笔记 ----------
check('本组复习：每行末尾有笔记按钮', (await page.locator('.row-note-btn').count()) === 5)
await page.locator('.row-note-btn').first().click()
const noteSheet = page.getByRole('dialog', { name: /的笔记$/ })
check('点笔记按钮从右边滑出笔记面板', (await noteSheet.count()) === 1)
await noteSheet.locator('textarea').fill('常和 of 连用\n注意拼写')
await page.waitForTimeout(900) // 自动保存
await page.screenshot({ path: `${SP}/walk-note-sheet.png` })
check('面板显示已保存', (await noteSheet.getByText('已保存').count()) === 1)
await page.locator('.stage-body').click({ position: { x: 6, y: 6 } })
check('点面板外的空白不会把面板关掉，也不会误操作', (await noteSheet.count()) === 1)
await noteSheet.getByRole('button', { name: '关闭笔记' }).click()
check('关闭后这个词的笔记按钮带小圆点', (await page.locator('.row-note-btn.has-note').count()) === 1)
const noteData = await dataSettled()
const noteKey = Object.keys(noteData.notes)[0]
check('笔记存进了数据文件（跟着学生和词）', noteKey && Object.values(noteData.notes[noteKey])[0] === '常和 of 连用\n注意拼写', JSON.stringify(noteData.notes))
// 快速输入后立刻关闭，也要保存
await page.locator('.row-note-btn').nth(1).click()
await noteSheet.locator('textarea').fill('第二个词的笔记')
await page.locator('.note-sheet').getByRole('button', { name: '关闭笔记' }).click()
check('输入后马上关闭也不丢', Object.keys((await dataSettled()).notes[noteKey]).length === 2)

// ---------- 有道详细释义：点书本图标查词、一键导入到笔记、双标签切换 ----------
await page.route('**/api/dict?*', (route) => route.fulfill({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({
    entry: {
      word: 'bring about',
      usPhone: 'brɪŋ əˈbaʊt',
      trs: [{ pos: 'v.', tran: '引起，导致，带来' }],
      phrases: [{ headword: 'bring about change', tran: '带来变化' }],
      examples: [{ en: 'What can bring about a war?', zh: '什么可能引起战争呢？' }],
    },
  }),
}))
check('本组复习：每行末尾有详细释义按钮', (await page.locator('.row-dict-btn').count()) === 5)
await page.locator('.row-dict-btn').nth(2).click()
const dictSheet = page.getByRole('dialog', { name: /的详细释义$/ })
await dictSheet.getByText('引起，导致，带来').waitFor()
check('点详细释义弹出面板并展示有道释义、短语和例句',
  (await dictSheet.getByText('bring about change').count()) === 1 &&
  (await dictSheet.getByText('What can bring about a war?').count()) === 1)
await dictSheet.getByRole('checkbox').first().check()
await dictSheet.getByRole('button', { name: '导入到笔记', exact: true }).click()
await dictSheet.getByText('已导入 1 条到笔记').waitFor()
check('导入后停留在详细释义页并显示已导入，且已落盘',
  (await dictSheet.getByRole('tab', { name: '详细释义' }).getAttribute('aria-selected')) === 'true' &&
  Object.keys((await dataSettled()).notes[noteKey]).length === 3)
await dictSheet.getByRole('tab', { name: '笔记' }).click()
const switchedNote = page.getByRole('dialog', { name: /的笔记$/ })
check('点顶部「笔记」快速切换到笔记页并看到刚导入的释义',
  (await switchedNote.locator('textarea').inputValue()).includes('v. 引起，导致，带来'))
await switchedNote.getByRole('button', { name: '关闭笔记' }).click()
await page.unroute('**/api/dict?*')

await primary().click()
check('本组复习 → 听音识词', (await stage()) === '听音识词')
await page.locator('.row-main').first().click()
check('听音识词·点一行显示中文', (await page.locator('.row-zh').count()) === 1)
await page.locator('.stage-body').click({ position: { x: 6, y: 6 } })
check('听音识词·点空白处收起中文', (await page.locator('.row-zh').count()) === 0)
await page.locator('.row-main').first().click()
await primary().click()
check('听音识词 → 快乐消词', (await stage()) === '快乐消词')

// ---------- 快乐消词：手不用挪位置 ----------
const firstArrow = () => page.locator('.row').first().locator('.circle-btn.place').boundingBox()
const firstWord = () => page.locator('.row').first().locator('.row-en').innerText()
const rowCount = () => page.locator('.word-list .row').count()
const home = await firstArrow()
const w0 = await firstWord()
const n0 = await rowCount()

await page.locator('.row').first().locator('.circle-btn.place').click()
const revealed = await page.evaluate(() => {
  const r = document.querySelector('.row')
  return { selected: r.classList.contains('is-selected'), zh: r.querySelector('.row-zh')?.textContent ?? '', bad: r.querySelectorAll('.circle-btn.bad').length }
})
check('消词·第一次点箭头：显示中文并发音，箭头位置不变', revealed.selected && revealed.zh.length > 0 && (await lastSound()) !== null && same(home, await firstArrow()), JSON.stringify(revealed))
const badBox = await page.locator('.row').first().locator('.circle-btn.bad').boundingBox()
check('消词·判错的 ✗ 出现在箭头左边', revealed.bad === 1 && badBox && badBox.x + badBox.width <= home.x + 1)
await page.locator('.row').first().locator('.circle-btn.place').click()
const w1 = await firstWord()
check('消词·第二次点箭头：词消失，下面的补上来，箭头仍在原位', w1 !== w0 && (await rowCount()) === n0 - 1 && same(home, await firstArrow()), `${w0} → ${w1}`)
let stable = true
for (let i = 0; i < 3; i++) {
  await page.locator('.row').first().locator('.circle-btn.place').click()
  await page.locator('.row').first().locator('.circle-btn.place').click()
  stable = stable && same(home, await firstArrow())
}
check('消词·连续消除 3 个词，箭头始终在同一位置', stable)
const lastBefore = await firstWord()
await page.locator('.row').first().locator('.circle-btn.place').click()
await page.locator('.row').first().locator('.circle-btn.bad').click()
check('消词·✗ 把词送进"错词重来"', (await page.locator('.paper-red b').innerText()) === '1' && (await rowCount()) === 0)
check('消词·还有错词时不能进入下一环节', await primary().isDisabled())
await page.locator('.paper-red').click()
check('消词·点错词重来：词回到列表', (await rowCount()) === 1 && (await firstWord()) === lastBefore)
await page.locator('.row').first().locator('.circle-btn.place').click()
await page.locator('.row').first().locator('.circle-btn.place').click()
check('消词·全部判对后出现"重新检查"', (await page.locator('.cleared').count()) === 1)
await primary().click()

// ---------- 其余组一路走完到学后检测 ----------
let guard = 0
let posttestChecked = false
while ((await stage()) !== '本课小结' && guard++ < 200) {
  const s = await stage()
  if (s === '单词识记') await doTraining('识记 后续组')
  else if (s === '本组复习' || s === '听音识词') await primary().click()
  else if (['快乐消词', '混组检查', '全部混组'].includes(s)) {
    while ((await rowCount()) > 0) {
      await page.locator('.row').first().locator('.circle-btn.place').click()
      await page.locator('.row').first().locator('.circle-btn.place').click()
    }
    await primary().click()
  } else if (s === '学后检测') {
    check('学后检测·默认没有任何中文意思', (await page.locator('.row-zh').count()) === 0)
    await page.locator('.row-main').nth(1).click()
    const opened = await page.evaluate(() => ({ n: document.querySelectorAll('.row-zh').length, row: document.querySelector('.row.is-selected')?.getAttribute('data-row') }))
    check('学后检测·点一行才出现中文，且只有这一行，同时发音', opened.n === 1 && opened.row === '2' && (await lastSound()) !== null, JSON.stringify(opened))
    await page.locator('.row-main').nth(1).click()
    check('学后检测·再点一次收起中文', (await page.locator('.row-zh').count()) === 0)
    await page.locator('.circle-btn.ok').nth(0).click() // 第 1 个词掌握
    for (let i = 1; i <= 5; i += 1) await page.locator('.circle-btn.bad').nth(i).click() // 第 2~6 个没掌握
    await page.getByRole('button', { name: '自动选择' }).click() // 没标的（第 7 个）自动记为掌握
    const autoOk = await page.locator('.row').nth(6).locator('.circle-btn.ok.is-on').count()
    check('学后检测·自动选择把没标的标为掌握', autoOk === 1)
    await page.locator('.circle-btn.bad').nth(6).click() // 改成没掌握，保持后面的断言不变
    posttestChecked = true
    await page.getByRole('button', { name: '提交' }).click()
  }
  await page.waitForTimeout(100)
}
check('整节课走到本课小结', (await stage()) === '本课小结' && posttestChecked)
check('提交学后检测之前，不会提前记录进度', ((await dataSettled()).history ?? []).length === 0)
await page.screenshot({ path: `${SP}/walk-summary.png` })

// =============== 三、完成：进度只记一次 ===============
await page.getByRole('button', { name: '完成', exact: true }).click()
const planDialog = page.getByRole('dialog', { name: '安排抗遗忘复习' })
await planDialog.waitFor()
check('选计划时不能操作后面的课堂', await page.locator('main.stage-done').evaluate((panel) => {
  const focused = document.activeElement
  panel.querySelector('button').focus()
  return panel.inert && document.activeElement === focused
}))
await page.keyboard.press('Escape')
await planDialog.waitFor({ state: 'hidden' })
check('退出计划弹窗后回到小结，不保存课或复习任务', (await title()) === '本课小结' && await data().then((d) => d.history.length === 0 && d.reviews.length === 0))
await page.getByRole('button', { name: '完成', exact: true }).click()
const planDates = planDialog.locator('time')
const firstDateInput = planDialog.getByLabel('日期', { exact: true })
const firstTimeInput = planDialog.getByLabel('时间', { exact: true })
const generatePlan = planDialog.getByRole('button', { name: '生成抗遗忘并完成' })
const localDayFromNow = (offset) => page.evaluate((offset) => {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}, offset)
check('点完成默认给第一次复习填好明天和一个可修改的时间', await firstDateInput.inputValue() === await localDayFromNow(1) && /^\d\d:\d\d$/.test(await firstTimeInput.inputValue()))
check('默认选 5 次并预览 5 个日期', (await planDialog.getByRole('button', { name: '5 次', pressed: true }).count()) === 1 && (await planDates.count()) === 5)
await firstDateInput.fill('')
check('日期没填不能生成复习计划', await generatePlan.isDisabled())
await firstDateInput.fill(await localDayFromNow(3))
await firstTimeInput.fill('')
check('首次时间没填不能生成复习计划', await generatePlan.isDisabled())
await firstTimeInput.fill('16:30')
await planDialog.getByRole('button', { name: '10 次' }).click()
const plannedDates = await planDates.evaluateAll((dates) => dates.map((date) => date.dateTime.split('T')[0]))
check('10 次以新选的日期起算，时间只显示在第一次', plannedDates.length === 10 && plannedDates[0] === await localDayFromNow(3) && plannedDates[1] === await localDayFromNow(4) && plannedDates[9] === await localDayFromNow(47) && (await planDates.first().innerText()).includes('16:30'))
await page.screenshot({ path: `${SP}/walk-review-plan-dialog.png` })
await generatePlan.click()
await page.locator('.ribbon h1', { hasText: '测试学生' }).waitFor() // 要等服务端确认保存成功才会跳转
const lessonFeedback = page.getByRole('dialog', { name: '英语课程评价' })
await lessonFeedback.getByLabel('老师点评').fill('今天单词掌握有进步')
await lessonFeedback.getByRole('button', { name: '声音洪亮' }).click()
await lessonFeedback.getByRole('button', { name: '学习成果' }).click()
await lessonFeedback.getByRole('button', { name: '掌握扎实' }).click()
const expectedLessonComment = '今天单词掌握有进步。\n声音洪亮。\n掌握扎实。'
check('课程评价预设按分类追加，并保留老师已经填写的点评', await lessonFeedback.getByLabel('老师点评').inputValue() === expectedLessonComment)
await lessonFeedback.getByRole('button', { name: '保存点评' }).click()
await lessonFeedback.getByText('点评已保存。').waitFor()
await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
async function checkFeedbackPng(dialog, label) {
  await dialog.getByRole('button', { name: '复制 PNG' }).click()
  await dialog.getByText('PNG 已复制，可以直接粘贴。').waitFor()
  const pixels = await page.evaluate(async () => {
    const items = await navigator.clipboard.read()
    const png = await items[0].getType('image/png')
    const bitmap = await createImageBitmap(png)
    return { types: items[0].types, width: bitmap.width, height: bitmap.height }
  })
  check(label, pixels.types.includes('image/png') && pixels.width === 880 && pixels.height > 0)
}
await checkFeedbackPng(lessonFeedback, '课程评价复制有效的高清 PNG')
await lessonFeedback.getByRole('button', { name: '关闭' }).click()
check('完成后回到学生页', (await title()) === '测试学生')
let d = await dataSettled()
const wordId = (i) => demo.words[i].id
const st = d.progress[`${d.students[0].id}:${demo.id}`]
check('完成后记了一条上课记录', d.history.length === 1 && d.history[0].studied.length === 7, `history=${d.history.length}`)
check('进度：第 1 个词已掌握，第 8 个词是会的，另 6 个没掌握', st[wordId(0)] === 'learned' && st[wordId(7)] === 'known' && [1, 2, 3, 4, 5, 6].every((i) => st[wordId(i)] === 'unmastered'), JSON.stringify(Object.values(st)))
const stats1 = await page.locator('.stats b').allInnerTexts()
check('学生页进度：已过 2，待巩固 6', stats1[0] === '2' && stats1[1] === '6', stats1.join(','))
check('学生页显示这节课的记录', (await page.locator('.history li').count()) === 1)
await page.reload()
await page.locator('.s-row', { hasText: '测试学生' }).click() // 刷新后回到首页，再点进这个学生
check('刷新后数据还在，记录没有重复', (await dataSettled()).history.length === 1 && (await page.locator('.history li').count()) === 1)
await page.getByRole('button', { name: '课程评价', exact: true }).click()
check('重新打开课程评价时显示已保存的点评', await lessonFeedback.getByLabel('老师点评').inputValue() === expectedLessonComment)
await lessonFeedback.getByRole('button', { name: '关闭' }).click()
await page.screenshot({ path: `${SP}/walk-student-after.png` })

// =============== 三·补、抗遗忘 ===============
check('结课生成 10 次，日期和预览一致，每次复习本课 7 个词', d.reviews.length === 10 && d.reviews.every((task, i) =>
  task.n === i + 1 && task.dueOn === plannedDates[i] && task.dueTime === (i === 0 ? '16:30' : null) && task.doneAt === null &&
  JSON.stringify(task.wordIds) === JSON.stringify(d.history[0].studied)), JSON.stringify(d.reviews.map((t) => t.dueOn)))
check('课程表：一行一节课，10 次待开始的复习', (await page.locator('.rv-row').count()) === 1 && (await page.locator('.rv-chip.is-upcoming').count()) === 10)
check('学生页有「下一次复习」卡片，显示第 1 次和指定时间', (await page.locator('.rv-next').count()) === 1 && /第 1 次.*16:30/s.test(await page.locator('.rv-next').innerText()))
check('学生设置里没有 5 次 / 10 次的选项', (await page.getByText('抗遗忘的次数').count()) === 0)
// 想再复习一次：老师自己再安排一次（后天）
await page.getByRole('button', { name: '+ 再安排一次' }).click()
await page.getByRole('dialog').getByRole('button', { name: '后天' }).click()
await page.getByRole('dialog').getByRole('button', { name: '安排', exact: true }).click()
d = await dataSettled()
check('再安排一次：这节课有 11 次，第 11 次是后天', d.reviews.length === 11 && d.reviews[10].n === 11 && d.reviews[10].dueOn === await localDayFromNow(2), JSON.stringify(d.reviews.map((t) => t.dueOn)))
// 改时间
await page.getByRole('button', { name: /^第 11 次，/ }).click()
await page.getByRole('button', { name: '改时间' }).click()
await page.getByRole('dialog').locator('input[type=time]').fill('09:15')
await page.getByRole('dialog').getByRole('button', { name: '保存' }).click()
d = await dataSettled()
check('改时间：第 11 次变成 09:15', d.reviews[10].dueTime === '09:15')
// 取消安排（详情还开着）
await page.getByRole('button', { name: '取消安排' }).click()
await page.getByRole('dialog').getByRole('button', { name: '取消安排' }).click()
d = await dataSettled()
check('取消第 11 次安排，仍有计划生成的 10 次', d.reviews.length === 10 && d.reviews[9].n === 10)
await page.locator('.rv-chip').nth(0).click()
check('点胶囊展开详情，里面有"开始复习"：没到安排的日子也能做', (await page.locator('.rv-detail').getByRole('button', { name: '开始复习' }).count()) === 1)
await page.locator('.rv-detail').getByRole('button', { name: '开始复习' }).click() // 不用等日子
check('复习页直接显示英文提示', (await page.locator('.row-en').count()) === 7 && (await page.locator('.row-zh').count()) === 0)
await page.getByRole('button', { name: '中／英' }).click()
const rv = await page.evaluate(() => ({ rows: document.querySelectorAll('.row').length, en: document.querySelectorAll('.row-en').length, zh: document.querySelectorAll('.row-zh').length }))
check('看中文模式：7 个词，只显示中文，英文被遮住', rv.rows === 7 && rv.zh === 7 && rv.en === 0, JSON.stringify(rv))
await page.locator('.row-main').nth(0).click()
const rv2 = await page.evaluate(() => document.querySelector('.row.is-selected .row-en')?.textContent)
check('点一下显示英文，同时发音', Boolean(rv2) && (await lastSound()) !== null, String(rv2))
check('没标完时「提交」点不了', await page.getByRole('button', { name: '提交', exact: true }).isDisabled())
const undoReview = page.getByRole('button', { name: '撤销', exact: true })
const starReview = page.getByRole('button', { name: '发音待加强' }).first()
check('复习撤销：标记之前无法撤销', await undoReview.isDisabled())
await page.getByRole('button', { name: '不会', exact: true }).first().click()
await starReview.click()
await page.getByRole('button', { name: '自动选择' }).click()
check('自动选择保留先前的不会标记', (await page.locator('.circle-btn.ok.is-on').count()) === 6)
await undoReview.click()
check('撤销自动选择保留原有正误及发音标记', (await page.locator('.circle-btn.ok.is-on').count()) === 0 &&
  (await page.locator('.circle-btn.bad.is-on').count()) === 1 && await starReview.getAttribute('aria-pressed') === 'true')
await page.keyboard.press('Control+z')
check('快捷键撤销发音星标', await starReview.getAttribute('aria-pressed') === 'false')
await undoReview.click()
check('撤销单词判错后回到未标记', (await page.locator('.circle-btn.bad.is-on').count()) === 0 && await undoReview.isDisabled())
await page.getByRole('button', { name: '自动选择' }).click()
check('自动选择：没标的全记为会', (await page.locator('.circle-btn.ok.is-on').count()) === 7)
await starReview.click()
await page.getByRole('button', { name: '提交', exact: true }).click()
const reviewFeedback = page.getByRole('dialog', { name: '英语复习反馈' })
await reviewFeedback.getByText('需加强发音的单词').waitFor()
check('提前完成的复习按完成日期汇总，并显示实测词数', (await reviewFeedback.locator('.feedback-stats dd b').allInnerTexts()).join(',') === '7,7,0')
check('全对的复习保留统计，只列需要加强发音的实测词和释义',
  await reviewFeedback.getByRole('list', { name: /复习 7 · 正确 7 · 遗忘 0/ }).count() === 1 &&
  await reviewFeedback.getByRole('list', { name: '答对的单词' }).count() === 0 &&
  await reviewFeedback.getByRole('list', { name: '遗忘的单词' }).count() === 0 &&
  (await reviewFeedback.getByRole('list', { name: '英中词表' }).innerText()).includes(demo.words[0].meaning))
await reviewFeedback.getByRole('navigation', { name: '反馈内容' }).getByRole('button', { name: '老师点评' }).click()
await reviewFeedback.getByRole('button', { name: '课后建议' }).click()
await reviewFeedback.getByRole('button', { name: '加强发音练习' }).click()
await reviewFeedback.getByRole('button', { name: '保存点评' }).click()
await reviewFeedback.getByText('点评已保存。').waitFor()
await checkFeedbackPng(reviewFeedback, '复习反馈复制有效的高清 PNG')
await reviewFeedback.getByRole('button', { name: '关闭' }).click()
await page.getByRole('button', { name: '复习反馈', exact: true }).click()
check('重新打开复习反馈时显示已保存的点评', await reviewFeedback.getByLabel('老师点评').inputValue() === '加强发音练习。')
await reviewFeedback.getByRole('button', { name: '关闭' }).click()
await page.locator('.ribbon h1', { hasText: '测试学生' }).waitFor()
d = await dataSettled()
check('复习完成：第 1 次记为已做，全会，进度没变', d.reviews[0].doneAt !== null && d.reviews[0].mode === 'meaning-to-word' && d.reviews[0].forgot.length === 0 && d.reviews[0].testedWords.length === 7)
check('学生页：这次显示已完成', (await page.locator('.rv-chip.is-done').count()) === 1)
check('已有安排的课，记录里没有"安排抗遗忘"按钮', (await page.getByRole('button', { name: '安排抗遗忘' }).count()) === 0)
await page.locator('.rv-chip.is-done').click()
await page.getByRole('button', { name: '查看单词', exact: true }).click()
await page.getByRole('heading', { name: '复习记录' }).waitFor()
check('学生课程表可重开已完成复习，展示英中和原发音标记', (await page.locator('.row-en').count()) === 7 &&
  (await page.locator('.row-zh').count()) === 7 && (await page.getByRole('img', { name: '发音待加强' }).count()) === 1 &&
  (await page.getByRole('button', { name: '提交', exact: true }).count()) === 0)
await page.getByRole('button', { name: '返回', exact: true }).click()
await page.getByRole('button', { name: '返回', exact: true }).click()
await page.getByRole('button', { name: '抗遗忘日程', exact: true }).click()
await page.getByRole('button', { name: /^查看单词：/ }).click()
await page.getByRole('heading', { name: '复习记录' }).waitFor()
check('抗遗忘日程可重开已完成复习，查看不改写记录', (await page.locator('.row-en').count()) === 7 &&
  JSON.stringify((await data()).reviews[0]) === JSON.stringify(d.reviews[0]))
await page.getByRole('button', { name: '返回', exact: true }).click()
// 模拟旧课没有复习任务，再用记录上的按钮补安排
await page.evaluate(async () => {
  const cur = (await (await fetch('/api/data')).json()).data
  cur.reviews = []
  await fetch('/api/data/replace', { method: 'POST', headers: { 'content-type': 'application/json', 'x-wt': '1' }, body: JSON.stringify({ data: cur }) })
})
await page.reload()
await page.locator('.s-row', { hasText: '测试学生' }).click()
check('没有安排的课，记录里出现"安排抗遗忘"按钮', (await page.getByRole('button', { name: '安排抗遗忘' }).count()) === 1)
await page.getByRole('button', { name: '安排抗遗忘' }).click()
await page.getByRole('dialog').getByRole('button', { name: '一周后' }).click()
await page.getByRole('dialog').getByRole('button', { name: '安排', exact: true }).click()
d = await dataSettled()
check('补安排：1 次，一周后；按钮消失', d.reviews.length === 1 && (await page.getByRole('button', { name: '安排抗遗忘' }).count()) === 0, JSON.stringify(d.reviews.map((t) => t.dueOn)))
// =============== 三·补、导出练习单（PDF） ===============
await page.getByRole('button', { name: '导出练习单' }).first().click()
const exp = page.getByRole('dialog', { name: '导出练习单' })
check('导出窗口：五个版本、范围、附答案页', (await exp.locator('.export-option').count()) === 5 && (await exp.getByRole('radio').count()) === 2 && (await exp.getByText('填空版附一页答案').count()) === 1)
await exp.getByText('笔记版').click()
const multiDownloads = []
const onMultiDownload = (dl) => multiDownloads.push(dl)
page.on('download', onMultiDownload)
await exp.getByRole('button', { name: '导出 2 个版本' }).click()
await exp.getByText(/已分别导出 2 个 PDF/).waitFor({ timeout: 15000 })
for (let i = 0; i < 40 && multiDownloads.length < 2; i++) await page.waitForTimeout(50)
page.off('download', onMultiDownload)
const multiNames = multiDownloads.map((dl) => dl.suggestedFilename())
const multiPdfOk = (await Promise.all(multiDownloads.map(async (dl) => Buffer.from(readFileSync(await dl.path()).subarray(0, 5)).toString() === '%PDF-'))).every(Boolean)
check('选两个版本：全部分开导出为独立 PDF（不再打成 zip）', multiNames.length === 2 && multiNames.every((n) => /^测试学生-\d{4}-\d{2}-\d{2}-(中填英|笔记版)\.pdf$/.test(n)) && multiPdfOk, multiNames.join(','))
await exp.getByText('笔记版', { exact: true }).click() // 取消笔记版，只剩中填英
await exp.getByRole('radio', { name: /只要没掌握的/ }).click()
const [two] = await Promise.all([page.waitForEvent('download'), exp.getByRole('button', { name: '导出 PDF' }).click()])
const pdfBytes = readFileSync(await two.path())
check('选一个版本：直接下载 PDF，文件名「学生名-日期-中填英.pdf」', /^测试学生-\d{4}-\d{2}-\d{2}-中填英\.pdf$/.test(two.suggestedFilename()) && pdfBytes.subarray(0, 5).toString() === '%PDF-', two.suggestedFilename())
check('导出后窗口里提示已导出', (await exp.getByText(/已导出：/).count()) === 1)
await exp.getByRole('button', { name: '关闭' }).click()
check('学生页有「笔记」列表，点一条能打开面板', (await page.locator('.note-list li').count()) === 3)
await page.locator('.note-list button').first().click()
check('从笔记列表打开面板，内容是已写的笔记', (await page.getByRole('dialog', { name: /的笔记$/ }).locator('textarea').inputValue()).startsWith('常和 of 连用'))
await page.getByRole('dialog', { name: /的笔记$/ }).getByRole('button', { name: '关闭笔记' }).click()
await page.screenshot({ path: `${SP}/walk-review-student.png` })

// =============== 四、第二节课：出词顺序 ===============
const info2 = await page.locator('.card-text.num').first().innerText()
check('第二次开课前提示：其中 6 个是上次没掌握的', info2.includes('6 个是上次没掌握'), info2)
await page.getByRole('button', { name: '开始上课' }).click()
await page.waitForSelector('.row')
const lesson2Words = await page.locator('.row-en').allInnerTexts()
const expectFirst6 = lesson1Words.slice(1, 7)
check('第二节课：上次没掌握的 6 个词排在最前', JSON.stringify(lesson2Words.slice(0, 6)) === JSON.stringify(expectFirst6), lesson2Words.slice(0, 6).join(','))
check('第二节课：这 6 个词都标注了"上次未掌握"，别的词没有', (await page.locator('.row-note').count()) === 6 && (await page.locator('.row').nth(5).locator('.row-note').count()) === 1 && (await page.locator('.row').nth(6).locator('.row-note').count()) === 0)
check('第二节课：然后接着往后学（跳过已掌握的第 1 个和会的第 8 个）', lesson2Words[6] === lesson1Words[8], `${lesson2Words[6]} 应为 ${lesson1Words[8]}`)
check('第二节课：已掌握和会的词不再出现', !lesson2Words.includes(lesson1Words[0]) && !lesson2Words.includes(lesson1Words[7]))
await page.screenshot({ path: `${SP}/walk-pretest-2.png` })

// =============== 五、中途退出再继续、放弃不记录 ===============
await page.locator('.circle-btn.bad').nth(0).click()
await page.getByRole('button', { name: '返回' }).click()
check('中途返回：回到学生页，出现"这节课还没上完"', (await title()) === '测试学生' && (await page.locator('.card h3', { hasText: '这节课还没上完' }).count()) === 1)
await page.getByRole('button', { name: '返回' }).click()
check('首页顶部提示有没上完的课', (await page.locator('.banner').count()) === 1 && (await page.locator('.tag').count()) === 1)
await page.locator('.s-row', { hasText: '测试学生' }).click()
await page.getByRole('button', { name: '继续上课' }).click()
await page.waitForSelector('.row')
check('继续上课：之前标的还在', (await stage()) === '学前检测' && (await page.locator('.circle-btn.bad.is-on').count()) === 1)
await page.getByRole('button', { name: '返回' }).click()
await page.getByRole('button', { name: '放弃这节课', exact: true }).click()
await page.locator('.dialog').getByRole('button', { name: '放弃这节课' }).click()
d = await dataSettled()
check('放弃：不记录任何进度，课堂卡片消失', d.history.length === 1 && (await page.locator('.card h3', { hasText: '这节课还没上完' }).count()) === 0 && (await page.getByRole('button', { name: '开始上课' }).count()) === 1)
check('放弃后进度没变', JSON.stringify(d.progress) === JSON.stringify({ [`${d.students[0].id}:${demo.id}`]: st }))

// =============== 六、重新导入同一本词库：进度保留 ===============
await page.getByRole('button', { name: '返回' }).click()
await page.getByRole('tab', { name: /词库/ }).click()
const csvRows = [['英文', '音标', '词性', '中文', '单元'], ...demo.words.map((w) => [w.word, w.phonetic, w.pos || 'phrase', w.id === demo.words[2].id ? '改过的释义' : w.meaning, (w.units ?? []).join('')])]
const csv = csvRows.map((r) => r.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(',')).join('\n')
await page.getByRole('button', { name: '导入词库' }).click()
await page.locator('input[type=file]').setInputFiles({ name: `${demo.name}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') })
await page.waitForSelector('.import-summary')
check('导入预览：读到全部词条，同名词库默认"更新"', (await page.locator('.import-summary').innerText()).includes(String(demo.words.length)) && (await page.getByRole('radio').first().isChecked()))
check('导入预览：说明保留进度的词条数', (await page.locator('.import-choice small').first().innerText()).includes(`${demo.words.length} 个词条保留进度`))
await page.screenshot({ path: `${SP}/walk-import.png` })
await page.getByRole('button', { name: '更新词库' }).click()
d = await dataSettled()
check('更新：仍然只有一本词库，进度原样保留，释义已更新', d.wordbooks.length === 1 && JSON.stringify(d.progress[`${d.students[0].id}:${demo.id}`]) === JSON.stringify(st) && d.wordbooks[0].words[2].meaning === '改过的释义')

// =============== 七、导入 xlsx（结构和真实词表一样）：新词库 ===============
const wb = XLSX.utils.book_new()
const sheet = XLSX.utils.aoa_to_sheet([
  ['示例教材 · 词汇表'],
  ['说明文字：音标为空的是短语'],
  ['Unit', 'English (单词/短语)', 'Phonetic (音标)', 'POS (词性)', 'Chinese (中文意思)', 'Textbook Page'],
  [1, 'bring about', '', 'phrase', '带来；引起', 'p.1'],
  [1, 'rough', '/rʌf/', 'adj.', '崎岖的', 'p.2'],
  [2, 'valuable', '/ˈvæljuəbl/', 'adj.', '宝贵的', 'p.3'],
  [3, 'valuable', '/ˈvæljuəbl/', 'adj.', '宝贵的', 'p.9'],
  ['数据来源于教材参考书。'],
])
sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } }, { s: { r: 7, c: 0 }, e: { r: 7, c: 5 } }]
XLSX.utils.book_append_sheet(wb, sheet, '词汇表')
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Unit', '词数'], [1, 2], [2, 1]]), '按单元统计')
await page.getByRole('button', { name: '导入词库' }).click()
await page.locator('input[type=file]').setInputFiles({ name: '第二本教材.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })) })
await page.waitForSelector('.import-summary')
const sum = await page.locator('.import-summary').innerText()
check('xlsx 导入预览：3 个词条（重复的合并）、3 个单元、选对了工作表', sum.includes('3') && sum.includes('3 个单元') && sum.includes('词汇表') && sum.includes('合并了 1 行'), sum.replace(/\s+/g, ' '))
check('xlsx 导入预览：空音标的短语没有错位', (await page.locator('.preview-row', { hasText: 'bring about' }).innerText()).includes('带来；引起'))
check('xlsx 导入：新名字，不会出现"更新"选项', (await page.getByRole('radio').count()) === 0)
await page.getByRole('button', { name: /导入 3 个词/ }).click()
d = await dataSettled()
check('xlsx 导入：词库变成两本，词条 id 是"单词|词性"', d.wordbooks.length === 2 && d.wordbooks[1].name === '第二本教材' && d.wordbooks[1].words.map((w) => w.id).join(',') === 'bring about|,rough|adj.,valuable|adj.')
check('xlsx 导入：合并后的词条记下所有单元', JSON.stringify(d.wordbooks[1].words[2].units) === '["2","3"]')
await page.getByRole('tab', { name: /词库/ }).waitFor()
await page.screenshot({ path: `${SP}/walk-wordbooks.png` })

// =============== 八、备份：导出 → 删掉学生 → 导入备份恢复 ===============
await page.getByRole('button', { name: '备份' }).click()
const dlgText = await page.locator('.dialog').innerText()
check('备份对话框：显示现有数据量和数据保存位置', dlgText.includes('1 个学生') && dlgText.includes('2 本词库') && dlgText.includes('1 次上课记录') && dlgText.includes(server.dataDir))
await page.screenshot({ path: `${SP}/walk-backup.png` })
const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出备份' }).click()])
const exportedText = readFileSync(await download.path(), 'utf8')
const exported = JSON.parse(exportedText)
check('导出：文件名带本地日期，内容带应用标记，数据完整', /^词课堂备份-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(download.suggestedFilename()) && exported.app === 'word-teacher' && exported.format === 1 && exported.data.students.length === 1 && exported.data.history.length === 1, download.suggestedFilename())
await page.getByRole('button', { name: '关闭' }).click()

await page.getByRole('tab', { name: /学生/ }).click()
await page.locator('.s-row', { hasText: '测试学生' }).click()
await page.getByRole('button', { name: '删除这个学生' }).click()
await page.locator('.dialog').getByRole('button', { name: '删除学生' }).click()
d = await dataSettled()
check('删掉学生后，学生、进度、记录都没了（模拟误操作）', d.students.length === 0 && d.history.length === 0 && Object.keys(d.progress).length === 0)

await page.getByRole('button', { name: '备份' }).click()
await page.locator('.dialog input[type=file]').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'other-app', format: 1, data: exported.data })) })
await page.locator('.dialog .form-hint.is-error').waitFor()
check('导入别的应用的文件：拒绝并说明原因', (await page.locator('.dialog .form-hint.is-error').innerText()).includes('不是「词课堂」'))
await page.locator('.dialog input[type=file]').setInputFiles({ name: 'junk.json', mimeType: 'application/json', buffer: Buffer.from('{"hello": 1}') })
await page.waitForTimeout(300)
check('导入乱七八糟的 json：拒绝', (await page.locator('.dialog .form-hint.is-error').count()) === 1 && (await page.getByRole('button', { name: '用这份备份替换现有数据' }).count()) === 0)
await page.locator('.dialog input[type=file]').setInputFiles(await download.path())
await page.getByRole('button', { name: '用这份备份替换现有数据' }).waitFor()
check('导入备份：先显示这份备份里有什么，并提醒会替换现有数据', (await page.locator('.dialog .form-hint.is-warn').innerText()).includes('1 个学生') && (await page.locator('.dialog .form-hint.is-warn').innerText()).includes('替换掉现在的全部数据'))
await page.getByRole('button', { name: '用这份备份替换现有数据' }).click()
await page.getByText('已恢复。').waitFor()
d = await dataSettled()
check('导入备份：数据完全恢复，和导出时一模一样', JSON.stringify(d) === JSON.stringify(exported.data))
const backupFiles = readdirSync(join(server.dataDir, 'backups'))
check('替换之前，电脑自动留了一份"导入前"的备份', backupFiles.some((n) => n.startsWith('before-import-')), backupFiles.join(','))
await page.getByRole('button', { name: '关闭' }).click()
await page.reload()
await page.waitForSelector('.s-row')
check('刷新页面后，恢复的数据还在（数据在文件里，不在浏览器里）', (await page.locator('.s-row', { hasText: '测试学生' }).count()) === 1)
check('数据文件和自动备份都在数据目录里', existsSync(join(server.dataDir, 'data.json')) && existsSync(join(server.dataDir, 'backups')))

// =============== 九、把浏览器里的旧数据迁移到数据文件；两个窗口同步 ===============
const server2 = await startTestServer({ port: 5182 })
const seed = makeSeed()
const context2 = await browser.newContext({ viewport: { width: 1600, height: 900 } })
await context2.addInitScript((s) => { if (!localStorage.getItem('wt:v1:data')) localStorage.setItem('wt:v1:data', s) }, JSON.stringify(seed)) // 模拟旧版本留在浏览器里的数据
const pageA = await context2.newPage()
const errorsA = []
pageA.on('pageerror', (e) => errorsA.push(e.message))
await pageA.goto(server2.base)
await pageA.waitForSelector('.s-row')
check('迁移：浏览器里的旧数据出现在名单里', (await pageA.locator('.s-row').count()) === seed.students.length)
check('迁移：提示用户已搬到数据文件，旧数据没有删除', (await pageA.locator('.toast').innerText()).includes('搬到了电脑上的数据文件') && (await pageA.locator('.toast').innerText()).includes('没有删除'))
const fileData = await (await fetch(`${server2.base}/api/data`)).json()
check('迁移：数据文件里有了这些学生和进度', fileData.exists && fileData.data.students.length === seed.students.length && Object.keys(fileData.data.progress).length === 1)
const local = await pageA.evaluate(() => ({ data: localStorage.getItem('wt:v1:data'), flag: localStorage.getItem('wt:v1:data:migrated') }))
check('迁移：浏览器里的旧数据还在，只是打上了"已迁移"标记', local.data !== null && local.flag !== null)
await pageA.getByRole('button', { name: '新建学生' }).click()
await pageA.getByPlaceholder('学生姓名').fill('迁移之后新建的')
await pageA.getByRole('button', { name: '创建' }).click()
await pageA.getByRole('button', { name: '返回' }).click()
await pageA.reload()
await pageA.waitForSelector('.s-row')
check('迁移之后新建的学生，刷新后还在（以数据文件为准，不会被浏览器里的旧副本盖掉）', (await pageA.locator('.s-row').count()) === seed.students.length + 1 && (await pageA.locator('.toast').count()) === 0)

const pageB = await context2.newPage()
await pageB.goto(server2.base)
await pageB.waitForSelector('.s-row')
await pageA.getByRole('button', { name: '新建学生' }).click()
await pageA.getByPlaceholder('学生姓名').fill('窗口A新建的')
await pageA.getByRole('button', { name: '创建' }).click()
await pageA.getByRole('button', { name: '返回' }).click()
await pageA.waitForTimeout(500)
await pageB.bringToFront()
await pageB.evaluate(() => window.dispatchEvent(new Event('focus')))
await pageB.getByText('窗口A新建的').waitFor({ timeout: 5000 })
check('两个窗口：A 窗口新建的学生，B 窗口切回来时自动出现', (await pageB.locator('.s-row', { hasText: '窗口A新建的' }).count()) === 1)
// B 窗口手里是已经同步过的数据，再新建一个，A 窗口那个也不能丢
await pageB.getByRole('button', { name: '新建学生' }).click()
await pageB.getByPlaceholder('学生姓名').fill('窗口B新建的')
await pageB.getByRole('button', { name: '创建' }).click()
await pageB.waitForTimeout(500)
const merged = (await (await fetch(`${server2.base}/api/data`)).json()).data.students.map((x) => x.name)
check('两个窗口各自新建：两边的学生都在，一个都没丢', merged.includes('窗口A新建的') && merged.includes('窗口B新建的') && merged.includes('迁移之后新建的'), merged.join(','))
check('迁移和多窗口过程没有页面报错', errorsA.length === 0, errorsA.join(' | '))
await context2.close()
await server2.stop()

check('整个过程没有页面报错', errors.length === 0, errors.join(' | '))
const failed = results.filter((r) => !r.ok)
console.log(`\n共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
for (const f of failed) console.log('  ✗', f.name, f.detail)
await browser.close()
await server.stop()
// 最重要的一条：整个测试过程，真实的数据文件一个字节都没变
const realAfter = realDataFingerprint()
if (realBefore !== realAfter) { console.log('FAIL 真实数据文件被测试改动了！', realBefore, '→', realAfter); process.exit(1) }
console.log(`真实数据文件没有被改动（${realAfter === 'no-file' ? '本来就没有' : '指纹一致'}）`)
process.exit(failed.length ? 1 : 0)
