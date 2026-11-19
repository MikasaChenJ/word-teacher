import { useState } from 'react'
import { Dialog } from '../components/Dialog'
import { addDays, localDate, type ReviewSlot } from '../data/review'

type Props = {
  title: string
  message: string
  initial: ReviewSlot
  confirmLabel: string
  /** 有就多一个「这次不安排」按钮（课程结束时用） */
  skipLabel?: string
  /** 取消：回到原来的页面，什么都不做 */
  onCancel: () => void
  onConfirm: (slot: ReviewSlot) => void
  onSkip?: () => void
}

const QUICK = [
  { label: '明天', days: 1 },
  { label: '后天', days: 2 },
  { label: '3 天后', days: 3 },
  { label: '一周后', days: 7 },
]

/** 默认的安排：明天，和这节课同一个钟点。 */
export function defaultSlot(lessonStartedAt: number, now = Date.now()): ReviewSlot {
  const d = new Date(lessonStartedAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { dueOn: addDays(localDate(now), 1), dueTime: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

/** 选抗遗忘的日期和时间。结课、补安排、改时间共用。想复习几次、什么时候复习，都由老师定。 */
export function ReviewSlotDialog({ title, message, initial, confirmLabel, skipLabel, onCancel, onConfirm, onSkip }: Props) {
  const [dueOn, setDueOn] = useState(initial.dueOn)
  const [dueTime, setDueTime] = useState(initial.dueTime ?? '')
  const today = localDate(Date.now())
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dueOn)
  return (
    <Dialog title={title} onClose={onCancel}>
      <p className="dialog-text">{message}</p>
      <div className="slot-quick" role="group" aria-label="快捷日期">
        {QUICK.map((q) => {
          const date = addDays(today, q.days)
          return (
            <button key={q.label} type="button" className={`slot-chip ${dueOn === date ? 'is-on' : ''}`} onClick={() => setDueOn(date)}>
              {q.label}
            </button>
          )
        })}
      </div>
      <div className="slot-fields">
        <label>
          <span>日期</span>
          <input className="input" type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </label>
        <label>
          <span>时间</span>
          <input className="input" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
        </label>
      </div>
      <p className="dialog-note">时间可以不填。到了日子也好，没到也好，随时都能开始复习。</p>
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onCancel}>取消</button>
        {onSkip && <button type="button" className="btn-pill btn-white" onClick={onSkip}>{skipLabel ?? '这次不安排'}</button>}
        <button type="button" className="btn-pill btn-green" autoFocus disabled={!valid} onClick={() => onConfirm({ dueOn, dueTime: dueTime || null })}>{confirmLabel}</button>
      </div>
    </Dialog>
  )
}
