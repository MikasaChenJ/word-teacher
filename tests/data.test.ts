import { describe, expect, it } from 'vitest'
import { dataReducer, emptyData } from '../src/data/actions'
import { applyLessonResult, buildPretestWords, progressKey, statusesOf, UNMASTERED_NOTE, wordbookProgress, wordbookUnits } from '../src/data/progress'
import { parseData } from '../src/data/schema'
import { applyAction, DATA_KEY, loadData, saveData } from '../src/data/storage'
import type { AppData, ReviewTask, Wordbook } from '../src/data/types'
import { addDays, DEFAULT_REVIEW_PLAN_COUNT, dueReviews, isValidReviewPlan, isValidReviewPlanCount, lessonOriginDate, lessonOriginLabel, lessonReviewTotal, localDate, nextReview, REVIEW_PLAN_COUNTS, reviewOrdinalLabel, reviewState, reviewWords } from '../src/data/review'
import { finishLesson, makeWords, startLesson } from './helpers'

const book = (n = 30): Wordbook => ({ id: 'B1', name: '测试词库', importedAt: 0, words: makeWords(n) })

function withStudent(b: Wordbook = book()): AppData {
  let d = dataReducer(emptyData(), { type: 'import-wordbook', mode: 'new', id: b.id, name: b.name, words: b.words, now: 1 })
  d = dataReducer(d, { type: 'add-student', id: 'S1', name: '小明', note: '', wordbookId: b.id, now: 2 })
  return d
}

/** 学第一节课：前 7 个词不会，其中第 1 个掌握，其余没掌握；第 8 个词标会 */
function afterFirstLesson(d: AppData) {
  const b = d.wordbooks[0]!
  const { words } = buildPretestWords(b, statusesOf(d, 'S1', b.id))
  const lesson = finishLesson(startLesson({ words }), { unknown: [0, 1, 2, 3, 4, 5, 6], known: [7], masteredQueue: [0] })
  return { data: dataReducer(d, { type: 'finish-lesson', lesson }), lesson }
}

describe('出词规则', () => {
  it('上次没掌握的排最前并带标注，然后是没学过的词，按词库顺序', () => {
    const b = book()
    const statuses = { 'w5|': 'unmastered', 'w2|': 'unmastered', 'w0|': 'learned', 'w1|': 'known' } as const
    const got = buildPretestWords(b, statuses)
    expect(got.words.slice(0, 2).map((w) => w.id)).toEqual(['w2|', 'w5|'])
    expect(got.notes).toEqual({ 'w2|': UNMASTERED_NOTE, 'w5|': UNMASTERED_NOTE })
    expect(got.words.slice(2, 5).map((w) => w.id)).toEqual(['w3|', 'w4|', 'w6|'])
    expect(got.words.map((w) => w.id)).not.toContain('w0|')
    expect(got.words.map((w) => w.id)).not.toContain('w1|')
    expect(got.words).toHaveLength(28)
  })

  it('单元筛选只作用于没学过的词；词条出现在任一选中单元就算', () => {
    const b = book()
    b.words[3] = { ...b.words[3]!, unit: '1', units: ['1', '3'] }
    const statuses = { 'w25|': 'unmastered' } as const
    const got = buildPretestWords(b, statuses, ['3'])
    expect(got.words[0]!.id).toBe('w25|') // 上次没掌握的，不受筛选限制
    const fresh = got.words.slice(1).map((w) => w.id)
    expect(fresh).toContain('w3|') // 多单元的词条，因为它也在 3 单元
    expect(fresh).toContain('w20|')
    expect(fresh).not.toContain('w5|')
  })

  it('空的筛选等于全部单元', () => {
    expect(buildPretestWords(book(), {}, []).words).toHaveLength(30)
    expect(buildPretestWords(book(), {}, null).words).toHaveLength(30)
  })

  it('单元按数字大小排序', () => {
    const b = book()
    b.words = [...makeWords(1), { ...makeWords(1)[0]!, id: 'x|', unit: '10' }, { ...makeWords(1)[0]!, id: 'y|', unit: '2' }]
    expect(wordbookUnits(b)).toEqual(['1', '2', '10'])
  })

  it('进度统计', () => {
    const got = wordbookProgress(book(), { 'w0|': 'known', 'w1|': 'learned', 'w2|': 'unmastered' })
    expect(got).toEqual({ total: 30, passed: 2, unmastered: 1, untouched: 27 })
  })
})

