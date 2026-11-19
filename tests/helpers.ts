import {
  canNext,
  createLesson,
  currentGroup,
  lessonReducer,
  targetIndex,
  type LessonAction,
  type LessonState,
} from '../src/lesson/reducer'
import type { Word } from '../src/lesson/types'

export const makeWords = (n: number, prefix = 'w'): Word[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}|`,
    word: `${prefix}${i}`,
    phonetic: '',
    pos: '',
    meaning: `义${i}`,
    unit: String(Math.floor(i / 10) + 1),
  }))

export const run = (s: LessonState, ...actions: LessonAction[]) => actions.reduce((acc, a) => lessonReducer(acc, a, 1), s)

export function startLesson(input: { id?: string; studentId?: string; wordbookId?: string; words: Word[] }) {
  return createLesson({
    id: input.id ?? 'L1',
    studentId: input.studentId ?? 'S1',
    wordbookId: input.wordbookId ?? 'B1',
    pretestWords: input.words,
    durationMinutes: 60,
    now: 1000,
  })
}

/**
 * 模拟老师把一节课走完。
 * unknown：学前检测里标"不会"的词的下标；known：标"会"的下标；
 * masteredQueue：学后检测里掌握的词在学习队列里的下标，其余记为未掌握。
 */
export function finishLesson(
  lesson: LessonState,
  { unknown, known = [], masteredQueue = [] }: { unknown: number[]; known?: number[]; masteredQueue?: number[] },
): LessonState {
  let s = run(
    lesson,
    ...unknown.map((index) => ({ type: 'pretest-mark' as const, index, known: false })),
    ...known.map((index) => ({ type: 'pretest-mark' as const, index, known: true })),
  )
  for (let guard = 0; guard < 5000 && s.stage !== 'done'; guard++) {
    if (s.stage === 'pretest') s = run(s, { type: 'next' })
    else if (s.stage === 'training') {
      const t = targetIndex(s)
      s = t === null ? run(s, { type: 'next' }) : run(s, { type: 'click-card', id: currentGroup(s)[t]!.id })
    } else if (s.stage === 'posttest') {
      s = run(s, ...s.queue.map((_, index) => ({ type: 'posttest-mark' as const, index, mastered: masteredQueue.includes(index) })), { type: 'next' })
    } else if (s.eliminate && !canNext(s)) {
      const e = s.eliminate
      if (e.judgingId) s = run(s, { type: 'elim-judge', correct: true })
      else {
        const pool = e.order.find((id) => e.box[id] === 'pool')
        s = pool ? run(s, { type: 'elim-place', id: pool }) : run(s, { type: 'elim-retry' })
      }
    } else s = run(s, { type: 'next' })
  }
  if (s.stage !== 'done') throw new Error('课没走完')
  return s
}
