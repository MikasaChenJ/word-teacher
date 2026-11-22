import { useState } from 'react'
import { Dialog } from '../components/Dialog'
import { addDays, localDate, type ReviewSlot } from '../data/review'

type Props = {
  title: string
  message: string
  initial: ReviewSlot
  confirmLabel: string
  saving?: boolean
  /** 取消：回到原来的页面，什么都不做 */
  onCancel: () => void
  onConfirm: (slot: ReviewSlot) => void
}

const QUICK = [
  { label: '明天', days: 1 },
  { label: '后天', days: 2 },
  { label: '3 天后', days: 3 },
  { label: '一周后', days: 7 },
]

/** 为单次抗遗忘复习补排或修改日期时间。 */
export function ReviewSlotDialog({ title, message, initial, confirmLabel, saving = false, onCancel, onConfirm }: Props) {
  const [dueOn, setDueOn] = useState(initial.dueOn)
  const [dueTime, setDueTime] = useState(initial.dueTime ?? '')
  const today = localDate(Date.now())
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dueOn)
  return (
    <Dialog title={title} onClose={() => { if (!saving) onCancel() }}>
      <p className="dialog-text">{message}</p>
      <div className="slot-quick" role="group" aria-label="快捷日期">
        {QUICK.map((q) => {
          const date = addDays(today, q.days)
          return (
            <button key={q.label} type="button" className={`slot-chip ${dueOn === date ? 'is-on' : ''}`} disabled={saving} onClick={() => setDueOn(date)}>
              {q.label}
            </button>
          )
        })}
      </div>
      <div className="slot-fields">
        <label>
          <span>日期</span>
          <input className="input" type="date" value={dueOn} disabled={saving} onChange={(e) => setDueOn(e.target.value)} />
        </label>
        <label>
          <span>时间</span>
          <input className="input" type="time" value={dueTime} disabled={saving} onChange={(e) => setDueTime(e.target.value)} />
        </label>
      </div>
      <p className="dialog-note">时间可以不填。到了日子也好，没到也好，随时都能开始复习。</p>
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" disabled={saving} onClick={onCancel}>取消</button>
        <button type="button" className="btn-pill btn-green" autoFocus disabled={!valid || saving} onClick={() => onConfirm({ dueOn, dueTime: dueTime || null })}>{saving ? '保存中…' : confirmLabel}</button>
      </div>
    </Dialog>
  )
}
