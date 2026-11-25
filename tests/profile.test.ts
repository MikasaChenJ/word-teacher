import { describe, expect, it } from 'vitest'
import { dataReducer, emptyData } from '../src/data/actions'
import { reviewReport } from '../src/data/reports'
import { localDate } from '../src/data/review'
import { parseExport, validateAppData } from '../src/data/schema'
import { COMMENT_MAX, PROFILE_MAX, type AppData } from '../src/data/types'
import { finishLesson, makeWords, startLesson } from './helpers'

function sample(): AppData {
  const words = makeWords(8)
  let d = dataReducer(emptyData(), { type: 'import-wordbook', mode: 'new', id: 'B1', name: '词库一', words, now: 5 })
  d = dataReducer(d, { type: 'add-student', id: 'S1', name: '小明', note: '', wordbookId: 'B1', now: 6 })
  const lesson = finishLesson(startLesson({ words }), { unknown: [0, 1, 2], known: [3], masteredQueue: [0] })
  return dataReducer(d, { type: 'finish-lesson', lesson })
}

const roundTrip = (d: unknown) => validateAppData(JSON.parse(JSON.stringify(d)))
const errorOf = (r: ReturnType<typeof validateAppData>) => (r.ok ? '' : r.error)
const feedback = { id: 'F1', studentId: 'S1', from: '2026-11-01', to: '2026-11-23', comment: '整体记得不错', createdAt: 9 }

describe('新增的可选字段：旧数据照常打开', () => {
  it('没有年级、老师、点评和复习反馈的旧数据能通过，反馈当作空列表', () => {
    const old = JSON.parse(JSON.stringify(sample()))
    delete old.feedbacks
    const r = validateAppData(old)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.feedbacks).toEqual([])
    expect(r.data.students[0]).not.toHaveProperty('grade')
    expect(r.data.students[0]).not.toHaveProperty('teacher')
    expect(r.data.history[0]).not.toHaveProperty('comment')
    expect(r.data.version).toBe(1)
  })

  it('年级、老师、课程点评和复习反馈原样往返，旧格式备份也能导入', () => {
    let d = sample()
    d = dataReducer(d, { type: 'update-student', id: 'S1', patch: { grade: '高二', teacher: '武琳琳' } })
    d = dataReducer(d, { type: 'set-lesson-comment', lessonId: d.history[0]!.id, text: '上课很认真' })
    d = dataReducer(d, { type: 'save-feedback', ...feedback, now: feedback.createdAt })
    const r = roundTrip(d)
    expect(r.ok && r.data).toEqual(d)
    expect(parseExport(JSON.stringify({ app: 'word-teacher', format: 1, exportedAt: 1, data: d })).ok).toBe(true)
  })

  it('可选文字字段类型不对时丢掉，不拒绝整份数据', () => {
    const d = JSON.parse(JSON.stringify(sample()))
    d.students[0].grade = 3
    d.students[0].teacher = null
    d.history[0].comment = ['x']
    const r = validateAppData(d)
    expect(r.ok).toBe(true)
    expect(r.ok && r.data.students[0]).not.toHaveProperty('grade')
    expect(r.ok && r.data.history[0]).not.toHaveProperty('comment')
  })

  it('复习反馈格式不对就拒绝', () => {
    const bad = (patch: Record<string, unknown>) => errorOf(roundTrip({ ...sample(), feedbacks: [{ ...feedback, ...patch }] }))
    expect(bad({ from: '11-01' })).toContain('复习反馈')
    expect(bad({ to: '2026-10-01' })).toContain('复习反馈')
    expect(bad({ studentId: 7 })).toContain('复习反馈')
    expect(bad({ comment: 1 })).toContain('复习反馈')
    expect(errorOf(roundTrip({ ...sample(), feedbacks: 'x' }))).toContain('复习反馈')
    expect(errorOf(roundTrip({ ...sample(), feedbacks: [feedback, feedback] }))).toContain('复习反馈')
  })
})

