// 抗遗忘：老师安排复习、结果写入。纯函数。
import type { AppData, ReviewTask } from './types'
import type { Word } from '../lesson/types'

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

/** 所有没做的任务里安排得最早的一个（「下一次」）。 */
export function nextReview(tasks: ReviewTask[]): ReviewTask | undefined {
  return tasks.filter((t) => t.doneAt === null).sort(bySlot)[0]
}

/** 给已经记录的一节课再安排一次抗遗忘（课程结束时选了不安排，或者做完一次想再安排一次）。 */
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
export function reviewWords(task: ReviewTask, words: Word[]): Word[] {
  const byId = new Map(words.map((w) => [w.id, w]))
  return task.wordIds.flatMap((id) => {
    const w = byId.get(id)
    return w ? [w] : []
  })
}

export type FinishReview = { taskId: string; mode: ReviewTask['mode']; forgotIds: string[]; now: number }

/** 做完一次复习：记结果；标「不会」的词改回「未掌握」，下节课学前检测排在最前。 */
export function applyReviewResult(data: AppData, input: FinishReview): AppData {
  const task = data.reviews.find((t) => t.id === input.taskId)
  if (!task || task.doneAt !== null) return data
  const inTask = new Set(task.wordIds)
  const forgot = [...new Set(input.forgotIds)].filter((id) => inTask.has(id))
  const key = `${task.studentId}:${task.wordbookId}`
  const progress = { ...(data.progress[key] ?? {}) }
  for (const id of forgot) progress[id] = 'unmastered'
  return {
    ...data,
    progress: forgot.length > 0 ? { ...data.progress, [key]: progress } : data.progress,
    reviews: data.reviews.map((t) => (t.id === task.id ? { ...t, doneAt: input.now, mode: input.mode, forgot } : t)),
  }
}

