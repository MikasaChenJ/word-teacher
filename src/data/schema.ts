// 数据文件和备份的校验。纯函数，不碰浏览器和文件，服务端和前端都用它。
// 读存档、导入备份、迁移旧数据，都必须先过这里：宁可拒绝，也不能把坏数据存进去。
import { emptyData, isLocalDate } from './actions'
import { COMMENT_MAX, NOTE_MAX, PROFILE_MAX, type AppData, type LessonRecord, type NotesMap, type ProgressMap, type ReviewFeedback, type ReviewTask, type Student, type WordStatus, type Wordbook } from './types'
import type { Word } from '../lesson/types'

export const EXPORT_APP = 'word-teacher'
export const EXPORT_FORMAT = 1

export type ValidationResult = { ok: true; data: AppData } | { ok: false; error: string }

const STATUSES = new Set<WordStatus>(['known', 'learned', 'unmastered'])

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr)

class Invalid extends Error {}
const fail = (message: string): never => {
  throw new Invalid(message)
}

function readWord(raw: unknown, where: string): Word {
  if (!isRecord(raw)) return fail(`${where}不是对象`)
  const { id, word, phonetic, pos, meaning, unit, units } = raw
  if (!isStr(id) || id === '') return fail(`${where}缺少 id`)
  if (!isStr(word) || word === '') return fail(`${where}（${id}）缺少单词`)
  if (!isStr(meaning)) return fail(`${where}（${id}）缺少中文`)
  if (units !== undefined && !isStrArray(units)) return fail(`${where}（${id}）的单元格式不对`)
  const entry: Word = { id, word, phonetic: isStr(phonetic) ? phonetic : '', pos: isStr(pos) ? pos : '', meaning, unit: isStr(unit) ? unit : '' }
  if (units) entry.units = units
  return entry
}

function readWordbook(raw: unknown, index: number): Wordbook {
  const where = `第 ${index + 1} 本词库`
  if (!isRecord(raw)) return fail(`${where}不是对象`)
  if (!isStr(raw.id) || raw.id === '') return fail(`${where}缺少 id`)
  if (!isStr(raw.name)) return fail(`${where}缺少名字`)
  if (!Array.isArray(raw.words)) return fail(`${where}「${raw.name}」缺少词条列表`)
  const seen = new Set<string>()
  const words = raw.words.map((w, i) => {
    const word = readWord(w, `${where}「${raw.name}」第 ${i + 1} 个词条`)
    if (seen.has(word.id)) return fail(`${where}「${raw.name}」里有重复的词条 id：${word.id}`)
    seen.add(word.id)
    return word
  })
  return { id: raw.id, name: raw.name, importedAt: isNum(raw.importedAt) ? raw.importedAt : 0, words }
}

function readStudent(raw: unknown, index: number): Student {
  const where = `第 ${index + 1} 个学生`
  if (!isRecord(raw)) return fail(`${where}不是对象`)
  if (!isStr(raw.id) || raw.id === '') return fail(`${where}缺少 id`)
  if (!isStr(raw.name) || raw.name.trim() === '') return fail(`${where}缺少姓名`)
  if (raw.wordbookId !== null && raw.wordbookId !== undefined && !isStr(raw.wordbookId)) return fail(`${where}「${raw.name}」的词库格式不对`)
  const student: Student = {
    id: raw.id,
    name: raw.name,
    note: isStr(raw.note) ? raw.note : '',
    wordbookId: isStr(raw.wordbookId) ? raw.wordbookId : null,
    createdAt: isNum(raw.createdAt) ? raw.createdAt : 0,
  }
  // 年级、老师是后加的可选字段：格式不对就当没填，不拒绝整份数据
  if (isStr(raw.grade) && raw.grade.trim() !== '') student.grade = raw.grade.trim().slice(0, PROFILE_MAX)
  if (isStr(raw.teacher) && raw.teacher.trim() !== '') student.teacher = raw.teacher.trim().slice(0, PROFILE_MAX)
  return student
}

