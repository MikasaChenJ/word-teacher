import type { LessonState } from '../lesson/reducer'
import type { Word } from '../lesson/types'
import { applyLessonResult } from './progress'
import { addDays, applyReviewResult, deleteReview, rebuildReviewPlan, rescheduleReview, scheduleReviewFor, type FinishReview, type ReviewPlan, type ReviewSlot } from './review'
import { COMMENT_MAX, NOTE_MAX, PROFILE_MAX, type AppData, type ReviewFeedback, type Student, type Wordbook } from './types'

export const isLocalDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s

type Profile = Partial<Pick<Student, 'grade' | 'teacher'>>

/** 年级、老师：去掉首尾空格；空的删掉；超长的不改（保留原值）。 */
function withProfile<T extends Profile>(target: T, patch: Profile): T {
  const next = { ...target }
  for (const key of ['grade', 'teacher'] as const) {
    const raw = patch[key]
    if (raw === undefined) continue
    const value = raw.trim()
    if (value.length > PROFILE_MAX) continue
    if (value) next[key] = value
    else delete next[key]
  }
  return next
}

export type DataAction =
  | ({ type: 'add-student'; id: string; name: string; note: string; wordbookId: string | null; now: number } & Profile)
  | { type: 'update-student'; id: string; patch: Partial<Pick<Student, 'name' | 'note' | 'wordbookId' | 'grade' | 'teacher'>> }
  | { type: 'delete-student'; id: string }
  /** mode=new 新建词库；mode=update 用新词表替换 targetId 那本（词条 id 不变的词，学生进度保留） */
  | { type: 'import-wordbook'; mode: 'new'; id: string; name: string; words: Word[]; now: number }
  | { type: 'import-wordbook'; mode: 'update'; targetId: string; words: Word[]; now: number }
  | { type: 'rename-wordbook'; id: string; name: string }
  | { type: 'update-word'; wordbookId: string; wordId: string; patch: { meaning?: string; phonetic?: string; pos?: string } }
  | { type: 'delete-wordbook'; id: string }
  | { type: 'finish-lesson'; lesson: LessonState; reviewPlan?: ReviewPlan }
  | { type: 'rebuild-review-plan'; studentId: string; lessonId: string; plan: ReviewPlan }
  | ({ type: 'schedule-review'; lessonId: string } & ReviewSlot)
  | ({ type: 'reschedule-review'; taskId: string } & ReviewSlot)
  | { type: 'postpone-overdue-reviews'; studentId: string; today: string; targetDate: string }
  | { type: 'delete-review'; taskId: string }
  | ({ type: 'finish-review' } & FinishReview)
  /** 给一个单词写笔记；内容为空就是删掉笔记 */
  | { type: 'set-note'; studentId: string; wordbookId: string; wordId: string; text: string }
  | { type: 'set-duration'; minutes: 30 | 60 }
  /** 课程评价里的老师点评；内容为空就是删掉 */
  | { type: 'set-lesson-comment'; lessonId: string; text: string }
  /** 保存一次复习反馈，同 id 覆盖 */
  | ({ type: 'save-feedback'; now: number } & Omit<ReviewFeedback, 'createdAt'>)

export function emptyData(): AppData {
  return { version: 1, wordbooks: [], students: [], progress: {}, notes: {}, history: [], reviews: [], feedbacks: [], prefs: { lastDuration: 60 } }
}