describe('学生资料、课程点评、复习反馈的写入', () => {
  it('年级和老师去掉首尾空格，清空就删掉，太长不写', () => {
    let d = sample()
    d = dataReducer(d, { type: 'update-student', id: 'S1', patch: { grade: ' 高二 ', teacher: ' 武琳琳 ' } })
    expect(d.students[0]).toMatchObject({ grade: '高二', teacher: '武琳琳' })
    d = dataReducer(d, { type: 'update-student', id: 'S1', patch: { grade: '  ' } })
    expect(d.students[0]).not.toHaveProperty('grade')
    expect(d.students[0]).toMatchObject({ teacher: '武琳琳' })
    const same = dataReducer(d, { type: 'update-student', id: 'S1', patch: { teacher: 'x'.repeat(PROFILE_MAX + 1) } })
    expect(same.students[0]).toMatchObject({ teacher: '武琳琳' })
  })

  it('新建学生可以带年级和老师', () => {
    const d = dataReducer(emptyData(), { type: 'add-student', id: 'S2', name: '小红', note: '', wordbookId: null, grade: '初三', teacher: '王老师', now: 1 })
    expect(d.students[0]).toMatchObject({ grade: '初三', teacher: '王老师' })
    const plain = dataReducer(emptyData(), { type: 'add-student', id: 'S3', name: '小刚', note: '', wordbookId: null, now: 1 })
    expect(plain.students[0]).not.toHaveProperty('grade')
  })

  it('课程点评：只写已有的课，空就删掉，超长或没变不动', () => {
    const d = sample()
    const id = d.history[0]!.id
    const got = dataReducer(d, { type: 'set-lesson-comment', lessonId: id, text: '  上课很认真  ' })
    expect(got.history[0]!.comment).toBe('上课很认真')
    expect(dataReducer(got, { type: 'set-lesson-comment', lessonId: id, text: '上课很认真' })).toBe(got)
    expect(dataReducer(got, { type: 'set-lesson-comment', lessonId: 'nope', text: 'x' })).toBe(got)
    expect(dataReducer(got, { type: 'set-lesson-comment', lessonId: id, text: 'x'.repeat(COMMENT_MAX + 1) })).toBe(got)
    expect(dataReducer(got, { type: 'set-lesson-comment', lessonId: id, text: '' }).history[0]).not.toHaveProperty('comment')
  })

  it('复习反馈：同 id 覆盖，学生不存在、日期不对、起止颠倒、点评超长都不写', () => {
    const d = sample()
    const once = dataReducer(d, { type: 'save-feedback', ...feedback, now: 9 })
    expect(once.feedbacks).toEqual([feedback])
    const again = dataReducer(once, { type: 'save-feedback', ...feedback, comment: ' 有进步 ', now: 10 })
    expect(again.feedbacks).toEqual([{ ...feedback, comment: '有进步', createdAt: 10 }])
    for (const patch of [{ studentId: 'nope' }, { from: '2026-02-30' }, { from: '2026-12-01' }, { comment: 'x'.repeat(COMMENT_MAX + 1) }]) {
      expect(dataReducer(d, { type: 'save-feedback', ...feedback, ...patch, now: 9 }), JSON.stringify(patch)).toBe(d)
    }
  })

  it('删除学生时一并删掉他的复习反馈', () => {
    const d = dataReducer(sample(), { type: 'save-feedback', ...feedback, now: 9 })
    expect(dataReducer(d, { type: 'delete-student', id: 'S1' }).feedbacks).toEqual([])
  })

  it('双方向复习反馈：总览按词数去重，明细分别展示英转中和中转英遗忘词', () => {
    let d = sample()
    const lessonId = d.history[0]!.id
    d = dataReducer(d, { type: 'schedule-review', lessonId, dueOn: '2026-11-20', dueTime: '18:00' })
    const taskId = d.reviews[0]!.id
    const doneAt = new Date(2026, 10, 20, 18, 30).getTime()
    const today = localDate(doneAt)
    d = dataReducer(d, {
      type: 'finish-review',
      taskId,
      mode: 'meaning-to-word',
      forgotIds: ['w0|', 'w1|'],
      results: {
        'word-to-meaning': { forgot: ['w0|'] },
        'meaning-to-word': { forgot: ['w0|', 'w1|'] },
      },
      testedIds: ['w0|', 'w1|', 'w2|'],
      now: doneAt,
    })
    const report = reviewReport(d, d.students[0]!, today, today)
    // 总览按词数去重：3 词，遗忘 2（w0、w1），正确 1（w2）
    expect(report.stats).toEqual([
      { label: '本次复习', count: 3 },
      { label: '正确', count: 1 },
      { label: '遗忘', count: 2 },
    ])
    expect(report.sections[0]?.lines).toEqual([
      expect.stringContaining('看英文说中文 + 看中文说英文'),
      '看英文说中文：正确 2 · 遗忘 1',
      '看中文说英文：正确 1 · 遗忘 2',
    ])
    expect(report.sections[0]?.wordGroups?.map((g) => [g.label, g.words.length])).toEqual([
      ['看英文说中文 · 遗忘的单词', 1],
      ['看中文说英文 · 遗忘的单词', 2],
    ])
  })
})