function readFeedback(raw: unknown, index: number): ReviewFeedback {
  const where = `第 ${index + 1} 条复习反馈`
  if (!isRecord(raw)) return fail(`${where}不是对象`)
  const { id, studentId, from, to, comment, createdAt } = raw
  if (!isStr(id) || id === '' || !isStr(studentId)) return fail(`${where}缺少 id 或学生`)
  if (!isLocalDate(from) || !isLocalDate(to) || from > to) return fail(`${where}的时间范围不对`)
  if (!isStr(comment) || comment.length > COMMENT_MAX) return fail(`${where}的点评格式不对`)
  return { id, studentId, from, to, comment, createdAt: isNum(createdAt) ? createdAt : 0 }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function readReview(raw: unknown, index: number): ReviewTask {
  const where = `第 ${index + 1} 条复习任务`
  if (!isRecord(raw)) return fail(`${where}不是对象`)
  const { id, lessonId, studentId, wordbookId, n, dueOn, dueTime, wordIds, doneAt, mode, forgot } = raw
  if (!isStr(id) || !isStr(lessonId) || !isStr(studentId) || !isStr(wordbookId)) return fail(`${where}缺少 id、课堂、学生或词库`)
  if (!isNum(n)) return fail(`${where}的次数格式不对`)
  if (dueTime !== null && dueTime !== undefined && (!isStr(dueTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(dueTime))) return fail(`${where}的时间格式不对`)
  if (!isStr(dueOn) || !DATE_RE.test(dueOn)) return fail(`${where}的到期日格式不对`)
  if (!isStrArray(wordIds) || !isStrArray(forgot ?? [])) return fail(`${where}的词条列表格式不对`)
  if (doneAt !== null && doneAt !== undefined && !isNum(doneAt)) return fail(`${where}的完成时间格式不对`)
  const { testedCount, testedWords, pronunciationIds, results } = raw
  const validIds = new Set(wordIds)
  const missedCount = new Set(((forgot as string[] | undefined) ?? []).filter((id) => validIds.has(id))).size
  if (testedCount !== undefined && (!isNum(testedCount) || !Number.isInteger(testedCount) || testedCount < missedCount || testedCount > validIds.size)) return fail(`${where}的实测词数不对`)
  if (pronunciationIds !== undefined && (!isStrArray(pronunciationIds) || pronunciationIds.some((id) => !validIds.has(id)))) return fail(`${where}的发音标记不对`)
  let savedResults: ReviewTask['results']
  if (results !== undefined) {
    if (!isRecord(results)) return fail(`${where}的分方向结果格式不对`)
    const cleaned: NonNullable<ReviewTask['results']> = {}
    for (const [dir, entry] of Object.entries(results)) {
      if (dir !== 'word-to-meaning' && dir !== 'meaning-to-word') return fail(`${where}的分方向结果包含未知方向`)
      if (!isRecord(entry) || !isStrArray(entry.forgot) || entry.forgot.some((id) => !validIds.has(id))) return fail(`${where}的分方向结果格式不对`)
      cleaned[dir] = { forgot: [...new Set(entry.forgot)] }
    }
    if (Object.keys(cleaned).length > 0) savedResults = cleaned
  }
  let savedWords: ReviewTask['testedWords']
  if (testedWords !== undefined) {
    if (!Array.isArray(testedWords)) return fail(`${where}的实测词条格式不对`)
    savedWords = testedWords.map((entry) => {
      if (!isRecord(entry) || !isStr(entry.id) || !validIds.has(entry.id) || !isStr(entry.word) || !isStr(entry.meaning)) return fail(`${where}的实测词条格式不对`)
      return { id: entry.id, word: entry.word, meaning: entry.meaning }
    })
    const recorded = new Set(savedWords.map(({ id }) => id))
    const dirForgot = savedResults ? Object.values(savedResults).flatMap((entry) => entry.forgot) : []
    const marked = [...(forgot as string[] | undefined ?? []), ...(pronunciationIds ?? []), ...dirForgot]
    if (recorded.size !== savedWords.length || (testedCount !== undefined && testedCount !== recorded.size) || marked.some((id) => !recorded.has(id))) return fail(`${where}的实测词条和结果不一致`)
  }
  return {
    id, lessonId, studentId, wordbookId, n, dueOn, wordIds,
    ...(savedResults === undefined ? {} : { results: savedResults }),
    ...(savedWords === undefined ? {} : { testedWords: savedWords }),
    ...(testedCount === undefined ? {} : { testedCount }),
    ...(pronunciationIds === undefined ? {} : { pronunciationIds: [...new Set(pronunciationIds)] }),
    dueTime: isStr(dueTime) ? dueTime : null,
    doneAt: isNum(doneAt) ? doneAt : null,
    mode: mode === 'word-to-meaning' || mode === 'meaning-to-word' ? mode : null,
    forgot: (forgot as string[] | undefined) ?? [],
  }
}

function readProgress(raw: unknown): Record<string, ProgressMap> {
  if (!isRecord(raw)) return fail('进度数据格式不对')
  const out: Record<string, ProgressMap> = {}
  for (const [key, map] of Object.entries(raw)) {
    if (!isRecord(map)) return fail(`进度「${key}」格式不对`)
    const clean: ProgressMap = {}
    for (const [wordId, status] of Object.entries(map)) {
      if (!STATUSES.has(status as WordStatus)) return fail(`进度「${key}」里有无法识别的状态：${String(status)}`)
      clean[wordId] = status as WordStatus
    }
    out[key] = clean
  }
  return out
}

function readNotes(raw: unknown): NotesMap {
  // 旧版本的数据文件没有笔记，当作空的
  if (raw === undefined) return {}
  if (!isRecord(raw)) return fail('笔记数据格式不对')
  const out: NotesMap = {}
  for (const [key, map] of Object.entries(raw)) {
    if (!isRecord(map)) return fail(`笔记「${key}」格式不对`)
    const clean: Record<string, string> = {}
    for (const [wordId, text] of Object.entries(map)) {
      if (!isStr(text)) return fail(`笔记「${key}」里有不是文字的内容`)
      if (text.length > NOTE_MAX) return fail(`笔记「${key}」里有超过 ${NOTE_MAX} 字的内容`)
      if (text !== '') clean[wordId] = text
    }
    if (Object.keys(clean).length > 0) out[key] = clean
  }
  return out
}

function readRecord(raw: unknown, index: number): LessonRecord {
  const where = `第 ${index + 1} 条上课记录`
  if (!isRecord(raw)) return fail(`${where}不是对象`)
  const { id, studentId, wordbookId, startedAt, endedAt, durationMinutes, known, studied, mastered, unmastered } = raw
  if (!isStr(id) || !isStr(studentId) || !isStr(wordbookId)) return fail(`${where}缺少 id、学生或词库`)
  if (!isNum(startedAt) || !isNum(endedAt) || !isNum(durationMinutes)) return fail(`${where}的时间格式不对`)
  if (![known, studied, mastered, unmastered].every(isStrArray)) return fail(`${where}的词条列表格式不对`)
  const record: LessonRecord = { id, studentId, wordbookId, startedAt, endedAt, durationMinutes, known: known as string[], studied: studied as string[], mastered: mastered as string[], unmastered: unmastered as string[] }
  if (isStr(raw.comment) && raw.comment.trim() !== '') record.comment = raw.comment.trim().slice(0, COMMENT_MAX)
  return record
}

function uniqueIds(items: { id: string }[], what: string) {
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) fail(`有重复的${what} id：${item.id}`)
    seen.add(item.id)
  }
}

