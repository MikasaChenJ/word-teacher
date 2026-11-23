import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import { bySlot, nextReview, reviewState, slotLabel, type ReviewState } from '../data/review'
import type { LessonRecord, ReviewTask } from '../data/types'

type Props = {
  tasks: ReviewTask[]
  history: LessonRecord[]
  today: string
  onStart: (taskId: string) => void
}

type TableProps = Props & {
  /** 给这节课再安排一次 */
  onSchedule: (lessonId: string) => void
  onReschedule: (task: ReviewTask) => void
  onDelete: (task: ReviewTask) => void
}

const STATE_TEXT: Record<ReviewState, string> = {
  done: '已完成',
  due: '安排在今天',
  overdue: '已过安排的日期',
  upcoming: '还没到安排的日子，也可以现在做',
}

const compact = (t: ReviewTask) => `${t.dueOn.slice(5).replace('-', '/')}${t.dueTime ? ` ${t.dueTime}` : ''}`

function buildRows(tasks: ReviewTask[], history: LessonRecord[]) {
  const byLesson = new Map<string, ReviewTask[]>()
  for (const t of tasks) byLesson.set(t.lessonId, [...(byLesson.get(t.lessonId) ?? []), t])
  const started = (lessonId: string) => history.find((r) => r.id === lessonId)?.startedAt ?? 0
  return [...byLesson.entries()]
    .map(([lessonId, list]) => ({ lessonId, list: list.sort(bySlot), startedAt: started(lessonId) }))
    .sort((a, b) => b.startedAt - a.startedAt || b.lessonId.localeCompare(a.lessonId))
}

const lessonLabel = (startedAt: number, count: number) => {
  const date = startedAt ? `${new Date(startedAt).getMonth() + 1}月${new Date(startedAt).getDate()}日` : '某一节课'
  return `${date}那节课 · ${count} 词`
}

/** 「下一次复习」：最早还没做的那一次。 */
export function ReviewNext({ tasks, history, today, onStart }: Props) {
  const rows = useMemo(() => buildRows(tasks, history), [tasks, history])
  const upNext = nextReview(tasks)
  if (!upNext) return <p className="card-text muted">抗遗忘都做完了。</p>
  const state = reviewState(upNext, today)
  const row = rows.find((r) => r.lessonId === upNext.lessonId)
  return (
    <div className="rv-next">
      <b>{lessonLabel(row?.startedAt ?? 0, upNext.wordIds.length)}</b>
      <span>第 <b className="num">{upNext.n}</b> 次 · 安排在 <b className="num">{slotLabel(upNext)}</b></span>
      <span className={`rv-hint is-${state}`}>{STATE_TEXT[state]}</span>
      <button type="button" className="btn-pill btn-green" onClick={() => onStart(upNext.id)}>
        开始复习
      </button>
    </div>
  )
}

/** 课程表：一节课一行，次数排成一排胶囊。日期只是建议，随时可以开始。 */
export function ReviewTable({ tasks, history, today, onStart, onSchedule, onReschedule, onDelete }: TableProps) {
  const [open, setOpen] = useState<string | null>(null)
  const [showOld, setShowOld] = useState(false)
  const rows = useMemo(() => buildRows(tasks, history), [tasks, history])

  const finished = (list: ReviewTask[]) => list.every((t) => t.doneAt !== null)
  const active = rows.filter((r) => !finished(r.list))
  const done = rows.filter((r) => finished(r.list))
  const shown = [...active, ...done.slice(0, showOld ? done.length : 1)]
  const hidden = done.length - Math.max(0, shown.length - active.length)
  const openTask = open ? tasks.find((t) => t.id === open) : undefined

  return (
    <div className="rv">
      <ul className="rv-table">
        {shown.map((row) => (
          <li key={row.lessonId} className="rv-row">
            <span className="rv-lesson num">{lessonLabel(row.startedAt, row.list[0]?.wordIds.length ?? 0)}</span>
            <span className="rv-chips">
              {row.list.map((t) => {
                const state = reviewState(t, today)
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`rv-chip is-${state} ${open === t.id ? 'is-open' : ''}`}
                    aria-label={`第 ${t.n} 次，${STATE_TEXT[state]}，安排在 ${slotLabel(t)}`}
                    aria-expanded={open === t.id}
                    onClick={() => setOpen(open === t.id ? null : t.id)}
                  >
                    <b className="num">{state === 'done' ? <Check className="ico" strokeWidth={3.2} /> : t.n}</b>
                    <span className="num">{compact(t)}</span>
                  </button>
                )
              })}
              <button type="button" className="rv-add" onClick={() => onSchedule(row.lessonId)}>+ 再安排一次</button>
            </span>
            {openTask && openTask.lessonId === row.lessonId && (
              <div className="rv-detail">
                <span className="num">
                  第 <b>{openTask.n}</b> 次 · 安排在 {slotLabel(openTask)} · {openTask.wordIds.length} 词
                  {openTask.doneAt !== null && <> · 不会 {openTask.forgot.length} 个</>}
                </span>
                <span className="muted">{STATE_TEXT[reviewState(openTask, today)]}</span>
                {openTask.doneAt !== null ? (
                  <button type="button" className="btn-pill btn-white" onClick={() => onStart(openTask.id)}>查看单词</button>
                ) : (
                  <span className="rv-detail-actions">
                    <button type="button" className="text-link" onClick={() => onReschedule(openTask)}>改时间</button>
                    <button type="button" className="text-link is-danger" onClick={() => onDelete(openTask)}>取消安排</button>
                    <button type="button" className="btn-pill btn-green" onClick={() => onStart(openTask.id)}>开始复习</button>
                  </span>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {hidden > 0 && !showOld && (
        <button type="button" className="text-link" onClick={() => setShowOld(true)}>更早已做完的 {hidden} 节课</button>
      )}
    </div>
  )
}
