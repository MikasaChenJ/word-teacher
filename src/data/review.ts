// 抗遗忘：生成复习计划、调整安排、写入结果。纯函数。
import type { AppData, LessonRecord, ReviewDirectionResults, ReviewMode, ReviewTask } from './types'
import type { Word } from '../lesson/types'

export const REVIEW_MODES: readonly ReviewMode[] = ['word-to-meaning', 'meaning-to-word']

const pad = (n: number) => String(n).padStart(2, '0')

/** 本地日期 YYYY-MM-DD */
export function localDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return localDate(new Date(y!, m! - 1, d! + days).getTime())
}

/** 结课时可以选 1–10 次抗遗忘，默认 5 次。 */
export const MAX_REVIEW_PLAN_COUNT = 10
export const REVIEW_PLAN_COUNTS = Array.from({ length: MAX_REVIEW_PLAN_COUNT }, (_, i) => i + 1)
export type ReviewPlanCount = number
export const DEFAULT_REVIEW_PLAN_COUNT = 5

export const isValidReviewPlanCount = (count: unknown): count is ReviewPlanCount =>
  typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= MAX_REVIEW_PLAN_COUNT

export type ReviewPlan = { count: ReviewPlanCount; dueOn: string; dueTime: string }

const REVIEW_OFFSETS = [0, 1, 2, 4, 6, 9, 13, 20, 29, 44]

export function reviewPlanDates(firstDueOn: string, count: ReviewPlanCount): string[] {
  return REVIEW_OFFSETS.slice(0, count).map((offset) => addDays(firstDueOn, offset))
}

export function rebuiltReviewSlots(tasks: ReviewTask[], plan: ReviewPlan): (ReviewSlot & { n: number })[] {
  if (!isValidReviewPlan(plan)) return []
  const completed = new Set(tasks.filter((t) => t.doneAt !== null).map((t) => t.n))
  const first = REVIEW_OFFSETS.slice(0, plan.count).findIndex((_, i) => !completed.has(i + 1))
  if (first < 0) return []
  return REVIEW_OFFSETS.slice(0, plan.count).flatMap((offset, i) => completed.has(i + 1) ? [] : [{
    n: i + 1,
    dueOn: addDays(plan.dueOn, offset - REVIEW_OFFSETS[first]!),
    dueTime: i === first ? plan.dueTime : null,
  }])
}

export function rebuildReviewPlan(data: AppData, input: { studentId: string; lessonId: string; plan: ReviewPlan }): AppData {
  const lesson = data.history.find((r) => r.id === input.lessonId && r.studentId === input.studentId)
  if (!lesson?.studied.length) return data
  const match = (task: ReviewTask) => task.lessonId === lesson.id && task.studentId === lesson.studentId
  const tasks = data.reviews.filter(match)
  const slots = new Map(rebuiltReviewSlots(tasks, input.plan).map(({ n, ...slot }) => [n, slot]))
  let changed = false
  const reviews = data.reviews.map((task) => {
    const slot = match(task) && slots.get(task.n)
    if (!slot || task.doneAt !== null) return task
    slots.delete(task.n)
    if (task.dueOn === slot.dueOn && task.dueTime === slot.dueTime) return task
    changed = true
    return { ...task, ...slot }
  })
  for (const [n, slot] of slots) {
    reviews.push(makeReviewTask({ lessonId: lesson.id, studentId: lesson.studentId, wordbookId: lesson.wordbookId, wordIds: lesson.studied, n, slot }))
  }
  return changed || slots.size > 0 ? { ...data, reviews } : data
}

/** 「7月3日」 */
export function shortDate(date: string): string {
  const [, m, d] = date.split('-').map(Number)
  return `${m}月${d}日`
}

/** 老师安排的复习时间：日期必填，时间可以不选。 */
export type ReviewSlot = { dueOn: string; dueTime: string | null }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export const isValidSlot = (slot: ReviewSlot) => DATE_RE.test(slot.dueOn) && (slot.dueTime === null || TIME_RE.test(slot.dueTime))

export function isValidReviewPlan(value: unknown): value is ReviewPlan {
  if (!value || typeof value !== 'object') return false
  const { count, dueOn, dueTime } = value as Partial<ReviewPlan>
  return isValidReviewPlanCount(count) && typeof dueOn === 'string' && typeof dueTime === 'string' &&
    isValidSlot({ dueOn, dueTime }) && addDays(dueOn, 0) === dueOn
}