/** 严格校验并整理成 AppData（只保留已知字段）。有任何问题都拒绝，并说明哪里不对。 */
export function validateAppData(value: unknown): ValidationResult {
  try {
    if (!isRecord(value)) return fail('不是有效的数据')
    if (value.version !== 1) return fail(`数据版本是 ${String(value.version)}，这个版本只认识 1`)
    if (!Array.isArray(value.wordbooks) || !Array.isArray(value.students) || !Array.isArray(value.history)) return fail('缺少学生、词库或上课记录')
    const wordbooks = value.wordbooks.map(readWordbook)
    const students = value.students.map(readStudent)
    const history = value.history.map(readRecord)
    uniqueIds(wordbooks, '词库')
    uniqueIds(students, '学生')
    // 旧版本的数据文件没有复习任务，当作空的
    const reviews = (Array.isArray(value.reviews) ? value.reviews : []).map(readReview)
    uniqueIds(history, '上课记录')
    uniqueIds(reviews, '复习任务')
    // 旧版本的数据文件没有复习反馈，当作空的
    if (value.feedbacks !== undefined && !Array.isArray(value.feedbacks)) return fail('复习反馈数据格式不对')
    const feedbacks = ((value.feedbacks as unknown[] | undefined) ?? []).map(readFeedback)
    uniqueIds(feedbacks, '复习反馈')
    const prefs = isRecord(value.prefs) && value.prefs.lastDuration === 30 ? { lastDuration: 30 as const } : { lastDuration: 60 as const }
    return { ok: true, data: { version: 1, wordbooks, students, progress: readProgress(value.progress), notes: readNotes(value.notes), history, reviews, feedbacks, prefs } }
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, error: error.message }
    throw error
  }
}

/** 解析存档文本。null 表示没有存档（返回空数据）；格式不对返回 null 之外的失败由调用方处理。 */
export function parseData(raw: string | null): AppData | null {
  if (raw === null) return emptyData()
  try {
    const result = validateAppData(JSON.parse(raw))
    return result.ok ? result.data : null
  } catch {
    return null
  }
}

export function describeData(data: AppData) {
  return { students: data.students.length, wordbooks: data.wordbooks.length, lessons: data.history.length }
}

export type ExportFile = { app: typeof EXPORT_APP; format: number; exportedAt: number; data: AppData }

export const makeExport = (data: AppData, now: number): ExportFile => ({ app: EXPORT_APP, format: EXPORT_FORMAT, exportedAt: now, data })

/** 解析备份文件。认带标记的导出文件，也认直接是数据文件的 JSON；别的应用的文件、更新版本的格式一律拒绝。 */
export function parseExport(text: string): ValidationResult {
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    return { ok: false, error: '这不是有效的备份文件（无法解析）。' }
  }
  if (isRecord(value) && 'app' in value) {
    if (value.app !== EXPORT_APP) return { ok: false, error: '这不是「词课堂」的备份文件。' }
    if (!isNum(value.format) || value.format > EXPORT_FORMAT) return { ok: false, error: '这份备份来自更新的版本，当前版本打不开。' }
    return validateAppData(value.data)
  }
  return validateAppData(value)
}
