import { describe, expect, it } from 'vitest'
import {
  canNext,
  createLesson,
  currentGroup,
  eliminateWords,
  lessonReducer,
  lessonTotals,
  nextLabel,
  targetIndex,
  type LessonAction,
  remainingMinutes,
  type LessonState,
} from '../src/lesson/reducer'
import { buildTrainingSequence } from '../src/lesson/sequence'
import { getCardVisibility } from '../src/lesson/visibility'
import { segmentSlice } from '../src/lesson/flow'
import type { Word } from '../src/lesson/types'

const words = (n: number): Word[] =>
  Array.from({ length: n }, (_, i) => ({ id: `w${i}`, word: `word${i}`, phonetic: '', pos: '', meaning: `义${i}`, unit: '1' }))

const start = (n: number) => createLesson({ id: 'L', studentId: 'S', wordbookId: 'B', pretestWords: words(n), durationMinutes: 60, now: 0 })

const run = (s: LessonState, ...actions: LessonAction[]) => actions.reduce((acc, a) => lessonReducer(acc, a, 1), s)

function markAllUnknown(s: LessonState) {
  return run(s, ...s.pretestWords.map((_, index) => ({ type: 'pretest-mark' as const, index, known: false })))
}

function finishTraining(s: LessonState) {
  let cur = s
  for (let t = targetIndex(cur); t !== null; t = targetIndex(cur)) {
    cur = run(cur, { type: 'click-card', id: currentGroup(cur)[t]!.id })
  }
  return cur
}

function clearEliminate(s: LessonState) {
  let cur = s
  for (const id of cur.eliminate!.order) cur = run(cur, { type: 'elim-place', id }, { type: 'elim-judge', correct: true })
  return cur
}

/** 按老师的正常操作把整节课走完，记录经过的阶段。 */
function walk(n: number) {
  let s = run(markAllUnknown(start(n)), { type: 'next' })
  const path: string[] = []
  while (s.stage !== 'done') {
    path.push(s.stage === 'training' ? `training#${s.groupIndex + 1}` : s.stage)
    if (s.stage === 'training') s = finishTraining(s)
    if (['eliminate', 'segment-mix', 'all-mix'].includes(s.stage)) s = clearEliminate(s)
    if (s.stage === 'posttest') s = run(s, { type: 'posttest-auto' })
    expect(canNext(s)).toBe(true)
    s = run(s, { type: 'next' })
  }
  return { path, s }
}

const G = (i: number) => [`training#${i}`, 'group-review', 'listening', 'eliminate']

describe('五词 24 步', () => {
  it('5 个词正好 24 步，每步都在范围内', () => {
    for (let n = 1; n <= 5; n++) {
      const seq = buildTrainingSequence(n)
      expect(seq.every((x) => x >= 1 && x <= n)).toBe(true)
    }
    expect(buildTrainingSequence(5)).toHaveLength(24)
    expect(buildTrainingSequence(1)).toEqual([1])
  })
})

describe('阶段跳转', () => {
  it('1 组：不混组，直接学后检测', () => {
    expect(walk(3).path).toEqual([...G(1), 'posttest'])
  })
  it('2 组：第 2 组后混组，再全部混组', () => {
    expect(walk(10).path).toEqual([...G(1), ...G(2), 'segment-mix', 'all-mix', 'posttest'])
  })
  it('4 组：第 4 组另起一段，不混组', () => {
    expect(walk(17).path).toEqual([
      ...G(1), ...G(2), 'segment-mix', ...G(3), 'segment-mix', ...G(4), 'all-mix', 'posttest',
    ])
  })
  it('1 到 75 个词都能走完，结束时每个词都有学后结果', () => {
    for (let n = 1; n <= 75; n++) {
      const { s } = walk(n)
      expect(s.posttestMarks).toHaveLength(n)
      expect(s.finishedAt).toBe(1)
    }
  })
  it('混组词按段累积', () => {
    const q = words(25)
    expect(segmentSlice(q, 1)).toHaveLength(10)
    expect(segmentSlice(q, 2)).toHaveLength(15)
    expect(segmentSlice(q, 4).map((w) => w.id)).toEqual(q.slice(15, 25).map((w) => w.id))
  })
  it('只有标「不会」的词进入学习，顺序不变', () => {
    let s = start(6)
    s = run(s, { type: 'pretest-mark', index: 1, known: false }, { type: 'pretest-mark', index: 4, known: false }, { type: 'pretest-mark', index: 2, known: true })
    s = run(s, { type: 'next' })
    expect(s.queue.map((w) => w.id)).toEqual(['w1', 'w4'])
  })
  it('没有不会的词不能开始识记', () => {
    const s = run(start(5), { type: 'next' })
    expect(s.stage).toBe('pretest')
    expect(nextLabel(s)).toBe('开始识记')
  })
})

