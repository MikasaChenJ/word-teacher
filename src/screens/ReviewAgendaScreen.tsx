import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarClock, Search } from 'lucide-react'
import { AppShell } from '../components/AppShell'
import type { DataAction } from '../data/actions'
import { formatDateTime } from '../data/format'
import { addDays, lessonOriginDate, localDate, reviewState, shortDate, type ReviewSlot } from '../data/review'
import type { AppData, ReviewTask } from '../data/types'
import { useToday } from '../data/useToday'
import { ReviewSlotDialog } from '../dialogs/ReviewSlotDialog'

type Entry = { task: ReviewTask; lessonLabel: string; origin: string }
type StudentRow = { name: string; entries: Entry[] }
type Day = { rows: Map<string, StudentRow>; total: number; pending: number }
type DayActions = { onReview: (id: string) => void; onEdit: (entry: Entry) => void }

function collectDays(data: AppData, today: string, query: string, hideDone: boolean) {
  const students = new Map(data.students.map((s) => [s.id, s.name]))
  const lessons = new Map(data.history.map((lesson) => [lesson.id, lesson.startedAt]))
  const search = query.trim().toLocaleLowerCase()
  const days = new Map<string, Day>([[today, { rows: new Map(), total: 0, pending: 0 }]])
  for (const task of data.reviews) {
    if (hideDone && task.doneAt !== null) continue
    const name = students.get(task.studentId) ?? '学生资料缺失'
    if (search && !name.toLocaleLowerCase().includes(search)) continue
    const key = reviewState(task, today) === 'overdue' ? 'overdue' : task.dueOn
    const day = days.get(key) ?? { rows: new Map<string, StudentRow>(), total: 0, pending: 0 }
    const row = day.rows.get(task.studentId) ?? { name, entries: [] }
    const startedAt = lessons.get(task.lessonId)
    row.entries.push({ task, lessonLabel: startedAt === undefined ? '原课记录缺失' : `${formatDateTime(startedAt)} 的课`, origin: lessonOriginDate(data.history, task.lessonId) })
    day.rows.set(task.studentId, row)
    day.total++
    if (task.doneAt === null) day.pending++
    days.set(key, day)
  }
  for (const day of days.values()) {
    for (const { entries } of day.rows.values()) {
      entries.sort((a, b) => a.task.dueOn.localeCompare(b.task.dueOn) ||
        (a.task.dueTime ?? '24:00').localeCompare(b.task.dueTime ?? '24:00') || a.task.n - b.task.n || a.task.id.localeCompare(b.task.id))
    }
  }
  return days
}

