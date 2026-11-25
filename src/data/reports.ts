import { formatDateTime } from './format'
import { statusesOf, wordbookProgress } from './progress'
import { localDate, REVIEW_MODES, reviewResultsOf } from './review'
import type { AppData, LessonRecord, ReviewTask, Student, Word } from './types'

export type ReportWord = { english: string; meaning: string }
export type ReportSection = {
  title: string
  lines: string[]
  wordGroups?: { label?: string; words: ReportWord[] }[]
  review?: { date: string; context: string; total: number; correct: number; forgotten: number }
  pronunciation?: boolean
}
export type FeedbackReport = {
  title: string
  period: string
  student: string
  details: string[]
  stats: { label: string; count: number }[]
  summary?: string
  sections: ReportSection[]
}

function profile(student: Student) {
  return [
    `学生 ${student.name}`,
    ...(student.grade ? [`年级 ${student.grade}`] : []),
    ...(student.teacher ? [`老师 ${student.teacher}`] : []),
  ]
}

export function lessonReport(data: AppData, student: Student, lesson: LessonRecord): FeedbackReport {
  const book = data.wordbooks.find((item) => item.id === lesson.wordbookId)
  const progress = book && wordbookProgress(book, statusesOf(data, student.id, book.id))
  const minutes = Math.max(0, Math.round((lesson.endedAt - lesson.startedAt) / 60_000))
  return {
    title: '英语课程评价',
    period: localDate(lesson.startedAt),
    student: student.name,
    details: [...profile(student), '课程 单词课', `${formatDateTime(lesson.startedAt)} 至 ${formatDateTime(lesson.endedAt)} · ${minutes} 分钟`],
    stats: [
      { label: '本课学习', count: lesson.studied.length },
      { label: '已掌握', count: lesson.mastered.length },
      { label: '待巩固', count: lesson.unmastered.length },
    ],
    sections: [
      ...(progress ? [{ title: '当前词库进度', lines: [
        book.name, `共 ${progress.total} 词 · 已过 ${progress.passed} · 待巩固 ${progress.unmastered} · 还没学 ${progress.untouched}`,
      ] }] : []),
      { title: '学习记录', lines: [
        `学前检测已会 ${lesson.known.length} 词`,
        `本课学习 ${lesson.studied.length} 词，其中掌握 ${lesson.mastered.length} 词，待巩固 ${lesson.unmastered.length} 词`,
      ] },
    ],
  }
}

const modeLabels = {
  'word-to-meaning': '看英文说中文',
  'meaning-to-word': '看中文说英文',
}

export function reviewReport(data: AppData, student: Student, from: string, to: string): FeedbackReport {
  const tasks = data.reviews.filter((task) => {
    if (task.studentId !== student.id || task.doneAt === null) return false
    const date = localDate(task.doneAt)
    return date >= from && date <= to
  }).sort((a, b) => a.doneAt! - b.doneAt!)
  const lessons = new Map(data.history.map((lesson) => [lesson.id, lesson]))
  const books = new Map(data.wordbooks.map((book) => [book.id, book]))
  const indexes = new Map<string, Map<string, Word>>()
  function bookWords(task: ReviewTask) {
    let words = indexes.get(task.wordbookId)
    if (!words) {
      words = new Map(books.get(task.wordbookId)?.words.map((word) => [word.id, word]))
      indexes.set(task.wordbookId, words)
    }
    return words
  }

  function reportWords(task: ReviewTask, ids: string[]): ReportWord[] {
    const words = task.testedWords ? new Map(task.testedWords.map((word) => [word.id, word])) : bookWords(task)
    return ids.map((id) => {
      const entry = words.get(id)
      return entry ? { english: entry.word, meaning: entry.meaning } : { english: id, meaning: '释义已缺失' }
    })
  }

  let reviewed = 0
  let forgotten = 0
  const modes = new Set<string>()
  const sections: ReportSection[] = []
  const pronunciation = new Map<string, Map<string, ReportWord>>()
  for (const task of tasks) {
    const lesson = lessons.get(task.lessonId)
    const origin = lesson ? `原课 ${localDate(lesson.startedAt)} · ${formatDateTime(lesson.startedAt).split(' ')[1]}` : '原课记录缺失'
    const scheduled = new Set(task.wordIds)
    const count = task.testedWords?.length ?? task.testedCount ?? scheduled.size
    const dirResults = reviewResultsOf(task)
    const testedModes = REVIEW_MODES.filter((dir) => Boolean(dirResults[dir]))
    const forgot = new Set(task.forgot.filter((id) => scheduled.has(id)))
    reviewed += count
    forgotten += forgot.size
    const date = localDate(task.doneAt!)
    const modeText = testedModes.length > 0
      ? testedModes.map((dir) => modeLabels[dir]).join(' + ')
      : '复习方向未记录'
    if (testedModes.length > 0) {
      for (const dir of testedModes) modes.add(modeLabels[dir])
    } else {
      modes.add('复习方向未记录')
    }
    const detailLines = [`${origin} · 第 ${task.n} 次 · ${modeText}`]
    const wordGroups: NonNullable<ReportSection['wordGroups']> = []
    if (testedModes.length > 1) {
      for (const dir of testedModes) {
        const dirForgot = (dirResults[dir]?.forgot ?? []).filter((id) => scheduled.has(id))
        detailLines.push(`${modeLabels[dir]}：正确 ${count - dirForgot.length} · 遗忘 ${dirForgot.length}`)
        if (dirForgot.length) {
          wordGroups.push({ label: `${modeLabels[dir]} · 遗忘的单词`, words: reportWords(task, dirForgot) })
        }
      }
    } else if (forgot.size) {
      wordGroups.push({ label: '遗忘的单词', words: reportWords(task, [...forgot]) })
    }
    sections.push({
      title: `${date} · 复习 ${count} · 正确 ${count - forgot.size} · 遗忘 ${forgot.size}`,
      review: { date, context: `${origin} · 第 ${task.n} 次 · ${modeText}`, total: count, correct: count - forgot.size, forgotten: forgot.size },
      lines: detailLines,
      wordGroups,
    })
    const marked = reportWords(task, task.pronunciationIds ?? [])
    if (marked.length) {
      const words = pronunciation.get(date) ?? new Map<string, ReportWord>()
      for (const word of marked) words.set(JSON.stringify([word.english, word.meaning]), word)
      pronunciation.set(date, words)
    }
  }
  if (pronunciation.size) {
    sections.push({ title: '需加强发音的单词', lines: [], pronunciation: true })
    for (const [date, words] of pronunciation) {
      sections.push({ title: date, lines: [], pronunciation: true, wordGroups: [{ words: [...words.values()] }] })
    }
  }
  if (!tasks.length) sections.push({ title: '这个日期范围内没有已完成的抗遗忘复习', lines: [] })
  return {
    title: '英语复习反馈',
    summary: tasks.length ? `${[...modes].join(' / ')} · 共 ${tasks.length} 次复习` : undefined,
    period: from === to ? from : `${from} 至 ${to}`,
    student: student.name,
    details: profile(student),
    stats: [
      { label: '本次复习', count: reviewed },
      { label: '正确', count: reviewed - forgotten },
      { label: '遗忘', count: forgotten },
    ],
    sections,
  }
}
