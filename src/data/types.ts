import type { Word } from '../lesson/types'

export type { Word }

export type Wordbook = {
  id: string
  name: string
  importedAt: number
  words: Word[]
}

export type Student = {
  id: string
  name: string
  note: string
  wordbookId: string | null
  createdAt: number
}

/** 看词选中文 / 看中文选词 */
export type ReviewMode = 'word-to-meaning' | 'meaning-to-word'

/**
 * 抗遗忘复习任务：老师在课程结束时（或之后）给一节课安排一次，复习这节课学过的全部词（安排时固定）。
 * 想复习几次、什么时候复习，都由老师决定；日期时间只是安排，随时可以提前或推后做。
 */
export type ReviewTask = {
  /** `${lessonId}:r${n}` */
  id: string
  lessonId: string
  studentId: string
  wordbookId: string
  /** 这节课安排的第几次，从 1 开始 */
  n: number
  /** 安排的日期（本地日期 YYYY-MM-DD） */
  dueOn: string
  /** 安排的时间 HH:MM，没选就是 null */
  dueTime: string | null
  wordIds: string[]
  /** 做完的时间，没做完是 null */
  doneAt: number | null
  mode: ReviewMode | null
  /** 复习里标「不会」的词 */
  forgot: string[]
}

/**
 * known：学前检测时学生会（不用学）
 * learned：这节课学过，学后检测掌握了
 * unmastered：学过，但学后检测没掌握，下节课学前检测排在最前
 * 没有记录 = 还没接触过
 */
export type WordStatus = 'known' | 'learned' | 'unmastered'

export type LessonRecord = {
  /** 就是课堂的 id，所以同一节课只会记一次 */
  id: string
  studentId: string
  wordbookId: string
  startedAt: number
  endedAt: number
  durationMinutes: number
  known: string[]
  studied: string[]
  mastered: string[]
  unmastered: string[]
}

export type ProgressMap = Record<string, WordStatus>

/** 单词笔记：键和进度一样是 `${studentId}:${wordbookId}`，里面是词条 id → 笔记。笔记跟着「学生 + 单词」走，不属于某一节课。 */
export type NotesMap = Record<string, Record<string, string>>

export const NOTE_MAX = 2000

export type AppData = {
  version: 1
  wordbooks: Wordbook[]
  students: Student[]
  /** 键是 `${studentId}:${wordbookId}`，同一个学生换词库再换回来，进度还在 */
  progress: Record<string, ProgressMap>
  notes: NotesMap
  history: LessonRecord[]
  reviews: ReviewTask[]
  prefs: { lastDuration: 30 | 60 }
}
