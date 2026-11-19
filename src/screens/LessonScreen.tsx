import { useEffect, useState } from 'react'
import { STAGE_LABEL } from '../lesson/types'
import { nextLabel, totalGroups, type LessonState } from '../lesson/reducer'
import { segmentNumber } from '../lesson/flow'
import { useLesson } from '../lesson/useLesson'
import { stopVoice } from '../audio'
import { isBlankClick } from '../lib/blank-click'
import { Panel } from '../components/Panel'
import { Pretest } from '../stages/Pretest'
import { CardStage } from '../stages/CardStage'
import { Listening } from '../stages/Listening'
import { Eliminate } from '../stages/Eliminate'
import { Posttest } from '../stages/Posttest'
import { Summary } from '../stages/Summary'
import { defaultSlot, ReviewSlotDialog } from '../dialogs/ReviewSlotDialog'
import { lessonTotals } from '../lesson/reducer'
import type { ReviewSlot } from '../data/review'

type Props = {
  initial: LessonState
  studentName?: string
  pretestNotes?: Record<string, string>
  onExit: (state: LessonState) => void
  /** slot：老师选的抗遗忘日期时间；null = 这次不安排 */
  onFinish: (state: LessonState, slot: ReviewSlot | null) => void
  /** 预览页传 false，不写入 localStorage */
  persist?: boolean
}

function stageDetail(s: LessonState) {
  const groups = totalGroups(s)
  if (s.stage === 'eliminate') return `第 ${s.groupIndex + 1} 组 / 共 ${groups} 组`
  if (s.stage === 'segment-mix') return `第 ${segmentNumber(s.groupIndex)} 段`
  if (s.stage === 'all-mix' || s.stage === 'posttest') return `共 ${s.queue.length} 词`
  if (s.stage === 'pretest') return `${s.pretestWords.length} 词`
  return undefined
}

export function LessonScreen({ initial, studentName, pretestNotes, onExit, onFinish, persist = true }: Props) {
  const { state, dispatch } = useLesson(initial, persist)
  const [confirmCut, setConfirmCut] = useState(false)
  const [planDialog, setPlanDialog] = useState(false)

  useEffect(() => {
    stopVoice()
    setConfirmCut(false)
  }, [state.stage, state.groupIndex])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT')
      if (!typing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        dispatch({ type: 'undo' })
      }
      if (e.key === 'Escape') setConfirmCut(false)
    }
    const onClick = (e: MouseEvent) => {
      if (isBlankClick(e.target)) dispatch({ type: 'clear-selection' })
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('click', onClick)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('click', onClick)
    }
  }, [dispatch])

  const props = { state, dispatch, onCut: () => setConfirmCut(true) }

  return (
    <>
      <Panel
        lesson={state}
        label={STAGE_LABEL[state.stage]}
        detail={stageDetail(state)}
        studentName={studentName}
        onExit={() => onExit(state)}
        onUndo={() => dispatch({ type: 'undo' })}
      >
        {state.stage === 'pretest' && <Pretest {...props} notes={pretestNotes} />}
        {(state.stage === 'training' || state.stage === 'group-review') && <CardStage key={state.groupIndex} {...props} />}
        {state.stage === 'listening' && <Listening {...props} />}
        {(state.stage === 'eliminate' || state.stage === 'segment-mix' || state.stage === 'all-mix') && <Eliminate {...props} />}
        {state.stage === 'posttest' && <Posttest {...props} />}
        {state.stage === 'done' && <Summary state={state} onFinish={() => (lessonTotals(state).queue.length > 0 ? setPlanDialog(true) : onFinish(state, null))} onContinue={() => dispatch({ type: 'continue-lesson' })} />}
      </Panel>

      {planDialog && (
        <ReviewSlotDialog
          title="安排抗遗忘？"
          message={`这节课学了 ${lessonTotals(state).queue.length} 个词。选一个日期和时间，到时候复习这些词：`}
          initial={defaultSlot(state.startedAt)}
          confirmLabel="安排并完成"
          skipLabel="这次不安排"
          onCancel={() => setPlanDialog(false)}
          onConfirm={(slot) => { setPlanDialog(false); onFinish(state, slot) }}
          onSkip={() => { setPlanDialog(false); onFinish(state, null) }}
        />
      )}

      {confirmCut && (
        <div className="dialog-backdrop" onClick={() => setConfirmCut(false)}>
          <div className="dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p>结束「{STAGE_LABEL[state.stage]}」，进入「{nextLabel(state)}」？</p>
            <div className="dialog-actions">
              <button type="button" className="btn-pill btn-white" onClick={() => setConfirmCut(false)}>取消</button>
              <button type="button" className="btn-pill btn-green" autoFocus onClick={() => { setConfirmCut(false); dispatch({ type: 'next' }) }}>
                进入
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