function AgendaDay({ label, day, overdue = false, onReview, onEdit, onFeedback, onPostpone }: DayActions & { label: string; day: Day; overdue?: boolean; onFeedback: (id: string, entries: Entry[]) => void; onPostpone?: (id: string, name: string) => void }) {
  const titleId = useId()
  return (
    <section className={`agenda-day${overdue ? ' is-overdue' : ''}`} aria-labelledby={titleId}>
      <header className="agenda-day-head">
        <h2 id={titleId}>{label}</h2>
        <p className="agenda-totals num"><b>共 {day.total} 次</b><span>待复习 {day.pending}</span><span>已完成 {day.total - day.pending}</span></p>
      </header>
      {day.total === 0 ? <p className="agenda-empty">今天没有复习安排</p> : (
        <ul>
          {[...day.rows].map(([id, { name, entries }]) => (
            <li key={id} className="agenda-student">
              <div className="agenda-who">
                <span className="agenda-avatar" aria-hidden="true">{[...name][0]}</span>
                <h3>{name}</h3>
                <small className="agenda-count num">共 {entries.length} 次</small>
              </div>
              <ul className="agenda-cards">
                {entries.map((entry) => {
                  const { task, lessonLabel, origin } = entry
                  const done = task.doneAt !== null
                  const time = `${overdue ? `${shortDate(task.dueOn)} ` : ''}${task.dueTime ?? '未定时间'}`
                  const label = `${name} ${time} ${lessonLabel} 第 ${task.n} 次复习${done ? ' 已完成' : ''}`
                  const content = <><span className="agenda-slot num">{time}</span><span className="agenda-origin num">{origin} 第{task.n}次</span></>
                  return (
                    <li key={task.id} className={`agenda-card${done ? ' is-done' : ''}`}>
                      {done ? (
                        <button type="button" className="agenda-card-main" aria-label={`查看单词：${label}`} onClick={() => onReview(task.id)}>
                          {content}<span className="agenda-view-words">查看单词</span>
                        </button>
                      ) : (
                        <>
                          <button type="button" className="agenda-card-main" aria-label={`开始复习：${label}`} onClick={() => onReview(task.id)}>{content}</button>
                          <button type="button" className="agenda-edit" aria-label={`改时间：${label}`} title="改时间" onClick={() => onEdit(entry)}><CalendarClock className="ico" /></button>
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
              <div className="agenda-student-actions">
                {overdue && onPostpone && (
                  <button type="button" className="text-link agenda-postpone" onClick={() => onPostpone(id, name)}>顺延到今天</button>
                )}
                <button type="button" className="text-link agenda-feedback" onClick={() => onFeedback(id, entries)}>复习反馈</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

type Props = {
  data: AppData
  dispatch: (action: DataAction) => Promise<boolean>
  query: string
  onQuery: (query: string) => void
  scrollTop: number
  onReview: (id: string, scrollTop: number) => void
  onBack: () => void
  onFeedback: (studentId: string, date: string) => void
  onToast?: (message: string) => void
}

export function ReviewAgendaScreen({ data, dispatch, query, onQuery, scrollTop, onReview, onBack, onFeedback, onToast }: Props) {
  const today = useToday()
  const tomorrow = addDays(today, 1)
  const [hideDone, setHideDone] = useState(false)
  const days = useMemo(() => collectDays(data, today, query, hideDone), [data, hideDone, query, today])
  const dates = [...days.keys()].filter((key) => key !== 'overdue').sort()
  const future = dates.filter((date) => date >= today)
  const past = dates.filter((date) => date < today).reverse()
  const overdue = days.get('overdue')
  const noResults = query.trim() && ![...days.values()].some((day) => day.total)
  const body = useRef<HTMLElement>(null)
  const [editing, setEditing] = useState<Entry | null>(null)
  const [saving, setSaving] = useState(false)
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = scrollTop
  }, [scrollTop])

  async function reschedule(slot: ReviewSlot) {
    if (!editing || saving) return
    setSaving(true)
    const saved = await dispatch({ type: 'reschedule-review', taskId: editing.task.id, ...slot })
    setSaving(false)
    if (saved) setEditing(null)
  }

  async function postponeStudent(studentId: string, name: string) {
    if (saving) return
    setSaving(true)
    const ok = await dispatch({ type: 'postpone-overdue-reviews', studentId, today, targetDate: today })
    setSaving(false)
    if (ok) onToast?.(`已将「${name}」的逾期复习顺延到今天`)
  }

  const actions: DayActions = { onReview: (id) => onReview(id, body.current?.scrollTop ?? 0), onEdit: setEditing }
  function openFeedback(id: string, date: string, entries: Entry[]) {
    const completedDates = entries.flatMap(({ task }) => task.doneAt === null ? [] : [localDate(task.doneAt)]).sort()
    onFeedback(id, completedDates.includes(date) ? date : completedDates.at(-1) ?? date)
  }

  function renderDay(date: string) {
    const prefix = date === today ? '今天 ' : date === tomorrow ? '明天 ' : ''
    const dateLabel = date.slice(0, 4) === today.slice(0, 4) ? shortDate(date) : `${date.slice(0, 4)}年${shortDate(date)}`
    return <AgendaDay key={date} label={prefix + dateLabel} day={days.get(date)!} onFeedback={(id, entries) => openFeedback(id, date, entries)} {...actions} />
  }

  return (
    <AppShell title="抗遗忘日程" onBack={onBack} bodyRef={body}>
      <div className="review-agenda">
        <div className="agenda-toolbar">
          <div className="agenda-toolbar-left">
            <label className="agenda-search">
              <Search className="ico" aria-hidden="true" />
              <input className="input" type="search" aria-label="搜索学生" placeholder="搜索学生姓名" value={query} onChange={(event) => onQuery(event.target.value)} />
            </label>
            <button type="button" className={`chip${hideDone ? ' is-on' : ''}`} aria-pressed={hideDone} onClick={() => setHideDone((v) => !v)}>
              隐藏已完成
            </button>
          </div>
          <ul className="agenda-legend" aria-label="图例">
            <li><i className="is-word" aria-hidden="true" />单词</li>
            <li><i className="is-done" aria-hidden="true" />完成</li>
          </ul>
        </div>
        {noResults ? <p className="agenda-empty">没有找到该学生的复习安排</p> : (
          <>
            {overdue && <AgendaDay label="逾期待复习" day={overdue} overdue onPostpone={(id, name) => void postponeStudent(id, name)} onFeedback={(id) => onFeedback(id, today)} {...actions} />}
            {future.map(renderDay)}
            {past.length > 0 && (
              <details className="agenda-past">
                <summary>查看往日已完成的复习</summary>
                {past.map(renderDay)}
              </details>
            )}
          </>
        )}
      </div>
      {editing && <ReviewSlotDialog
        title="修改复习时间"
        message={`${editing.lessonLabel} · 第 ${editing.task.n} 次复习`}
        initial={editing.task}
        confirmLabel="保存"
        saving={saving}
        onCancel={() => setEditing(null)}
        onConfirm={(slot) => void reschedule(slot)}
      />}
    </AppShell>
  )
}