export function defaultSlot(lessonStartedAt: number, now = Date.now()) {
  const d = new Date(lessonStartedAt)
  return { dueOn: addDays(localDate(now), 1), dueTime: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

/** 「7月3日 16:00」 */
export function slotLabel(slot: ReviewSlot): string {
  return slot.dueTime ? `${shortDate(slot.dueOn)} ${slot.dueTime}` : shortDate(slot.dueOn)
}

/** 给一节课的词生成一个复习任务，n 是这节课的第几次。 */
export function makeReviewTask(input: { lessonId: string; studentId: string; wordbookId: string; wordIds: string[]; n: number; slot: ReviewSlot }): ReviewTask {
  return {
    id: `${input.lessonId}:r${input.n}`,
    lessonId: input.lessonId,
    studentId: input.studentId,
    wordbookId: input.wordbookId,
    n: input.n,
    dueOn: input.slot.dueOn,
    dueTime: input.slot.dueTime,
    wordIds: input.wordIds,
    doneAt: null,
    mode: null,
    forgot: [],
  }
}

export type ReviewState = 'done' | 'due' | 'overdue' | 'upcoming'

/**
 * 日期只是建议，随时都能开始复习。
 * done 做完了；due 建议今天做；overdue 已过建议日期；upcoming 还没到建议日期。
 */
export function reviewState(task: ReviewTask, today: string): ReviewState {
  if (task.doneAt !== null) return 'done'
  if (task.dueOn === today) return 'due'
  return task.dueOn > today ? 'upcoming' : 'overdue'
}

/** 到了或已过建议日期、还没做的任务（首页「待复习」用）。 */
export const dueReviews = (data: AppData, studentId: string | null, today: string) =>
  data.reviews.filter((t) => {
    if (studentId !== null && t.studentId !== studentId) return false
    const state = reviewState(t, today)
    return state === 'due' || state === 'overdue'
  })

/** 按安排的日期和时间排序（没选时间的排在当天最前）。 */
export const bySlot = (a: ReviewTask, b: ReviewTask) =>
  a.dueOn.localeCompare(b.dueOn) || (a.dueTime ?? '').localeCompare(b.dueTime ?? '') || a.n - b.n

/** 这节课一共安排了几次（按最大的序号算，删掉中间某次也不会让「第几次」和「共几次」对不上）。 */
export function lessonReviewTotal(reviews: ReviewTask[], task: Pick<ReviewTask, 'lessonId' | 'studentId' | 'n'>): number {
  return reviews.reduce((max, t) => (t.lessonId === task.lessonId && t.studentId === task.studentId ? Math.max(max, t.n) : max), task.n)
}

/** 「第 3 次（共 7 次）」 */
export const reviewOrdinalLabel = (n: number, total: number) => `第 ${n} 次（共 ${total} 次）`

/** 「11月20日学的课」；同一个学生同一天上了好几节课时带上上课时间：「11月20日 16:00 学的课」。 */
export function lessonOriginLabel(history: Pick<LessonRecord, 'id' | 'studentId' | 'startedAt'>[], lessonId: string): string {
  const origin = lessonOriginDate(history, lessonId)
  return origin === MISSING_LESSON ? origin : `${origin.includes(' ') ? `${origin} ` : origin}学的课`
}

const MISSING_LESSON = '原课记录缺失'

/** 日程卡片下方的原课日期：「11月20日」；同一个学生同一天上了好几节课时带上上课时间：「11月20日 16:00」。 */
export function lessonOriginDate(history: Pick<LessonRecord, 'id' | 'studentId' | 'startedAt'>[], lessonId: string): string {
  const lesson = history.find((r) => r.id === lessonId)
  if (!lesson) return MISSING_LESSON
  const date = localDate(lesson.startedAt)
  const sameDay = history.some((r) => r.id !== lesson.id && r.studentId === lesson.studentId && localDate(r.startedAt) === date)
  const d = new Date(lesson.startedAt)
  return `${shortDate(date)}${sameDay ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''}`
}

/** 所有没做的任务里安排得最早的一个（「下一次」）。 */
export function nextReview(tasks: ReviewTask[]): ReviewTask | undefined {
  return tasks.filter((t) => t.doneAt === null).sort(bySlot)[0]
}

/** 给已经记录的一节课补安排一次抗遗忘。 */
export function scheduleReviewFor(data: AppData, input: { lessonId: string; slot: ReviewSlot }): AppData {
  const record = data.history.find((r) => r.id === input.lessonId)
  if (!record || record.studied.length === 0 || !isValidSlot(input.slot)) return data
  const n = Math.max(0, ...data.reviews.filter((t) => t.lessonId === record.id).map((t) => t.n)) + 1
  const task = makeReviewTask({ lessonId: record.id, studentId: record.studentId, wordbookId: record.wordbookId, wordIds: record.studied, n, slot: input.slot })
  return { ...data, reviews: [...data.reviews, task] }
}

/** 改一次还没做的复习的日期时间。 */
export function rescheduleReview(data: AppData, input: { taskId: string; slot: ReviewSlot }): AppData {
  const task = data.reviews.find((t) => t.id === input.taskId)
  if (!task || task.doneAt !== null || !isValidSlot(input.slot)) return data
  return { ...data, reviews: data.reviews.map((t) => (t.id === task.id ? { ...t, ...input.slot } : t)) }
}

/** 取消一次还没做的复习。做完的记录不能删。 */
export function deleteReview(data: AppData, taskId: string): AppData {
  const task = data.reviews.find((t) => t.id === taskId)
  if (!task || task.doneAt !== null) return data
  return { ...data, reviews: data.reviews.filter((t) => t.id !== taskId) }
}

/** 任务里的词，按固定的顺序从词库里取；词库里已经没有的词跳过。 */
export function reviewWords(task: Pick<ReviewTask, 'wordIds'>, words: Word[]): Word[] {
  const byId = new Map(words.map((w) => [w.id, w]))
  return task.wordIds.flatMap((id) => {
    const w = byId.get(id)
    return w ? [w] : []
  })
}

export type FinishReview = {
  taskId: string
  mode: ReviewTask['mode']
  forgotIds: string[]
  results?: ReviewDirectionResults
  testedIds?: string[]
  pronunciationIds?: string[]
  now: number
}

/** 读取一次复习任务的分方向结果；兼容旧数据（无 results 时按 mode + forgot 回退）。 */
export function reviewResultsOf(task: Pick<ReviewTask, 'mode' | 'forgot' | 'results'>): ReviewDirectionResults {
  const out: ReviewDirectionResults = {}
  if (task.results) {
    for (const mode of REVIEW_MODES) {
      if (task.results[mode]) out[mode] = { forgot: task.results[mode]!.forgot }
    }
    if (Object.keys(out).length > 0) return out
  }
  if (task.mode) out[task.mode] = { forgot: task.forgot }
  return out
}

/** 做完一次复习：记结果；标「不会」的词改回「未掌握」，下节课学前检测排在最前。 */
export function applyReviewResult(data: AppData, input: FinishReview): AppData {
  const task = data.reviews.find((t) => t.id === input.taskId)
  if (!task || task.doneAt !== null) return data
  const inTask = new Set(task.wordIds)
  const book = data.wordbooks.find((item) => item.id === task.wordbookId)
  const requested = new Set((input.testedIds ?? task.wordIds).filter((id) => inTask.has(id)))
  const testedWords = input.testedIds && book ? reviewWords({ wordIds: [...requested] }, book.words)
    .map(({ id, word, meaning }) => ({ id, word, meaning })) : undefined
  const tested = testedWords ? new Set(testedWords.map(({ id }) => id)) : requested

  let results: ReviewDirectionResults | undefined
  if (input.results) {
    const cleaned: ReviewDirectionResults = {}
    for (const mode of REVIEW_MODES) {
      const entry = input.results[mode]
      if (entry) cleaned[mode] = { forgot: [...new Set(entry.forgot)].filter((id) => tested.has(id)) }
    }
    if (Object.keys(cleaned).length > 0) results = cleaned
  }

  const forgot = results
    ? [...new Set(REVIEW_MODES.flatMap((mode) => results![mode]?.forgot ?? []))]
    : [...new Set(input.forgotIds)].filter((id) => tested.has(id))
  const completedModes = results ? REVIEW_MODES.filter((mode) => Boolean(results![mode])) : []
  const mode: ReviewTask['mode'] = completedModes.length === 1 ? completedModes[0]! : (input.mode ?? completedModes[0] ?? null)

  const pronunciationIds = [...new Set(input.pronunciationIds ?? [])].filter((id) => tested.has(id))
  const key = `${task.studentId}:${task.wordbookId}`
  const progress = { ...(data.progress[key] ?? {}) }
  for (const id of forgot) progress[id] = 'unmastered'
  return {
    ...data,
    progress: forgot.length > 0 ? { ...data.progress, [key]: progress } : data.progress,
    reviews: data.reviews.map((t) => (t.id === task.id ? {
      ...t,
      doneAt: input.now,
      mode,
      forgot,
      ...(results ? { results } : {}),
      ...(input.testedIds ? { testedCount: tested.size } : {}),
      ...(testedWords ? { testedWords } : {}),
      ...(pronunciationIds.length ? { pronunciationIds } : {}),
    } : t)),
  }
}

