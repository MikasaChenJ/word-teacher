import { describe, expect, it } from 'vitest'
import { dataReducer, emptyData } from '../src/data/actions'
import { backupFileName, backupText } from '../src/data/backup'
import { describeData, makeExport, parseData, parseExport, validateAppData } from '../src/data/schema'
import type { AppData } from '../src/data/types'
import { finishLesson, makeWords, startLesson } from './helpers'

/** 一份有内容的数据：词库、学生、进度、上课记录都有 */
function sample(): AppData {
  const words = makeWords(8)
  let d = dataReducer(emptyData(), { type: 'import-wordbook', mode: 'new', id: 'B1', name: '词库一', words, now: 5 })
  d = dataReducer(d, { type: 'add-student', id: 'S1', name: '小明', note: '初三', wordbookId: 'B1', now: 6 })
  const lesson = finishLesson(startLesson({ words }), { unknown: [0, 1, 2], known: [3], masteredQueue: [0] })
  return dataReducer(d, { type: 'finish-lesson', lesson })
}

const mutate = (fn: (d: Record<string, any>) => void) => {
  const copy = JSON.parse(JSON.stringify(sample()))
  fn(copy)
  return validateAppData(copy)
}
const errorOf = (r: ReturnType<typeof validateAppData>) => (r.ok ? '' : r.error)

describe('数据校验', () => {
  it('一份真实的数据能通过，并且原样保留', () => {
    const d = sample()
    const r = validateAppData(JSON.parse(JSON.stringify(d)))
    expect(r.ok).toBe(true)
    expect(r.ok && r.data).toEqual(d)
    expect(d.history).toHaveLength(1)
    expect(Object.keys(d.progress)).toHaveLength(1)
  })

  it('空数据能通过', () => {
    expect(validateAppData(emptyData()).ok).toBe(true)
  })

  it.each([
    ['不是对象', null],
    ['是数组', []],
    ['版本不是 1', { ...emptyData(), version: 2 }],
    ['缺少学生列表', { version: 1, wordbooks: [], history: [], progress: {} }],
  ])('拒绝：%s', (_name, value) => {
    expect(validateAppData(value).ok).toBe(false)
  })

  it('学生缺姓名或姓名是空白、缺 id', () => {
    expect(errorOf(mutate((d) => { d.students[0].name = '   ' }))).toContain('姓名')
    expect(errorOf(mutate((d) => { delete d.students[0].id }))).toContain('id')
  })

  it('有重复的学生 / 词库 / 上课记录 id', () => {
    expect(errorOf(mutate((d) => { d.students.push({ ...d.students[0] }) }))).toContain('重复的学生')
    expect(errorOf(mutate((d) => { d.wordbooks.push({ ...d.wordbooks[0] }) }))).toContain('重复的词库')
    expect(errorOf(mutate((d) => { d.history.push({ ...d.history[0] }) }))).toContain('重复的上课记录')
  })

  it('词库里有重复的词条 id、缺单词、缺中文、单元格式不对', () => {
    expect(errorOf(mutate((d) => { d.wordbooks[0].words.push({ ...d.wordbooks[0].words[0] }) }))).toContain('重复的词条')
    expect(errorOf(mutate((d) => { d.wordbooks[0].words[1].word = '' }))).toContain('缺少单词')
    expect(errorOf(mutate((d) => { delete d.wordbooks[0].words[1].meaning }))).toContain('缺少中文')
    expect(errorOf(mutate((d) => { d.wordbooks[0].words[1].units = [1, 2] }))).toContain('单元')
  })

  it('进度里有无法识别的状态', () => {
    expect(errorOf(mutate((d) => { d.progress['S1:B1']['w0|'] = 'mastered-ish' }))).toContain('无法识别的状态')
    expect(errorOf(mutate((d) => { d.progress['S1:B1'] = 'oops' }))).toContain('格式不对')
  })

  it('上课记录的字段不对', () => {
    expect(errorOf(mutate((d) => { d.history[0].startedAt = 'yesterday' }))).toContain('时间')
    expect(errorOf(mutate((d) => { d.history[0].mastered = 'many' }))).toContain('列表')
  })

  it('多余的字段被丢掉，课程时长偏好只认 30 / 60', () => {
    const r = validateAppData({ ...JSON.parse(JSON.stringify(sample())), secret: 'x', prefs: { lastDuration: 45 } })
    expect(r.ok && (r.data as unknown as Record<string, unknown>).secret).toBeUndefined()
    expect(r.ok && r.data.prefs.lastDuration).toBe(60)
    const r30 = validateAppData({ ...emptyData(), prefs: { lastDuration: 30 } })
    expect(r30.ok && r30.data.prefs.lastDuration).toBe(30)
  })

  it('parseData：没有存档是空数据，坏的存档是 null', () => {
    expect(parseData(null)).toEqual(emptyData())
    expect(parseData('{坏的')).toBeNull()
    expect(parseData(JSON.stringify(sample()))).toEqual(sample())
  })
})

describe('备份文件', () => {
  it('导出再导入：内容完全一致（学生、词库、进度、上课记录一个不少）', () => {
    const d = sample()
    const r = parseExport(backupText(d, 1_700_000_000_000))
    expect(r.ok && r.data).toEqual(d)
    expect(describeData(d)).toEqual({ students: 1, wordbooks: 1, lessons: 1 })
  })

  it('导出文件带应用标记和格式版本', () => {
    const f = JSON.parse(backupText(sample(), 123))
    expect(f).toMatchObject({ app: 'word-teacher', format: 1, exportedAt: 123 })
    expect(makeExport(sample(), 1).data).toEqual(sample())
  })

  it('带 BOM 的文件（有些编辑器另存时会加）也能读', () => {
    expect(parseExport('﻿' + backupText(sample(), 1)).ok).toBe(true)
  })

  it('直接是数据文件的 JSON 也能当备份导入', () => {
    expect(parseExport(JSON.stringify(sample())).ok).toBe(true)
  })

  it('别的应用的文件、更新版本的格式、坏文件，都拒绝并说明原因', () => {
    const d = sample()
    expect(errorOf(parseExport(JSON.stringify({ app: 'other', format: 1, data: d })))).toContain('不是「词课堂」')
    expect(errorOf(parseExport(JSON.stringify({ app: 'word-teacher', format: 9, data: d })))).toContain('更新的版本')
    expect(errorOf(parseExport('不是 JSON'))).toContain('无法解析')
    expect(errorOf(parseExport(JSON.stringify({ app: 'word-teacher', format: 1, data: { version: 1 } })))).toBeTruthy()
  })

  it('文件名带本地日期时间，中文名', () => {
    expect(backupFileName(new Date(2026, 10, 9, 8, 5).getTime())).toBe('词课堂备份-2026-11-09-0805.json')
  })
})