describe('单词识记', () => {
  it('误点只发音和显隐，不推进', () => {
    let s = run(markAllUnknown(start(5)), { type: 'next' })
    expect(targetIndex(s)).toBe(0)
    s = run(s, { type: 'click-card', id: 'w3' })
    expect(s.step).toBe(0)
    expect(s.card).toEqual({ activeCardId: 'w3', clickCount: 1 })
    s = run(s, { type: 'click-card', id: 'w0' })
    expect(s.step).toBe(1)
  })
  it('走完 24 步前不能进入本组复习', () => {
    const s = run(markAllUnknown(start(5)), { type: 'next' }, { type: 'next' })
    expect(s.stage).toBe('training')
  })
  it('第二组重新生成序列，从第 1 步开始', () => {
    let s = run(markAllUnknown(start(8)), { type: 'next' })
    s = finishTraining(s)
    s = clearEliminate(run(s, { type: 'next' }, { type: 'next' }, { type: 'next' }))
    s = run(s, { type: 'next' })
    expect(s.stage).toBe('training')
    expect(s.groupIndex).toBe(1)
    expect(s.step).toBe(0)
    expect(currentGroup(s).map((w) => w.id)).toEqual(['w5', 'w6', 'w7'])
  })
})

describe('点击显隐', () => {
  it('英文 → 英文+中文 → 隐藏 → 英文，循环', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(getCardVisibility)).toEqual([
      'english', 'english-meaning', 'hidden', 'english', 'english-meaning', 'hidden', 'english',
    ])
  })
  it('换一张卡从第 1 次重新算', () => {
    let s = run(markAllUnknown(start(5)), { type: 'next' })
    s = run(s, { type: 'click-card', id: 'w2' }, { type: 'click-card', id: 'w2' }, { type: 'click-card', id: 'w4' })
    expect(s.card).toEqual({ activeCardId: 'w4', clickCount: 1 })
  })
})

describe('快乐消词', () => {
  const toEliminate = () => {
    const s = finishTraining(run(markAllUnknown(start(3)), { type: 'next' }))
    return run(s, { type: 'next' }, { type: 'next' }, { type: 'next' })
  }
  it('一次只能待判一个，全部判对才能继续', () => {
    let s = toEliminate()
    expect(s.stage).toBe('eliminate')
    s = run(s, { type: 'elim-place', id: 'w0' }, { type: 'elim-place', id: 'w1' })
    expect(s.eliminate!.judgingId).toBe('w0')
    expect(s.eliminate!.box.w1).toBe('pool')
    s = run(s, { type: 'elim-judge', correct: false })
    s = run(s, { type: 'elim-place', id: 'w1' }, { type: 'elim-judge', correct: true }, { type: 'elim-place', id: 'w2' }, { type: 'elim-judge', correct: true })
    expect(canNext(s)).toBe(false)
    s = run(s, { type: 'elim-retry' })
    expect(s.eliminate!.box.w0).toBe('pool')
    s = run(s, { type: 'elim-place', id: 'w0' }, { type: 'elim-judge', correct: true })
    expect(canNext(s)).toBe(true)
  })
  it('重新检查把所有词放回待选', () => {
    let s = clearEliminate(toEliminate())
    s = run(s, { type: 'elim-recheck' })
    expect(Object.values(s.eliminate!.box).every((b) => b === 'pool')).toBe(true)
  })
  it('混组使用整段的词', () => {
    const { s } = (() => {
      let cur = run(markAllUnknown(start(10)), { type: 'next' })
      for (let g = 0; g < 2; g++) {
        cur = clearEliminate(run(finishTraining(cur), { type: 'next' }, { type: 'next' }, { type: 'next' }))
        cur = run(cur, { type: 'next' })
      }
      return { s: cur }
    })()
    expect(s.stage).toBe('segment-mix')
    expect(eliminateWords(s)).toHaveLength(10)
    expect([...s.eliminate!.order].sort()).toEqual(words(10).map((w) => w.id).sort())
  })
})

