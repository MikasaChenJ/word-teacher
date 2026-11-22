import { lessonTotals, type LessonState } from '../lesson/reducer'
import type { Word } from '../lesson/types'
import { addDays, DEFAULT_REVIEW_PLAN_COUNT, localDate, makeReviewTask, reviewPlanDates, type ReviewPlan } from './review'
import type { AppData, LessonRecord, ProgressMap, Wordbook } from './types'

export const progressKey = (studentId: string, wordbookId: string) => `${studentId}:${wordbookId}`

export function statusesOf(data: AppData, studentId: string, wordbookId: string): ProgressMap {
  return data.progress[progressKey(studentId, wordbookId)] ?? {}
}

export const wordUnits = (word: Word) => word.units ?? (word.unit ? [word.unit] : [])

/** 词库里出现的单元，按数字大小排（Unit 2 排在 Unit 10 前面）。 */
export function wordbookUnits(book: Wordbook): string[] {
  const set = new Set<string>()
  for (const w of book.words) for (const u of wordUnits(w)) set.add(u)
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

export const UNMASTERED_NOTE = '上次未掌握'

/**
 * 学前检测要出哪些词：
 * 1. 以前学后检测没掌握的词排最前，标注"上次未掌握"（不受单元筛选限制）
 * 2. 然后是没接触过的词，按词库顺序，可以按单元筛选（词条出现在任一选中的单元就算）
 * 会的词和已掌握的词不再出现。
 */
export function buildPretestWords(book: Wordbook, statuses: ProgressMap, units: string[] | null = null) {
  const unmastered: Word[] = []
  const fresh: Word[] = []
  const wanted = units && units.length > 0 ? new Set(units) : null
  for (const word of book.words) {
    const status = statuses[word.id]
    if (status === 'unmastered') unmastered.push(word)
    else if (!status && (!wanted || wordUnits(word).some((u) => wanted.has(u)))) fresh.push(word)
  }
  const notes: Record<string, string> = {}
  for (const w of unmastered) notes[w.id] = UNMASTERED_NOTE
  return { words: [...unmastered, ...fresh], notes, unmasteredCount: unmastered.length }
}

export function wordbookProgress(book: Wordbook, statuses: ProgressMap) {
  let passed = 0
  let unmastered = 0
  for (const w of book.words) {
    const s = statuses[w.id]
    if (s === 'known' || s === 'learned') passed += 1
    else if (s === 'unmastered') unmastered += 1
  }
  return { total: book.words.length, passed, unmastered, untouched: book.words.length - passed - unmastered }
}

/**
 * 课堂结束（点"完成"）时把结果写进学生进度和历史。
 * - 只在 stage === 'done' 时才记；中途退出、放弃的课不记任何东西。
 * - 用课堂 id 当记录 id：同一节课点两次"完成"、或在小结页刷新后再完成，都不会重复记。
 * - 课堂对应的学生或词库已经不存在（比如旧的试用课）就跳过，不报错。
 */
export function applyLessonResult(data: AppData, lesson: LessonState, reviewPlan?: ReviewPlan): AppData {
  if (lesson.stage !== 'done') return data
  if (data.history.some((r) => r.id === lesson.id)) return data
  const student = data.students.find((s) => s.id === lesson.studentId)
  const book = data.wordbooks.find((b) => b.id === lesson.wordbookId)
  if (!student || !book) return data

  const key = progressKey(student.id, book.id)
  const next: ProgressMap = { ...(data.progress[key] ?? {}) }
  const total = lessonTotals(lesson)
  const known = total.known
  for (const id of known) next[id] = 'known'
  const mastered: string[] = []
  const unmastered: string[] = []
  total.queue.forEach((w, i) => {
    const mark = total.marks[i]
    if (mark === true) {
      next[w.id] = 'learned'
      mastered.push(w.id)
    } else if (mark === false) {
      next[w.id] = 'unmastered'
      unmastered.push(w.id)
    }
  })

  const record: LessonRecord = {
    id: lesson.id,
    studentId: student.id,
    wordbookId: book.id,
    startedAt: lesson.startedAt,
    endedAt: lesson.finishedAt ?? Date.now(),
    durationMinutes: lesson.durationMinutes,
    known,
    studied: total.queue.map((w) => w.id),
    mastered,
    unmastered,
  }
  const firstDueOn = reviewPlan?.dueOn ?? addDays(localDate(record.endedAt), 1)
  const count = reviewPlan?.count ?? DEFAULT_REVIEW_PLAN_COUNT
  const reviews = record.studied.length === 0 ? [] : reviewPlanDates(firstDueOn, count).map((dueOn, index) => makeReviewTask({
    lessonId: record.id,
    studentId: record.studentId,
    wordbookId: record.wordbookId,
    wordIds: record.studied,
    n: index + 1,
    slot: { dueOn, dueTime: index === 0 ? (reviewPlan?.dueTime ?? null) : null },
  }))
  return { ...data, progress: { ...data.progress, [key]: next }, history: [...data.history, record], reviews: [...data.reviews, ...reviews] }
}
