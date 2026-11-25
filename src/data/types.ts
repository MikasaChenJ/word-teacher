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
  /** 年级，比如「高二」；旧数据没有 */
  grade?: string
  /** 代课老师，导出课程评价和复习反馈时用；旧数据没有 */
  teacher?: string
}

export const PROFILE_MAX = 40

/** 看词选中文 / 看中文选词 */
export type ReviewMode = 'word-to-meaning' | 'meaning-to-word'

/** 单个复习方向（英转中或中转英）的作答结果 */
export type ReviewDirectionResult = {
  forgot: string[]
}

export type ReviewDirectionResults = Partial<Record<ReviewMode, ReviewDirectionResult>>

/**
 * 一节课的一次抗遗忘复习，词条在安排时固定为本节课学过的全部词。
 * 结课时按计划批量生成，老师也可以补排或调整；复习可以提前或推后做。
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
  /** 复习里标「不会」的词（双方向都测时为两个方向遗忘词的并集） */
  forgot: string[]
  /** 按方向分别记录的复习结果；旧数据没有 */
  results?: ReviewDirectionResults
  testedCount?: number
  testedWords?: Pick<Word, 'id' | 'word' | 'meaning'>[]
  pronunciationIds?: string[]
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
  /** 课程评价里的老师点评；旧数据没有 */
  comment?: string
}

/** 一次复习反馈：覆盖 from–to（含两端，本地日期）这段时间里做完的抗遗忘。 */
export type ReviewFeedback = {
  id: string
  studentId: string
  from: string
  to: string
  comment: string
  createdAt: number
}

export const COMMENT_MAX = 500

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
  /** 旧数据没有，读进来当作空的 */
  feedbacks: ReviewFeedback[]
  prefs: { lastDuration: 30 | 60 }
}
