import { useState } from 'react'
import { ConfirmDialog } from '../dialogs/TextDialogs'
import { formatDateTime } from '../data/format'
import type { LessonState } from '../lesson/reducer'
import { STAGE_LABEL } from '../lesson/types'

type Props = {
  lesson: LessonState
  studentName: string
  /** 在学生详情页里，这条提示已经变成了"继续上课"卡片，不用再显示 */
  onResume: () => void
  onDiscard: () => void
}

/** 有一节没上完的课：可以继续，也可以放弃（放弃不记录任何进度）。 */
export function ActiveLessonBanner({ lesson, studentName, onResume, onDiscard }: Props) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="banner" role="status">
      <span className="banner-text">
        有一节没上完的课：<b>{studentName}</b> · {STAGE_LABEL[lesson.stage]} · {formatDateTime(lesson.startedAt)} 开始
      </span>
      <button type="button" className="banner-btn is-main" onClick={onResume}>继续</button>
      <button type="button" className="banner-btn" onClick={() => setConfirming(true)}>放弃</button>
      {confirming && (
        <ConfirmDialog
          title="放弃这节课？"
          message={`「${studentName}」这节课到目前为止的内容不会记录任何学习进度，这些词下次还会照常出现。`}
          confirmLabel="放弃这节课"
          danger
          onConfirm={onDiscard}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  )
}
