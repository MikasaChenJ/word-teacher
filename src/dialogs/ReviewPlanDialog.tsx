import { useState } from 'react'
import { Dialog } from '../components/Dialog'
import { defaultSlot, DEFAULT_REVIEW_PLAN_COUNT, isValidReviewPlan, MAX_REVIEW_PLAN_COUNT, rebuiltReviewSlots, REVIEW_PLAN_COUNTS, reviewPlanDates, slotLabel, type ReviewPlan, type ReviewPlanCount } from '../data/review'
import type { ReviewTask } from '../data/types'

type Props = {
  lessonStartedAt: number
  wordCount: number
  rebuild?: { label: string; tasks: ReviewTask[] }
  onCancel: () => void
  onConfirm: (plan: ReviewPlan) => Promise<void>
}

export function ReviewPlanDialog({ lessonStartedAt, wordCount, rebuild, onCancel, onConfirm }: Props) {
  // 重新生成时默认选这节课已经排到的次数（超过 10 次的补排不算），没排过就是默认 5 次。
  const [count, setCount] = useState<ReviewPlanCount>(() => {
    const planned = Math.max(0, ...(rebuild?.tasks ?? []).map((task) => task.n).filter((n) => n <= MAX_REVIEW_PLAN_COUNT))
    return planned > 0 ? planned : DEFAULT_REVIEW_PLAN_COUNT
  })
  const [firstSlot, setFirstSlot] = useState(() => defaultSlot(lessonStartedAt))
  const [saving, setSaving] = useState(false)
  const plan = { count, ...firstSlot }
  const valid = isValidReviewPlan(plan)
  const slots = rebuild ? rebuiltReviewSlots(rebuild.tasks, plan) : valid ? reviewPlanDates(plan.dueOn, count).map((dueOn, i) => ({ n: i + 1, dueOn, dueTime: i === 0 ? plan.dueTime : null })) : []
  const doneCount = rebuild?.tasks.filter((task) => task.doneAt !== null).length ?? 0
  const outsideCount = rebuild?.tasks.filter((task) => task.n > count && task.doneAt === null).length ?? 0

  async function confirm() {
    if (!slots.length || saving) return
    setSaving(true)
    try {
      await onConfirm(plan)
    } finally {
      setSaving(false)
    }
  }

  function close() {
    if (!saving) onCancel()
  }

  return (
    <Dialog title={rebuild ? '重新生成抗遗忘' : '安排抗遗忘复习'} onClose={close} wide={Boolean(rebuild)}>
      {rebuild && <p className="dialog-text">{rebuild.label}</p>}
      <p className="dialog-text">本节课学了 {wordCount} 个词，每次都会复习全部单词。</p>
      {rebuild && <p className="dialog-text">已完成的 {doneCount} 次保留原记录。{outsideCount > 0 && `超出所选范围的 ${outsideCount} 次保留原安排。`}</p>}
      <fieldset className="review-first-slot">
        <legend>{rebuild ? '首个未完成任务的安排' : '第一次复习'}</legend>
        <div className="slot-fields">
          <label>
            <span>日期</span>
            <input className="input" type="date" autoFocus required value={plan.dueOn} disabled={saving}
              onChange={(e) => setFirstSlot({ ...firstSlot, dueOn: e.target.value })} />
          </label>
          <label>
            <span>时间</span>
            <input className="input" type="time" required value={plan.dueTime} disabled={saving}
              onChange={(e) => setFirstSlot({ ...firstSlot, dueTime: e.target.value })} />
          </label>
        </div>
      </fieldset>
      <div className="review-plan-options" role="group" aria-label="复习次数">
        {REVIEW_PLAN_COUNTS.map((option) => (
          <button key={option} type="button" className={`slot-chip ${count === option ? 'is-on' : ''}`}
            aria-pressed={count === option} disabled={saving} onClick={() => setCount(option)}>
            {option} 次
          </button>
        ))}
      </div>
      {valid && (
        <div className="review-plan-preview" aria-live="polite">
          <strong>{rebuild ? '将重新安排' : '复习安排'}</strong>
          {slots.length === 0 ? <p>所选范围内的复习已全部完成，不需要重排。</p> : (
            <ol className="review-plan-dates">
              {slots.map(({ n, dueOn, dueTime }) => (
                <li key={n}>{rebuild && `第 ${n} 次：`}<time dateTime={dueTime ? `${dueOn}T${dueTime}` : dueOn}>{slotLabel({ dueOn, dueTime })}</time></li>
              ))}
            </ol>
          )}
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" disabled={saving} onClick={close}>返回</button>
        <button type="button" className="btn-pill btn-green" disabled={!slots.length || saving} onClick={confirm}>
          {saving ? '正在保存…' : rebuild ? '确认重新生成' : '生成抗遗忘并完成'}
        </button>
      </div>
    </Dialog>
  )
}