describe('课堂结果写入', () => {
  it('会、掌握、没掌握分别写成 known / learned / unmastered，并记一条历史', () => {
    const { data, lesson } = afterFirstLesson(withStudent())
    const st = statusesOf(data, 'S1', 'B1')
    expect(st['w7|']).toBe('known')
    expect(st['w0|']).toBe('learned')
    for (const id of ['w1|', 'w2|', 'w3|', 'w4|', 'w5|', 'w6|']) expect(st[id]).toBe('unmastered')
    expect(data.history).toHaveLength(1)
    expect(data.history[0]).toMatchObject({ id: lesson.id, studentId: 'S1', wordbookId: 'B1', known: ['w7|'], mastered: ['w0|'] })
    expect(data.history[0]!.unmastered).toHaveLength(6)
    expect(data.history[0]!.studied).toHaveLength(7)
    expect(Object.keys(st)).toHaveLength(8)
  })

  it('继续学习的多轮成绩一起记入同一条历史', () => {
    const d = withStudent()
    const words = d.wordbooks[0]!.words
    const lesson = {
      ...startLesson({ words: words.slice(10) }),
      stage: 'done' as const,
      finishedAt: 5,
      pretestMarks: [true, false, false, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
      queue: [words[11]!, words[12]!],
      posttestMarks: [true, false],
      earlier: { known: ['w0|'], queue: [words[1]!], marks: [false] },
    }
    const got = applyLessonResult(d, lesson)
    const st = statusesOf(got, 'S1', 'B1')
    expect(st['w0|']).toBe('known')
    expect(st['w10|']).toBe('known')
    expect(st['w1|']).toBe('unmastered')
    expect(st['w11|']).toBe('learned')
    expect(st['w12|']).toBe('unmastered')
    expect(got.history[0]).toMatchObject({ known: ['w0|', 'w10|'], mastered: ['w11|'], unmastered: ['w1|', 'w12|'] })
    expect(got.history[0]!.studied).toEqual(['w1|', 'w11|', 'w12|'])
    expect(got.reviews.map((t) => t.wordIds)).toEqual(Array.from({ length: 5 }, () => ['w1|', 'w11|', 'w12|']))
  })

  it('同一节课重复提交只记一次', () => {
    const { data, lesson } = afterFirstLesson(withStudent())
    const again = applyLessonResult(data, lesson)
    expect(again).toBe(data)
    expect(dataReducer(data, { type: 'finish-lesson', lesson }).history).toHaveLength(1)
  })

  it('没走到小结的课（中途退出、放弃）什么都不记', () => {
    const d = withStudent()
    const lesson = startLesson({ words: d.wordbooks[0]!.words })
    expect(dataReducer(d, { type: 'finish-lesson', lesson })).toBe(d)
    const marked = { ...lesson, pretestMarks: lesson.pretestMarks.map(() => true) }
    expect(dataReducer(d, { type: 'finish-lesson', lesson: marked })).toBe(d)
  })

  it('对应的学生或词库已经不存在（旧的试用课）就跳过，不报错', () => {
    const { lesson } = afterFirstLesson(withStudent())
    const old = { ...lesson, id: 'L-old', studentId: 'demo', wordbookId: 'demo-book' }
    const d = withStudent()
    expect(dataReducer(d, { type: 'finish-lesson', lesson: old })).toBe(d)
  })

  it('下一节课：会的和已掌握的不再出现，没掌握的排最前，然后接着往后学', () => {
    const { data } = afterFirstLesson(withStudent())
    const next = buildPretestWords(data.wordbooks[0]!, statusesOf(data, 'S1', 'B1'))
    expect(next.unmasteredCount).toBe(6)
    expect(next.words.slice(0, 6).map((w) => w.id)).toEqual(['w1|', 'w2|', 'w3|', 'w4|', 'w5|', 'w6|'])
    expect(next.words[6]!.id).toBe('w8|') // w7 是会的，跳过
    expect(next.words.map((w) => w.id)).not.toContain('w0|')
    expect(next.words.map((w) => w.id)).not.toContain('w7|')
  })

  it('这个学生的进度不影响别的学生', () => {
    let { data } = afterFirstLesson(withStudent())
    data = dataReducer(data, { type: 'add-student', id: 'S2', name: '小红', note: '', wordbookId: 'B1', now: 3 })
    expect(buildPretestWords(data.wordbooks[0]!, statusesOf(data, 'S2', 'B1')).words).toHaveLength(30)
  })
})

describe('词库和学生管理', () => {
  it('重新导入同一本词库：词条 id 没变的词，进度保留', () => {
    const { data } = afterFirstLesson(withStudent())
    const fixed = makeWords(30).map((w, i) => (i === 3 ? { ...w, meaning: '改过的释义', unit: '5' } : w)) // 改释义、挪单元，id 不变
    const updated = dataReducer(data, { type: 'import-wordbook', mode: 'update', targetId: 'B1', words: fixed, now: 9 })
    expect(updated.wordbooks).toHaveLength(1)
    expect(updated.wordbooks[0]!.id).toBe('B1')
    expect(statusesOf(updated, 'S1', 'B1')['w3|']).toBe('unmastered')
    expect(wordbookProgress(updated.wordbooks[0]!, statusesOf(updated, 'S1', 'B1')).passed).toBe(2)
  })

  it('更新词库后少掉的词，进度记录留着但不计入', () => {
    const { data } = afterFirstLesson(withStudent())
    const shorter = makeWords(30).slice(1) // 去掉了 w0
    const updated = dataReducer(data, { type: 'import-wordbook', mode: 'update', targetId: 'B1', words: shorter, now: 9 })
    expect(wordbookProgress(updated.wordbooks[0]!, statusesOf(updated, 'S1', 'B1')).passed).toBe(1)
  })

  it('删除词库：学生解除绑定，进度和历史保留', () => {
    const { data } = afterFirstLesson(withStudent())
    const deleted = dataReducer(data, { type: 'delete-wordbook', id: 'B1' })
    expect(deleted.wordbooks).toHaveLength(0)
    expect(deleted.students[0]!.wordbookId).toBeNull()
    expect(deleted.history).toHaveLength(1)
    expect(statusesOf(deleted, 'S1', 'B1')['w0|']).toBe('learned')
  })

  it('删除学生：他的进度和历史一起删，别人的不动', () => {
    let { data } = afterFirstLesson(withStudent())
    data = dataReducer(data, { type: 'add-student', id: 'S2', name: '小红', note: '', wordbookId: 'B1', now: 3 })
    data = { ...data, progress: { ...data.progress, [progressKey('S2', 'B1')]: { 'w0|': 'known' } } }
    const deleted = dataReducer(data, { type: 'delete-student', id: 'S1' })
    expect(deleted.students.map((s) => s.id)).toEqual(['S2'])
    expect(Object.keys(deleted.progress)).toEqual([progressKey('S2', 'B1')])
    expect(deleted.history).toHaveLength(0)
  })

  it('名字空白的学生、空白的改名都被拒绝', () => {
    const d = withStudent()
    expect(dataReducer(d, { type: 'add-student', id: 'X', name: '   ', note: '', wordbookId: null, now: 1 })).toBe(d)
    expect(dataReducer(d, { type: 'update-student', id: 'S1', patch: { name: '  ' } }).students[0]!.name).toBe('小明')
    expect(dataReducer(d, { type: 'rename-wordbook', id: 'B1', name: ' ' })).toBe(d)
    expect(dataReducer(d, { type: 'update-student', id: 'S1', patch: { name: ' 小刚 ' } }).students[0]!.name).toBe('小刚')
  })

  it('换词库再换回来，进度还在', () => {
    let { data } = afterFirstLesson(withStudent())
    data = dataReducer(data, { type: 'import-wordbook', mode: 'new', id: 'B2', name: '第二本', words: makeWords(5, 'z'), now: 5 })
    data = dataReducer(data, { type: 'update-student', id: 'S1', patch: { wordbookId: 'B2' } })
    expect(buildPretestWords(data.wordbooks[1]!, statusesOf(data, 'S1', 'B2')).words).toHaveLength(5)
    data = dataReducer(data, { type: 'update-student', id: 'S1', patch: { wordbookId: 'B1' } })
    expect(statusesOf(data, 'S1', 'B1')['w0|']).toBe('learned')
  })
})

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

describe('存档', () => {
  it('没有存档时是空数据；存了再读回来一致', () => {
    const storage = fakeStorage()
    expect(loadData(storage)).toEqual(emptyData())
    const d = withStudent()
    saveData(d, storage)
    expect(loadData(storage)).toEqual(d)
  })

  it('两个窗口同时开着：后改的不会覆盖先改的', () => {
    const storage = fakeStorage()
    applyAction({ type: 'add-student', id: 'A', name: '窗口A的学生', note: '', wordbookId: null, now: 1 }, storage)
    // 窗口 B 这时才打开，内存里是旧数据，但它改的时候会重新读取
    applyAction({ type: 'add-student', id: 'B', name: '窗口B的学生', note: '', wordbookId: null, now: 2 }, storage)
    applyAction({ type: 'set-duration', minutes: 30 }, storage)
    const final = loadData(storage)
    expect(final.students.map((s) => s.id)).toEqual(['A', 'B'])
    expect(final.prefs.lastDuration).toBe(30)
  })

  it('存档损坏：原文另存一份不丢，返回空数据，之后的保存不会毁掉那份原文', () => {
    const storage = fakeStorage({ [DATA_KEY]: '{这不是合法的 JSON' })
    expect(loadData(storage)).toEqual(emptyData())
    const backups = [...storage.map.keys()].filter((k) => k.startsWith(`${DATA_KEY}:corrupt-`))
    expect(backups).toHaveLength(1)
    expect(storage.map.get(backups[0]!)).toBe('{这不是合法的 JSON')
    applyAction({ type: 'add-student', id: 'A', name: '新学生', note: '', wordbookId: null, now: 1 }, storage)
    expect(storage.map.get(backups[0]!)).toBe('{这不是合法的 JSON')
  })

  it('版本不对或结构不对的存档都当作损坏', () => {
    expect(parseData('{"version":2}')).toBeNull()
    expect(parseData('{"version":1,"wordbooks":{}}')).toBeNull()
    expect(parseData('[]')).toBeNull()
    expect(parseData('null')).toBeNull()
  })

  it('课程时长偏好会保存', () => {
    const d = dataReducer(emptyData(), { type: 'set-duration', minutes: 30 })
    expect(parseData(JSON.stringify(d))!.prefs.lastDuration).toBe(30)
  })
})

describe('抗遗忘', () => {
  const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 20, 0).getTime()
  const slot = { dueOn: '2026-05-02', dueTime: '16:30' }

  function lessonOf(d: AppData) {
    const b = d.wordbooks[0]!
    const lesson = finishLesson(startLesson({ words: buildPretestWords(b, {}).words }), { unknown: [0, 1, 2], known: [3], masteredQueue: [0, 1] })
    return { ...lesson, finishedAt: day(2026, 5, 1) }
  }

  it('日期推算：跨月、跨年、闰年', () => {
    expect(addDays('2026-01-30', 3)).toBe('2026-02-02')
    expect(addDays('2026-12-30', 7)).toBe('2027-01-06')
    expect(addDays('2028-02-27', 2)).toBe('2028-02-29')
    expect(localDate(day(2026, 3, 9))).toBe('2026-03-09')
  })

  it('结课默认生成 5 次，每次复习本课实际学过的全部词', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    const got = dataReducer(d, { type: 'finish-lesson', lesson })
    expect(got.reviews.map((t) => t.dueOn)).toEqual(['2026-05-02', '2026-05-03', '2026-05-04', '2026-05-06', '2026-05-08'])
    expect(got.reviews.map((t) => t.n)).toEqual([1, 2, 3, 4, 5])
    for (const task of got.reviews) {
      expect(task).toMatchObject({ id: `${lesson.id}:r${task.n}`, lessonId: lesson.id, studentId: 'S1', wordbookId: 'B1', dueTime: null, doneAt: null, forgot: [] })
      expect(task.wordIds).toEqual(['w0|', 'w1|', 'w2|'])
    }
  })

  it('10 次计划以选定的首次日期为准，保留首次时间，重复提交不会重排', () => {
    const d = withStudent()
    const lesson = { ...lessonOf(d), finishedAt: day(2026, 12, 25) }
    const reviewPlan = { count: 10, dueOn: '2026-12-31', dueTime: '16:30' } as const
    const got = dataReducer(d, { type: 'finish-lesson', lesson, reviewPlan })
    expect(got.history[0]?.endedAt).toBe(lesson.finishedAt)
    expect(got.reviews.map((t) => t.dueOn)).toEqual([
      '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-04', '2027-01-06',
      '2027-01-09', '2027-01-13', '2027-01-20', '2027-01-29', '2027-02-13',
    ])
    expect(got.reviews.map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(got.reviews.map((t) => t.dueTime)).toEqual(['16:30', ...Array(9).fill(null)])
    expect(dataReducer(got, { type: 'finish-lesson', lesson, reviewPlan: { ...reviewPlan, count: 5 } })).toBe(got)
  })

  it('1–10 次都能选：按标准间隔取前 N 次，0、11、小数和非数字不接受', () => {
    const d = withStudent()
    const lesson = { ...lessonOf(d), finishedAt: day(2026, 12, 25) }
    const one = dataReducer(d, { type: 'finish-lesson', lesson, reviewPlan: { count: 1, dueOn: '2026-12-31', dueTime: '16:30' } })
    expect(one.reviews.map((t) => [t.n, t.dueOn, t.dueTime])).toEqual([[1, '2026-12-31', '16:30']])
    const seven = dataReducer(d, { type: 'finish-lesson', lesson, reviewPlan: { count: 7, dueOn: '2026-12-31', dueTime: '16:30' } })
    expect(seven.reviews.map((t) => t.dueOn)).toEqual([
      '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-04', '2027-01-06', '2027-01-09', '2027-01-13',
    ])
    expect(REVIEW_PLAN_COUNTS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(DEFAULT_REVIEW_PLAN_COUNT).toBe(5)
    for (const count of REVIEW_PLAN_COUNTS) expect(isValidReviewPlanCount(count)).toBe(true)
    for (const count of [0, 11, 2.5, -1, '5', null, undefined, Number.NaN]) expect(isValidReviewPlanCount(count)).toBe(false)
    expect(isValidReviewPlan({ count: 11, dueOn: '2026-12-31', dueTime: '16:30' })).toBe(false)
  })

  it('「第几次（共几次）」按这节课最大的序号算；原课标签同一天多节课时带上时间', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    const data = dataReducer(d, { type: 'finish-lesson', lesson, reviewPlan: { count: 7, dueOn: '2026-05-03', dueTime: '16:30' } })
    const tasks = data.reviews.filter((t) => t.n !== 3)
    expect(lessonReviewTotal(tasks, tasks[0]!)).toBe(7)
    expect(reviewOrdinalLabel(2, 7)).toBe('第 2 次（共 7 次）')
    const startedAt = new Date(2026, 10, 20, 16, 0).getTime()
    const history = [{ id: 'L1', studentId: 'S1', startedAt }]
    expect(lessonOriginLabel(history, 'L1')).toBe('11月20日学的课')
    expect(lessonOriginLabel([...history, { id: 'L2', studentId: 'S1', startedAt: startedAt + 3_600_000 }], 'L1')).toBe('11月20日 16:00 学的课')
    expect(lessonOriginLabel([...history, { id: 'L2', studentId: 'S2', startedAt }], 'L1')).toBe('11月20日学的课')
    expect(lessonOriginLabel(history, 'nope')).toBe('原课记录缺失')
    expect(lessonOriginDate(history, 'L1')).toBe('11月20日')
    expect(lessonOriginDate([...history, { id: 'L2', studentId: 'S1', startedAt: startedAt + 3_600_000 }], 'L1')).toBe('11月20日 16:00')
    expect(lessonOriginDate(history, 'nope')).toBe('原课记录缺失')
  })

  it('实际没学词的课只记录学前结果', () => {
    const d = withStudent()
    const lesson = { ...lessonOf(d), queue: [], posttestMarks: [] }
    const got = dataReducer(d, { type: 'finish-lesson', lesson, reviewPlan: { count: 10, dueOn: '2026-05-03', dueTime: '16:30' } })
    expect(got.history[0]).toMatchObject({ known: ['w3|'], studied: [] })
    expect(got.reviews).toEqual([])
    expect(dataReducer(got, { type: 'schedule-review', lessonId: lesson.id, ...slot })).toBe(got)
  })

  it('旧课没有复习任务时可以补安排；不存在的课和无效日期不动', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    let data: AppData = { ...dataReducer(d, { type: 'finish-lesson', lesson }), reviews: [] }
    data = dataReducer(data, { type: 'schedule-review', lessonId: lesson.id, ...slot })
    data = dataReducer(data, { type: 'schedule-review', lessonId: lesson.id, dueOn: '2026-05-09', dueTime: null })
    expect(data.reviews.map((t) => t.n)).toEqual([1, 2])
    expect(new Set(data.reviews.map((t) => t.id)).size).toBe(2)
    expect(dataReducer(data, { type: 'schedule-review', lessonId: 'nope', ...slot })).toBe(data)
    expect(dataReducer(data, { type: 'schedule-review', lessonId: lesson.id, dueOn: 'x', dueTime: null })).toBe(data)
  })

  it('重排指定课，从首个未完成序号起算，保留已完成、补排和其他课', () => {
    const base = withStudent()
    const lesson = lessonOf(base)
    const original = dataReducer(base, { type: 'finish-lesson', lesson })
    const [first, second, third, fourth, fifth] = original.reviews as [ReviewTask, ReviewTask, ReviewTask, ReviewTask, ReviewTask]
    const done = { ...first, doneAt: 99, mode: 'word-to-meaning', forgot: first.wordIds.slice(0, 1) } as const
    const extra = { ...fifth, id: `${lesson.id}:r11`, n: 11 }
    const other = { ...first, id: 'other:r1', lessonId: 'other' }
    const before = { ...original, reviews: [done, second, fourth, fifth, extra, other] }
    const action = { type: 'rebuild-review-plan', lessonId: lesson.id, studentId: 'S1', plan: { count: 5, dueOn: '2026-12-31', dueTime: '15:20' } } as const
    const result = dataReducer(before, action)
    expect(result.reviews.find((t) => t.id === first.id)).toBe(done)
    expect(result.reviews.find((t) => t.id === extra.id)).toBe(extra)
    expect(result.reviews.find((t) => t.id === other.id)).toBe(other)
    expect(result.reviews.find((t) => t.id === second.id)).toEqual({ ...second, dueOn: '2026-12-31', dueTime: '15:20' })
    expect(result.reviews.find((t) => t.id === third.id)).toEqual({ ...third, dueOn: '2027-01-01', dueTime: null })
    expect(result.progress).toBe(before.progress)
    expect(result.history).toBe(before.history)
    expect(dataReducer(result, action)).toBe(result)
    expect(dataReducer(before, { ...action, studentId: 'other' })).toBe(before)
    expect(dataReducer(before, { ...action, plan: { ...action.plan, dueOn: '2026-02-30' } })).toBe(before)
  })

  it('改时间、取消安排：只能动还没做的；删掉后再安排，次数不会撞 id', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    let data = dataReducer(d, { type: 'finish-lesson', lesson })
    const id = data.reviews[0]!.id
    data = dataReducer(data, { type: 'reschedule-review', taskId: id, dueOn: '2026-06-01', dueTime: '09:00' })
    expect(data.reviews[0]).toMatchObject({ dueOn: '2026-06-01', dueTime: '09:00' })
    expect(dataReducer(data, { type: 'reschedule-review', taskId: id, dueOn: '坏', dueTime: null })).toBe(data)
    const done = dataReducer(data, { type: 'finish-review', taskId: id, mode: 'word-to-meaning', forgotIds: [], now: 5 })
    expect(dataReducer(done, { type: 'reschedule-review', taskId: id, dueOn: '2026-07-01', dueTime: null })).toBe(done)
    expect(dataReducer(done, { type: 'delete-review', taskId: id })).toBe(done)
    const again = dataReducer(done, { type: 'schedule-review', lessonId: lesson.id, ...slot })
    expect(again.reviews.map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 6])
    const removed = dataReducer(again, { type: 'delete-review', taskId: again.reviews[5]!.id })
    expect(removed).toEqual(done)
  })

  it('状态：安排在今天 / 还没到 / 做完 / 已过（都不限制开始）；待复习数；下一次按日期时间排', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    const saved = dataReducer(d, { type: 'finish-lesson', lesson })
    let data = dataReducer({ ...saved, reviews: [] }, { type: 'schedule-review', lessonId: lesson.id, dueOn: '2026-05-02', dueTime: '18:00' })
    data = dataReducer(data, { type: 'schedule-review', lessonId: lesson.id, dueOn: '2026-05-02', dueTime: '09:00' })
    data = dataReducer(data, { type: 'schedule-review', lessonId: lesson.id, dueOn: '2026-05-10', dueTime: null })
    const [t1, t2, t3] = data.reviews as [ReviewTask, ReviewTask, ReviewTask]
    expect(reviewState(t1, '2026-05-01')).toBe('upcoming')
    expect(reviewState(t1, '2026-05-02')).toBe('due')
    expect(reviewState(t1, '2026-05-03')).toBe('overdue')
    expect(reviewState({ ...t1, doneAt: 1 }, '2026-05-30')).toBe('done')
    expect(dueReviews(data, 'S1', '2026-05-02').map((t) => t.id)).toEqual([t1.id, t2.id])
    expect(dueReviews(data, 'S1', '2026-05-01')).toEqual([])
    expect(nextReview(data.reviews)?.id).toBe(t2.id) // 同一天 09:00 排在 18:00 前面
    const early = dataReducer(data, { type: 'finish-review', taskId: t3.id, mode: 'word-to-meaning', forgotIds: [], now: 1 })
    expect(early.reviews[2]!.doneAt).toBe(1)
    expect(nextReview(early.reviews)?.id).toBe(t2.id)
    expect(nextReview(early.reviews.map((t) => ({ ...t, doneAt: 1 })))).toBeUndefined()
  })

  it('做完复习：标不会的词改回未掌握；任务记结果；重复提交不生效', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    const data = dataReducer(d, { type: 'finish-lesson', lesson })
    const id = data.reviews[0]!.id
    expect(statusesOf(data, 'S1', 'B1')['w0|']).toBe('learned')
    const done = dataReducer(data, { type: 'finish-review', taskId: id, mode: 'word-to-meaning', forgotIds: ['w0|', 'w0|', 'not-in-task'], now: 99 })
    expect(statusesOf(done, 'S1', 'B1')['w0|']).toBe('unmastered')
    expect(done.reviews[0]).toMatchObject({ doneAt: 99, mode: 'word-to-meaning', forgot: ['w0|'] })
    expect(dataReducer(done, { type: 'finish-review', taskId: id, mode: 'meaning-to-word', forgotIds: [], now: 100 })).toBe(done)
    expect(dataReducer(data, { type: 'finish-review', taskId: 'nope', mode: null, forgotIds: [], now: 1 })).toBe(data)
    const calm = dataReducer(data, { type: 'finish-review', taskId: id, mode: 'meaning-to-word', forgotIds: [], now: 5 })
    expect(calm.progress).toBe(data.progress)
  })

  it('双方向抗遗忘：分别记录英转中与中转英，顶层遗忘取并集并回退未掌握，校验通过且兼容旧数据', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    const data = dataReducer(d, { type: 'finish-lesson', lesson })
    const id = data.reviews[0]!.id
    const done = dataReducer(data, {
      type: 'finish-review',
      taskId: id,
      mode: 'meaning-to-word',
      forgotIds: ['w0|', 'w1|'],
      results: {
        'word-to-meaning': { forgot: ['w0|', 'w0|', 'not-in-task'] },
        'meaning-to-word': { forgot: ['w1|'] },
      },
      testedIds: ['w0|', 'w1|', 'w2|'],
      now: 99,
    })
    expect(done.reviews[0]).toMatchObject({
      doneAt: 99,
      mode: 'meaning-to-word',
      forgot: ['w0|', 'w1|'],
      results: {
        'word-to-meaning': { forgot: ['w0|'] },
        'meaning-to-word': { forgot: ['w1|'] },
      },
    })
    expect(statusesOf(done, 'S1', 'B1')['w0|']).toBe('unmastered')
    expect(statusesOf(done, 'S1', 'B1')['w1|']).toBe('unmastered')
    expect(statusesOf(done, 'S1', 'B1')['w2|']).toBe('unmastered')
    expect(parseData(JSON.stringify(done))).toEqual(done)
    // 坏格式被拒绝
    expect(parseData(JSON.stringify({ ...done, reviews: [{ ...done.reviews[0]!, results: { bad: { forgot: [] } } }] }))).toBeNull()
    expect(parseData(JSON.stringify({ ...done, reviews: [{ ...done.reviews[0]!, results: { 'word-to-meaning': { forgot: ['not-in-task'] } } }] }))).toBeNull()
  })

  it('删除学生一起删掉他的复习任务；词库里没有的词跳过', () => {
    const d = withStudent()
    const data = dataReducer(d, { type: 'finish-lesson', lesson: lessonOf(d) })
    expect(dataReducer(data, { type: 'delete-student', id: 'S1' }).reviews).toEqual([])
    expect(reviewWords(data.reviews[0]!, makeWords(2)).map((w) => w.id)).toEqual(['w0|', 'w1|'])
  })

  it('在线更新词条释义/音标保留原有 id 与学生进度；一键顺延逾期复习只动该学生的逾期未完成任务', () => {
    const d = withStudent()
    const lesson = lessonOf(d)
    let data = dataReducer(d, { type: 'finish-lesson', lesson })
    data = dataReducer(data, { type: 'update-word', wordbookId: 'B1', wordId: 'w0|', patch: { meaning: '新释义', phonetic: '/new/', pos: 'n.' } })
    expect(data.wordbooks[0]!.words[0]).toMatchObject({ id: 'w0|', meaning: '新释义', phonetic: '/new/', pos: 'n.' })
    expect(statusesOf(data, 'S1', 'B1')['w0|']).toBe('learned')
    // 顺延逾期复习
    const withOverdue: AppData = {
      ...data,
      reviews: [
        { ...data.reviews[0]!, dueOn: '2026-04-01', doneAt: null },
        { ...data.reviews[1]!, dueOn: '2026-04-02', doneAt: 123 },
        { ...data.reviews[2]!, dueOn: '2026-05-10', doneAt: null },
      ],
    }
    const postponed = dataReducer(withOverdue, { type: 'postpone-overdue-reviews', studentId: 'S1', today: '2026-05-01', targetDate: '2026-05-01' })
    expect(postponed.reviews[0]!.dueOn).toBe('2026-05-01')
    expect(postponed.reviews[1]!.dueOn).toBe('2026-04-02') // 已完成不动
    expect(postponed.reviews[2]!.dueOn).toBe('2026-05-10') // 未逾期不动
  })

  it('存档校验：旧数据文件没有 reviews 当作空；任务原样读回；旧版任务（带次数档位、没有时间）也能读；坏格式被拒绝', () => {
    const d = withStudent()
    const data = dataReducer(d, { type: 'finish-lesson', lesson: lessonOf(d) })
    const { reviews: _drop, ...old } = data
    expect(parseData(JSON.stringify(old))?.reviews).toEqual([])
    expect(parseData(JSON.stringify(data))).toEqual(data)
    const { dueTime: _t, ...legacy } = data.reviews[0]!
    const migrated = parseData(JSON.stringify({ ...data, reviews: [{ ...legacy, total: 5 }] }))
    expect(migrated?.reviews[0]).toMatchObject({ dueOn: '2026-05-02', dueTime: null })
    expect(parseData(JSON.stringify({ ...data, reviews: [{ ...data.reviews[0]!, dueOn: '明天' }] }))).toBeNull()
    expect(parseData(JSON.stringify({ ...data, reviews: [{ ...data.reviews[0]!, dueTime: '25:99' }] }))).toBeNull()
  })
})

