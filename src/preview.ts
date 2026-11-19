// 开发预览：?preview=<阶段> 直接显示某个阶段，不用走完整节课。只在 dev 下启用。
import demo from './demo/wordbook.json'
import type { Stage, Word } from './lesson/types'
import {
  canNext,
  createLesson,
  currentGroup,
  lessonReducer,
  targetIndex,
  type LessonAction,
  type LessonState,
} from './lesson/reducer'

const words = demo.words as Word[]

const run = (s: LessonState, ...actions: LessonAction[]) => actions.reduce((acc, a) => lessonReducer(acc, a), s)

function fresh(): LessonState {
  return createLesson({ id: 'preview', studentId: 'preview', wordbookId: demo.id, pretestWords: words, durationMinutes: 60, now: Date.now() })
}

/** 模拟老师的正常操作，一路推进到目标阶段 / 组。 */
function autopilot(start: LessonState, stage: Stage, groupIndex = 0, unknownCount = 10): LessonState {
  let s = start
  if (s.stage === 'pretest') {
    s = run(s, ...Array.from({ length: unknownCount }, (_, index) => ({ type: 'pretest-mark' as const, index, known: false })))
  }
  for (let guard = 0; guard < 3000; guard++) {
    if (s.stage === stage && s.groupIndex === groupIndex) return s
    s = autopilotStep(s)
  }
  throw new Error(`preview: 走不到 ${stage}#${groupIndex}`)
}

function autopilotStep(s: LessonState): LessonState {
  switch (s.stage) {
    case 'training': {
      const t = targetIndex(s)
      return t === null ? run(s, { type: 'next' }) : run(s, { type: 'click-card', id: currentGroup(s)[t]!.id })
    }
    case 'eliminate':
    case 'segment-mix':
    case 'all-mix': {
      if (canNext(s)) return run(s, { type: 'next' })
      const e = s.eliminate!
      if (e.judgingId) return run(s, { type: 'elim-judge', correct: true })
      const pool = e.order.find((id) => e.box[id] === 'pool')
      return pool ? run(s, { type: 'elim-place', id: pool }) : run(s, { type: 'elim-retry' })
    }
    case 'posttest':
      return run(s, { type: 'posttest-auto' }, { type: 'next' })
    default:
      return run(s, { type: 'next' })
  }
}

export const PREVIEWS: Record<string, () => LessonState> = {
  pretest: () => {
    const s = fresh()
    const w = s.pretestWords
    return run(
      s,
      { type: 'pretest-mark', index: 0, known: true },
      { type: 'pretest-mark', index: 1, known: false },
      { type: 'pretest-mark', index: 2, known: false },
      { type: 'click-card', id: w[1]!.id },
      { type: 'click-card', id: w[1]!.id },
    )
  },
  training: () => {
    let s = autopilot(fresh(), 'training')
    for (let i = 0; i < 6; i++) s = autopilotStep(s)
    return s
  },
  review: () => autopilot(fresh(), 'group-review'),
  listening: () => {
    const s = autopilot(fresh(), 'listening')
    return run(s, { type: 'click-card', id: currentGroup(s)[1]!.id })
  },
  eliminate: () => {
    const s = autopilot(fresh(), 'eliminate')
    const ids = s.eliminate!.order
    return run(s, { type: 'elim-place', id: ids[0]! }, { type: 'elim-judge', correct: true }, { type: 'elim-place', id: ids[1]! })
  },
  'segment-mix': () => {
    const s = autopilot(fresh(), 'segment-mix', 1)
    return run(s, { type: 'click-card', id: s.eliminate!.order[0]! })
  },
  'all-mix': () => autopilot(fresh(), 'all-mix', 7, 40),
  posttest: () => {
    const s = autopilot(fresh(), 'posttest', 1)
    return run(
      s,
      { type: 'posttest-mark', index: 0, mastered: true },
      { type: 'posttest-mark', index: 1, mastered: false },
      { type: 'click-card', id: s.queue[1]!.id },
    )
  },
  done: () => autopilot(fresh(), 'done', 1),
}

export function previewName(): string | null {
  if (!import.meta.env.DEV) return null
  const name = new URLSearchParams(window.location.search).get('preview')
  return name && name in PREVIEWS ? name : null
}