describe('学前 / 学后', () => {
  it('自动选择作用于全部待检词，保留前 5 个不会并按顺序补满 5 个', () => {
    let s = start(40)
    s = run(s, { type: 'pretest-mark', index: 0, known: true }, { type: 'pretest-mark', index: 35, known: false }, { type: 'pretest-auto' })
    expect(s.pretestMarks.slice(0, 6)).toEqual([true, false, false, false, false, null])
    expect(s.pretestMarks[35]).toBe(false)
    expect(s.pretestMarks.filter((m) => m === false)).toHaveLength(5)
  })
  it('学后检测全部标完才能提交', () => {
    const { s } = walk(3)
    expect(s.stage).toBe('done')
    let p = run(markAllUnknown(start(3)), { type: 'next' })
    p = clearEliminate(run(finishTraining(p), { type: 'next' }, { type: 'next' }, { type: 'next' }))
    p = run(p, { type: 'next' }, { type: 'posttest-mark', index: 0, mastered: true })
    expect(p.stage).toBe('posttest')
    expect(canNext(p)).toBe(false)
  })
})

describe('撤销与恢复', () => {
  it('撤销标记和阶段切换', () => {
    let s = run(start(3), { type: 'pretest-mark', index: 0, known: false })
    s = run(s, { type: 'next' })
    expect(s.stage).toBe('training')
    s = run(s, { type: 'undo' })
    expect(s.stage).toBe('pretest')
    s = run(s, { type: 'undo' })
    expect(s.pretestMarks[0]).toBeNull()
    expect(run(s, { type: 'undo' })).toBe(s)
  })
  it('撤销识记中点对的一步', () => {
    let s = run(markAllUnknown(start(5)), { type: 'next' }, { type: 'click-card', id: 'w0' })
    expect(s.step).toBe(1)
    s = run(s, { type: 'undo' })
    expect(s.step).toBe(0)
  })
  it('状态可以 JSON 往返，恢复后继续上课', () => {
    let s = run(markAllUnknown(start(12)), { type: 'next' }, { type: 'click-card', id: 'w0' })
    const restored = JSON.parse(JSON.stringify(s)) as LessonState
    expect(restored).toEqual(s)
    s = finishTraining(restored)
    expect(s.stage).toBe('training')
    expect(targetIndex(s)).toBeNull()
  })
})

describe('课程时间', () => {
  it('只计算剩余分钟，超时为负数，不影响流程', () => {
    const s = createLesson({ id: 'L', studentId: 'S', wordbookId: 'B', pretestWords: words(3), durationMinutes: 30, now: 0 })
    expect(remainingMinutes(s, 0)).toBe(30)
    expect(remainingMinutes(s, 29 * 60000 + 59000)).toBe(1)
    expect(remainingMinutes(s, 32 * 60000)).toBe(-2)
  })
})

describe('学后检测默认不显示中文', () => {
  const toPosttest = () => {
    let s = run(markAllUnknown(start(3)), { type: 'next' })
    s = clearEliminate(run(finishTraining(s), { type: 'next' }, { type: 'next' }, { type: 'next' }))
    return run(s, { type: 'next' })
  }
  it('进入学后检测时没有展开任何一行', () => {
    const s = toPosttest()
    expect(s.stage).toBe('posttest')
    expect(s.openId).toBeNull()
  })
  it('点一行展开，再点收起，同时只展开一行，且展开不进撤销栈', () => {
    let s = toPosttest()
    const undoDepth = s.past.length
    s = run(s, { type: 'click-card', id: 'w0' })
    expect(s.openId).toBe('w0')
    s = run(s, { type: 'click-card', id: 'w1' })
    expect(s.openId).toBe('w1')
    s = run(s, { type: 'click-card', id: 'w1' })
    expect(s.openId).toBeNull()
    expect(s.past.length).toBe(undoDepth)
  })
  it('标记后展开状态保持不变，不影响提交条件', () => {
    let s = toPosttest()
    s = run(s, { type: 'click-card', id: 'w0' }, { type: 'posttest-mark', index: 0, mastered: true })
    expect(s.openId).toBe('w0')
    expect(canNext(s)).toBe(false)
  })
})