describe('单词笔记', () => {
  const note = (d: AppData, wordId: string, text: string, studentId = 'S1') => dataReducer(d, { type: 'set-note', studentId, wordbookId: 'B1', wordId, text })

  it('写、改、清空：清空就删掉；跟着学生和词库存', () => {
    const d = withStudent()
    const a = note(d, 'w1|', '常和 of 连用')
    expect(a.notes['S1:B1']).toEqual({ 'w1|': '常和 of 连用' })
    const b = note(a, 'w1|', '改了  \n  ') // 末尾空白去掉
    expect(b.notes['S1:B1']).toEqual({ 'w1|': '改了' })
    expect(note(b, 'w1|', '改了')).toBe(b) // 没变化不产生新数据
    const c = note(b, 'w2|', '另一个')
    expect(Object.keys(c.notes['S1:B1']!)).toEqual(['w1|', 'w2|'])
    expect(note(note(c, 'w1|', ''), 'w2|', '   ').notes).toEqual({})
  })

  it('超过 2000 字、学生不存在都不会写进去', () => {
    const d = withStudent()
    expect(note(d, 'w1|', 'x'.repeat(2001))).toBe(d)
    expect(note(d, 'w1|', 'x'.repeat(2000)).notes['S1:B1']!['w1|']).toHaveLength(2000)
    expect(note(d, 'w1|', '笔记', 'nobody')).toBe(d)
  })

  it('笔记不属于某一节课：上完课、复习后还在；删除学生一起删，删除词库不删', () => {
    const { data } = afterFirstLesson(note(withStudent(), 'w0|', '重点'))
    expect(data.notes['S1:B1']).toEqual({ 'w0|': '重点' })
    expect(dataReducer(data, { type: 'delete-wordbook', id: 'B1' }).notes['S1:B1']).toEqual({ 'w0|': '重点' })
    expect(dataReducer(data, { type: 'delete-student', id: 'S1' }).notes).toEqual({})
  })

  it('存档校验：旧文件没有 notes 当作空；原样读回；坏格式、太长、不是文字的被拒绝', () => {
    const data = note(withStudent(), 'w1|', '笔记')
    const { notes: _n, ...old } = data
    expect(parseData(JSON.stringify(old))?.notes).toEqual({})
    expect(parseData(JSON.stringify(data))).toEqual(data)
    expect(parseData(JSON.stringify({ ...data, notes: { 'S1:B1': { 'w1|': 5 } } }))).toBeNull()
    expect(parseData(JSON.stringify({ ...data, notes: { 'S1:B1': { 'w1|': 'x'.repeat(2001) } } }))).toBeNull()
    expect(parseData(JSON.stringify({ ...data, notes: [] }))).toBeNull()
  })
})