export function dataReducer(data: AppData, action: DataAction): AppData {
  switch (action.type) {
    case 'add-student': {
      const student = withProfile<Student>({
        id: action.id,
        name: action.name.trim(),
        note: action.note.trim(),
        wordbookId: action.wordbookId,
        createdAt: action.now,
      }, { grade: action.grade, teacher: action.teacher })
      if (!student.name) return data
      return { ...data, students: [...data.students, student] }
    }

    case 'update-student': {
      const { grade, teacher, ...patch } = action.patch
      if (patch.name !== undefined) {
        patch.name = patch.name.trim()
        if (!patch.name) delete patch.name
      }
      if (patch.note !== undefined) patch.note = patch.note.trim()
      return { ...data, students: data.students.map((s) => (s.id === action.id ? withProfile({ ...s, ...patch }, { grade, teacher }) : s)) }
    }

    case 'delete-student': {
      const prefix = `${action.id}:`
      return {
        ...data,
        students: data.students.filter((s) => s.id !== action.id),
        progress: Object.fromEntries(Object.entries(data.progress).filter(([key]) => !key.startsWith(prefix))),
        notes: Object.fromEntries(Object.entries(data.notes).filter(([key]) => !key.startsWith(prefix))),
        history: data.history.filter((r) => r.studentId !== action.id),
        reviews: data.reviews.filter((t) => t.studentId !== action.id),
        feedbacks: data.feedbacks.filter((f) => f.studentId !== action.id),
      }
    }

    case 'import-wordbook': {
      if (action.mode === 'new') {
        const book: Wordbook = { id: action.id, name: action.name.trim(), importedAt: action.now, words: action.words }
        return { ...data, wordbooks: [...data.wordbooks, book] }
      }
      return {
        ...data,
        wordbooks: data.wordbooks.map((b) => (b.id === action.targetId ? { ...b, importedAt: action.now, words: action.words } : b)),
      }
    }

    case 'rename-wordbook': {
      const name = action.name.trim()
      if (!name) return data
      return { ...data, wordbooks: data.wordbooks.map((b) => (b.id === action.id ? { ...b, name } : b)) }
    }

    case 'update-word': {
      const book = data.wordbooks.find((b) => b.id === action.wordbookId)
      if (!book) return data
      let changed = false
      const words = book.words.map((w) => {
        if (w.id !== action.wordId) return w
        const meaning = action.patch.meaning !== undefined ? action.patch.meaning.trim() : w.meaning
        const phonetic = action.patch.phonetic !== undefined ? action.patch.phonetic.trim() : w.phonetic
        const pos = action.patch.pos !== undefined ? action.patch.pos.trim() : w.pos
        if (!meaning || (meaning === w.meaning && phonetic === w.phonetic && pos === w.pos)) return w
        changed = true
        return { ...w, meaning, phonetic, pos }
      })
      if (!changed) return data
      return { ...data, wordbooks: data.wordbooks.map((b) => (b.id === book.id ? { ...b, words } : b)) }
    }

    case 'delete-wordbook':
      // 学生的进度和历史记录保留：以后用同样的词条 id 重新导入，进度还能接上
      return {
        ...data,
        wordbooks: data.wordbooks.filter((b) => b.id !== action.id),
        students: data.students.map((s) => (s.wordbookId === action.id ? { ...s, wordbookId: null } : s)),
      }

    case 'finish-lesson':
      return applyLessonResult(data, action.lesson, action.reviewPlan)

    case 'rebuild-review-plan':
      return rebuildReviewPlan(data, action)

    case 'schedule-review':
      return scheduleReviewFor(data, { lessonId: action.lessonId, slot: { dueOn: action.dueOn, dueTime: action.dueTime } })

    case 'reschedule-review':
      return rescheduleReview(data, { taskId: action.taskId, slot: { dueOn: action.dueOn, dueTime: action.dueTime } })

    case 'postpone-overdue-reviews': {
      if (!isLocalDate(action.today) || !isLocalDate(action.targetDate) || action.targetDate < action.today) return data
      let changed = false
      const reviews = data.reviews.map((t) => {
        if (t.studentId !== action.studentId || t.doneAt !== null || t.dueOn >= action.today) return t
        changed = true
        return { ...t, dueOn: action.targetDate }
      })
      return changed ? { ...data, reviews } : data
    }

    case 'delete-review':
      return deleteReview(data, action.taskId)

    case 'finish-review':
      return applyReviewResult(data, action)

    case 'set-note': {
      if (!data.students.some((s) => s.id === action.studentId)) return data
      const key = `${action.studentId}:${action.wordbookId}`
      const text = action.text.replace(/\s+$/, '')
      if (text.length > NOTE_MAX) return data
      const current = data.notes[key] ?? {}
      if ((current[action.wordId] ?? '') === text) return data
      const next = { ...current }
      if (text === '') delete next[action.wordId]
      else next[action.wordId] = text
      const notes = { ...data.notes }
      if (Object.keys(next).length === 0) delete notes[key]
      else notes[key] = next
      return { ...data, notes }
    }

    case 'set-duration':
      return data.prefs.lastDuration === action.minutes ? data : { ...data, prefs: { ...data.prefs, lastDuration: action.minutes } }

    case 'set-lesson-comment': {
      const text = action.text.trim()
      const record = data.history.find((r) => r.id === action.lessonId)
      if (!record || text.length > COMMENT_MAX || (record.comment ?? '') === text) return data
      return {
        ...data,
        history: data.history.map((r) => {
          if (r.id !== action.lessonId) return r
          const { comment: _old, ...rest } = r
          return text ? { ...rest, comment: text } : rest
        }),
      }
    }

    case 'save-feedback': {
      const comment = action.comment.trim()
      if (!data.students.some((s) => s.id === action.studentId)) return data
      if (!isLocalDate(action.from) || !isLocalDate(action.to) || action.from > action.to || comment.length > COMMENT_MAX) return data
      const entry: ReviewFeedback = { id: action.id, studentId: action.studentId, from: action.from, to: action.to, comment, createdAt: action.now }
      const exists = data.feedbacks.some((f) => f.id === entry.id)
      return { ...data, feedbacks: exists ? data.feedbacks.map((f) => (f.id === entry.id ? entry : f)) : [...data.feedbacks, entry] }
    }
  }
}
