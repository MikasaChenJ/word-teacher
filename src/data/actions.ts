import type { LessonState } from '../lesson/reducer'
import type { Word } from '../lesson/types'
import { applyLessonResult } from './progress'
import { applyReviewResult, deleteReview, rebuildReviewPlan, rescheduleReview, scheduleReviewFor, type FinishReview, type ReviewPlan, type ReviewSlot } from './review'
import { NOTE_MAX, type AppData, type Student, type Wordbook } from './types'

export type DataAction =
  | { type: 'add-student'; id: string; name: string; note: string; wordbookId: string | null; now: number }
  | { type: 'update-student'; id: string; patch: Partial<Pick<Student, 'name' | 'note' | 'wordbookId'>> }
  | { type: 'delete-student'; id: string }
  /** mode=new 新建词库；mode=update 用新词表替换 targetId 那本（词条 id 不变的词，学生进度保留） */
  | { type: 'import-wordbook'; mode: 'new'; id: string; name: string; words: Word[]; now: number }
  | { type: 'import-wordbook'; mode: 'update'; targetId: string; words: Word[]; now: number }
  | { type: 'rename-wordbook'; id: string; name: string }
  | { type: 'delete-wordbook'; id: string }
  | { type: 'finish-lesson'; lesson: LessonState; reviewPlan?: ReviewPlan }
  | { type: 'rebuild-review-plan'; studentId: string; lessonId: string; plan: ReviewPlan }
  | ({ type: 'schedule-review'; lessonId: string } & ReviewSlot)
  | ({ type: 'reschedule-review'; taskId: string } & ReviewSlot)
  | { type: 'delete-review'; taskId: string }
  | ({ type: 'finish-review' } & FinishReview)
  /** 给一个单词写笔记；内容为空就是删掉笔记 */
  | { type: 'set-note'; studentId: string; wordbookId: string; wordId: string; text: string }
  | { type: 'set-duration'; minutes: 30 | 60 }

export function emptyData(): AppData {
  return { version: 1, wordbooks: [], students: [], progress: {}, notes: {}, history: [], reviews: [], prefs: { lastDuration: 60 } }
}

export function dataReducer(data: AppData, action: DataAction): AppData {
  switch (action.type) {
    case 'add-student': {
      const student: Student = {
        id: action.id,
        name: action.name.trim(),
        note: action.note.trim(),
        wordbookId: action.wordbookId,
        createdAt: action.now,
      }
      if (!student.name) return data
      return { ...data, students: [...data.students, student] }
    }

    case 'update-student': {
      const patch = { ...action.patch }
      if (patch.name !== undefined) {
        patch.name = patch.name.trim()
        if (!patch.name) delete patch.name
      }
      if (patch.note !== undefined) patch.note = patch.note.trim()
      return { ...data, students: data.students.map((s) => (s.id === action.id ? { ...s, ...patch } : s)) }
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
  }
}