describe('学后检测自动选择 / 继续学习', () => {
  it('自动选择把没标的记为掌握，已标的不变', () => {
    let s = run(markAllUnknown(start(3)), { type: 'next' })
    while (s.stage !== 'posttest') {
      if (s.stage === 'training') s = finishTraining(s)
      if (['eliminate', 'segment-mix', 'all-mix'].includes(s.stage)) s = clearEliminate(s)
      s = run(s, { type: 'next' })
    }
    s = run(s, { type: 'posttest-mark', index: 1, mastered: false }, { type: 'posttest-auto' })
    expect(s.posttestMarks).toEqual([true, false, true])
  })

  it('小结后继续学习：从上次选到的词之后接着选，成绩累计', () => {
    const base = start(12)
    // 只选前 5 个为不会，第 6 个标会
    let s = base
    for (let i = 0; i < 5; i += 1) s = run(s, { type: 'pretest-mark', index: i, known: false })
    s = run(s, { type: 'pretest-mark', index: 5, known: true }, { type: 'next' })
    while (s.stage !== 'posttest') {
      if (s.stage === 'training') s = finishTraining(s)
      if (['eliminate', 'segment-mix', 'all-mix'].includes(s.stage)) s = clearEliminate(s)
      s = run(s, { type: 'next' })
    }
    s = run(s, { type: 'posttest-auto' }, { type: 'next' })
    expect(s.stage).toBe('done')
    const first = lessonTotals(s)
    s = run(s, { type: 'continue-lesson' })
    expect(s.stage).toBe('pretest')
    expect(s.pretestWords.map((w) => w.id)).toEqual(base.pretestWords.slice(6).map((w) => w.id))
    expect(s.pretestMarks.every((m) => m === null)).toBe(true)
    expect(s.past).toEqual([])
    // 第二轮：选 1 个，其余会 → 直接学
    s = run(s, { type: 'pretest-mark', index: 0, known: false }, { type: 'pretest-mark', index: 1, known: true })
    const t = lessonTotals(s)
    expect(t.queue.length).toBe(5)
    expect(t.known.length).toBe(first.known.length + 1)
  })

  it('后页选词后继续学习：先接着选，到末尾再接回前面未标记的词', () => {
    const base = start(65)
    let s = run(base, { type: 'pretest-mark', index: 2, known: true }, { type: 'pretest-page', page: 1 })
    for (let i = 35; i < 40; i += 1) s = run(s, { type: 'pretest-mark', index: i, known: false })
    s = run(s, { type: 'next' })
    expect(s.queue.map((w) => w.id)).toEqual(base.pretestWords.slice(35, 40).map((w) => w.id))
    while (s.stage !== 'posttest') {
      if (s.stage === 'training') s = finishTraining(s)
      if (['eliminate', 'segment-mix', 'all-mix'].includes(s.stage)) s = clearEliminate(s)
      s = run(s, { type: 'next' })
    }
    s = run(s, { type: 'posttest-auto' }, { type: 'next' }, { type: 'continue-lesson' })
    const expected = [...base.pretestWords.slice(40), ...base.pretestWords.slice(0, 35).filter((_, i) => i !== 2)]
    expect(s.stage).toBe('pretest')
    expect(s.pretestPage).toBe(0)
    expect(s.pretestWords.map((w) => w.id)).toEqual(expected.map((w) => w.id))
    expect(s.pretestMarks.every((mark) => mark === null)).toBe(true)
    expect(lessonTotals(s).queue.map((w) => w.id)).toEqual(base.pretestWords.slice(35, 40).map((w) => w.id))
    expect(lessonTotals(s).known).toEqual([base.pretestWords[2]!.id])
  })

  it('没有剩余的词时不能继续学习；第二轮可以直接结束本课', () => {
    let s = start(3)
    s = run(s, { type: 'pretest-auto' }, { type: 'next' })
    while (s.stage !== 'posttest') {
      if (s.stage === 'training') s = finishTraining(s)
      if (['eliminate', 'segment-mix', 'all-mix'].includes(s.stage)) s = clearEliminate(s)
      s = run(s, { type: 'next' })
    }
    s = run(s, { type: 'posttest-auto' }, { type: 'next' })
    expect(run(s, { type: 'continue-lesson' })).toBe(s)
  })
})

describe('点空白处取消高亮', () => {
  it('识记：清掉当前点的词，不影响步骤和提示行', () => {
    let s = run(markAllUnknown(start(5)), { type: 'next' })
    const target = currentGroup(s)[targetIndex(s)!]!
    s = run(s, { type: 'click-card', id: target.id })
    const step = s.step
    const cleared = run(s, { type: 'clear-selection' })
    expect(cleared.card.activeCardId).toBeNull()
    expect(cleared.step).toBe(step)
    expect(cleared.past).toEqual(s.past)
    expect(run(cleared, { type: 'clear-selection' })).toBe(cleared) // 没高亮时什么都不变
  })

  it('听音识词、学后检测：收起展开的中文；快乐消词里正在判断的词不受影响', () => {
    let s = run(markAllUnknown(start(5)), { type: 'next' })
    s = finishTraining(s)
    s = run(s, { type: 'next' }, { type: 'next' }) // → 听音识词
    expect(s.stage).toBe('listening')
    const w = currentGroup(s)[0]!
    s = run(s, { type: 'click-card', id: w.id })
    expect(s.openId).toBe(w.id)
    expect(run(s, { type: 'clear-selection' }).openId).toBeNull()
    s = run(s, { type: 'next' }, { type: 'elim-place', id: w.id })
    expect(s.eliminate?.judgingId).toBe(w.id)
    expect(run(s, { type: 'clear-selection' })).toBe(s)
  })
})
