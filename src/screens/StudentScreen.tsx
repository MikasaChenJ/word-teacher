import { useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { ActiveLessonBanner } from '../components/ActiveLessonBanner'
import { AppShell } from '../components/AppShell'
import type { DataAction } from '../data/actions'
import { formatDateTime } from '../data/format'
import { ExportDialog } from '../dialogs/ExportDialog'
import { defaultSlot, localDate } from '../data/review'
import { NotesProvider, useNotes } from '../notes/NotesContext'
import { PROFILE_MAX, type LessonRecord } from '../data/types'
import { ReviewNext, ReviewTable } from '../components/ReviewSchedule'
import type { ReviewTask } from '../data/types'
import { ReviewSlotDialog } from '../dialogs/ReviewSlotDialog'
import { useToday } from '../data/useToday'
import { buildPretestWords, statusesOf, wordbookProgress, wordbookUnits } from '../data/progress'
import type { AppData } from '../data/types'
import { ConfirmDialog } from '../dialogs/TextDialogs'
import type { LessonDuration, LessonState } from '../lesson/reducer'
import { STAGE_LABEL } from '../lesson/types'

type Props = {
  data: AppData
  dispatch: (action: DataAction) => void
  studentId: string
  activeLesson: LessonState | null
  activeStudentName: string
  onBack: () => void
  onStart: (options: { units: string[]; duration: LessonDuration }) => void
  onResume: () => void
  onDiscard: () => void
  onReview: (taskId: string) => void
  onLessonFeedback: (lessonId: string) => void
  onReviewFeedback: (date: string) => void
}

const NO_NOTES: Record<string, string> = {}
const HISTORY_LIMIT = 30
const HISTORY_PREVIEW = 3

export function StudentScreen({ data, dispatch, studentId, activeLesson, activeStudentName, onBack, onStart, onResume, onDiscard, onReview, onLessonFeedback, onReviewFeedback }: Props) {
  const student = data.students.find((s) => s.id === studentId)
  const [duration, setDuration] = useState<LessonDuration>(data.prefs.lastDuration)
  const [units, setUnits] = useState<string[]>([])
  const [name, setName] = useState(student?.name ?? '')
  const [confirm, setConfirm] = useState<'delete-student' | 'discard' | null>(null)
  const [showAllHistory, setShowAllHistory] = useState(false)
  // 抗遗忘的日期时间弹窗：给一节课新安排一次，或者改某一次的时间
  const [slotDialog, setSlotDialog] = useState<{ kind: 'new'; lessonId: string } | { kind: 'edit'; task: ReviewTask } | null>(null)
  const [exportRecord, setExportRecord] = useState<LessonRecord | null>(null)
  const [cancelTask, setCancelTask] = useState<ReviewTask | null>(null)

  const book = data.wordbooks.find((b) => b.id === student?.wordbookId)
  const statuses = useMemo(() => (student && book ? statusesOf(data, student.id, book.id) : {}), [data, student, book])
  const bookUnits = useMemo(() => (book ? wordbookUnits(book) : []), [book])
  const built = useMemo(() => (book ? buildPretestWords(book, statuses, units) : null), [book, statuses, units])
  const progress = book ? wordbookProgress(book, statuses) : null
  const history = useMemo(() => data.history.filter((r) => r.studentId === studentId).sort((a, b) => b.endedAt - a.endedAt), [data.history, studentId])

  const today = useToday()
  const reviews = useMemo(
    () => data.reviews.filter((t) => t.studentId === studentId).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.n - b.n),
    [data.reviews, studentId],
  )
  const hasReviews = (lessonId: string) => data.reviews.some((t) => t.lessonId === lessonId)

  if (!student) {
    return (
      <AppShell title="学生" onBack={onBack}>
        <div className="empty"><p>找不到这个学生</p><small>可能已经在另一个窗口里被删除了。</small></div>
      </AppShell>
    )
  }

  const mine = activeLesson?.studentId === student.id ? activeLesson : null
  const others = activeLesson && !mine ? activeLesson : null
  const bookName = (id: string) => data.wordbooks.find((b) => b.id === id)?.name ?? '已删除的词库'

  function commitName() {
    const next = name.trim()
    if (!student) return
    if (next && next !== student.name) dispatch({ type: 'update-student', id: student.id, patch: { name: next } })
    else setName(student.name)
  }

  const toggleUnit = (u: string) => setUnits((cur) => (cur.includes(u) ? cur.filter((x) => x !== u) : [...cur, u]))

  const noteKey = `${student.id}:${student.wordbookId ?? ''}`
  const bookNotes = data.notes[noteKey] ?? NO_NOTES

  return (
    <NotesProvider studentId={student.id} wordbookId={student.wordbookId} notes={bookNotes} dispatch={dispatch}>
    <AppShell title={student.name} tone="green" onBack={onBack}>
      {others && <ActiveLessonBanner lesson={others} studentName={activeStudentName} onResume={onResume} onDiscard={onDiscard} />}

      <div className={`student-top ${reviews.length > 0 ? 'has-review' : ''}`}>
      <section className="card">
        {mine ? (
          <>
            <h3>这节课还没上完</h3>
            <p className="card-text">{STAGE_LABEL[mine.stage]} · {formatDateTime(mine.startedAt)} 开始 · 共 {mine.queue.length || mine.pretestWords.length} 词</p>
            <div className="card-actions">
              <button type="button" className="btn-pill btn-green" onClick={onResume}>继续上课</button>
              <button type="button" className="btn-pill btn-white" onClick={() => setConfirm('discard')}>放弃这节课</button>
            </div>
          </>
        ) : !book || !built || !progress ? (
          <>
            <h3>开始上课</h3>
            <p className="card-text">先给这个学生选一本词库（在下面的「学生设置」里）。{data.wordbooks.length === 0 && '还没有词库的话，先回到首页的「词库」导入一本。'}</p>
          </>
        ) : (
          <>
            <h3>开始上课</h3>
            <div className="card-line">
              <span className="field-label">课程时长</span>
              <div className="segmented" role="radiogroup">
                {([30, 60] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={duration === m} className={duration === m ? 'is-on' : ''} onClick={() => setDuration(m)}>
                    {m === 30 ? '30 分钟' : '1 小时'}
                  </button>
                ))}
              </div>
            </div>
            {bookUnits.length > 1 && (
              <div className="card-line is-top">
                <span className="field-label">学哪些单元</span>
                <div className="chips">
                  <button type="button" className={`chip ${units.length === 0 ? 'is-on' : ''}`} onClick={() => setUnits([])}>全部</button>
                  {bookUnits.map((u) => (
                    <button key={u} type="button" className={`chip num ${units.includes(u) ? 'is-on' : ''}`} onClick={() => toggleUnit(u)}>{u}</button>
                  ))}
                </div>
              </div>
            )}
            <p className="card-text num">
              {built.words.length === 0
                ? '这本词库里该学的词都学完了（或者选的单元里没有新词了）。'
                : `学前检测会出 ${built.words.length} 个词${built.unmasteredCount > 0 ? `，其中 ${built.unmasteredCount} 个是上次没掌握的，排在最前面` : ''}。`}
            </p>
            <div className="card-actions">
              <button type="button" className="btn-pill btn-green" disabled={built.words.length === 0} onClick={() => onStart({ units, duration })}>开始上课
              </button>
            </div>
          </>
        )}
      </section>
      {reviews.length > 0 && (
        <section className="card">
          <h3>下一次复习</h3>
          <ReviewNext tasks={reviews} history={history} today={today} onStart={onReview} />
        </section>
      )}
      </div>

      {reviews.length > 0 && (
        <section className="card">
          <h3>抗遗忘课程表</h3>
          <button type="button" className="text-link" onClick={() => onReviewFeedback(today)}>复习反馈</button>
          <ReviewTable
            tasks={reviews}
            history={history}
            today={today}
            onStart={onReview}
            onSchedule={(lessonId) => setSlotDialog({ kind: 'new', lessonId })}
            onReschedule={(task) => setSlotDialog({ kind: 'edit', task })}
            onDelete={setCancelTask}
          />
        </section>
      )}

      {progress && book && (
        <section className="card">
          <h3>学习进度 <small>{book.name}</small></h3>
          <div className="big-bar" aria-label={`已过 ${progress.passed}，待巩固 ${progress.unmastered}，没学过 ${progress.untouched}`}>
            <span className="is-pass" style={{ width: `${(progress.passed / Math.max(progress.total, 1)) * 100}%` }} />
            <span className="is-weak" style={{ width: `${(progress.unmastered / Math.max(progress.total, 1)) * 100}%` }} />
          </div>
          <div className="stats num">
            <div><b className="t-green">{progress.passed}</b><span>已过（会 / 已掌握）</span></div>
            <div><b className="t-amber">{progress.unmastered}</b><span>待巩固（没掌握）</span></div>
            <div><b>{progress.untouched}</b><span>还没学</span></div>
            <div><b>{progress.total}</b><span>词库总数</span></div>
          </div>
        </section>
      )}

      <section className="card">
        <h3>上课记录</h3>
        {history.length === 0 ? (
          <p className="card-text muted">还没有上过课。</p>
        ) : (
          <ul className="history">
            {history.slice(0, showAllHistory ? HISTORY_LIMIT : HISTORY_PREVIEW).map((r) => (
              <li key={r.id}>
                <span className="num">{formatDateTime(r.startedAt)}</span>
                <span>学 <b className="num">{r.studied.length}</b> 词，掌握 <b className="num t-green">{r.mastered.length}</b>{r.unmastered.length > 0 && <>，没掌握 <b className="num t-amber">{r.unmastered.length}</b></>}</span>
                <button type="button" className="btn-pill btn-white row-gen" onClick={() => onLessonFeedback(r.id)}>课程评价</button>
                {r.studied.length > 0 && !hasReviews(r.id) && (
                  <button type="button" className="btn-pill btn-white row-gen" onClick={() => setSlotDialog({ kind: 'new', lessonId: r.id })}>安排抗遗忘</button>
                )}
                {r.studied.length > 0 && data.wordbooks.some((b) => b.id === r.wordbookId) && (
                  <button type="button" className="btn-pill btn-white row-gen" onClick={() => setExportRecord(r)}>导出练习单</button>
                )}
                <span className="muted num">会 {r.known.length} · 用时 {Math.max(1, Math.round((r.endedAt - r.startedAt) / 60000))} 分钟 · {bookName(r.wordbookId)}</span>
              </li>
            ))}
          </ul>
        )}
        {history.length > HISTORY_PREVIEW && (
          <button type="button" className="text-link" onClick={() => setShowAllHistory((v) => !v)}>
            {showAllHistory ? '收起' : `查看全部 ${history.length} 次`}
          </button>
        )}
        {showAllHistory && history.length > HISTORY_LIMIT && <p className="card-text muted">只显示最近 {HISTORY_LIMIT} 次。</p>}
      </section>

      {book && Object.keys(bookNotes).length > 0 && (
        <section className="card">
          <h3>笔记 <small>{book.name} · {Object.keys(bookNotes).length} 条</small></h3>
          <NotesList words={book.words} notes={bookNotes} />
        </section>
      )}

      <section className="card">
        <h3>学生设置</h3>
        <label className="field-row"><span>姓名</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
        </label>
        <label className="field-row"><span>词库</span>
          <select className="input" value={student.wordbookId ?? ''} onChange={(e) => { setUnits([]); dispatch({ type: 'update-student', id: student.id, patch: { wordbookId: e.target.value || null } }) }}>
            <option value="">还没选</option>
            {data.wordbooks.map((b) => <option key={b.id} value={b.id}>{b.name}（{b.words.length} 词）</option>)}
          </select>
        </label>
        <label className="field-row"><span>年级</span>
          <input className="input" defaultValue={student.grade ?? ''} maxLength={PROFILE_MAX} placeholder="可不填，比如高二" onBlur={(e) => e.target.value.trim() !== (student.grade ?? '') && dispatch({ type: 'update-student', id: student.id, patch: { grade: e.target.value } })} />
        </label>
        <label className="field-row"><span>代课老师</span>
          <input className="input" defaultValue={student.teacher ?? ''} maxLength={PROFILE_MAX} placeholder="可不填，导出评价和反馈时用" onBlur={(e) => e.target.value.trim() !== (student.teacher ?? '') && dispatch({ type: 'update-student', id: student.id, patch: { teacher: e.target.value } })} />
        </label>
        <label className="field-row"><span>备注</span>
          <input className="input" defaultValue={student.note} placeholder="可不填" onBlur={(e) => e.target.value.trim() !== student.note && dispatch({ type: 'update-student', id: student.id, patch: { note: e.target.value } })} />
        </label>
        <p className="card-text muted">换词库不会丢进度：这个学生在每本词库里的进度是分开记的，换回来还在。</p>
        <button type="button" className="text-danger" onClick={() => setConfirm('delete-student')}><Trash2 className="ico" strokeWidth={2.2} />删除这个学生</button>
      </section>

      {slotDialog && (
        <ReviewSlotDialog
          title={slotDialog.kind === 'new' ? '安排抗遗忘' : '改抗遗忘的时间'}
          message={slotDialog.kind === 'new' ? '选一个日期和时间，到时候复习这节课学过的词：' : '改成别的日期和时间：'}
          initial={slotDialog.kind === 'new' ? defaultSlot(history.find((r) => r.id === slotDialog.lessonId)?.startedAt ?? Date.now()) : { dueOn: slotDialog.task.dueOn, dueTime: slotDialog.task.dueTime }}
          confirmLabel={slotDialog.kind === 'new' ? '安排' : '保存'}
          onCancel={() => setSlotDialog(null)}
          onConfirm={(slot) => {
            if (slotDialog.kind === 'new') dispatch({ type: 'schedule-review', lessonId: slotDialog.lessonId, ...slot })
            else dispatch({ type: 'reschedule-review', taskId: slotDialog.task.id, ...slot })
            setSlotDialog(null)
          }}
        />
      )}
      {exportRecord && (
        <ExportDialog
          student={student.name}
          date={localDate(exportRecord.startedAt)}
          record={exportRecord}
          words={data.wordbooks.find((b) => b.id === exportRecord.wordbookId)?.words ?? []}
          notes={data.notes[`${student.id}:${exportRecord.wordbookId}`] ?? NO_NOTES}
          onClose={() => setExportRecord(null)}
        />
      )}
      {cancelTask && (
        <ConfirmDialog
          title="取消这次抗遗忘？"
          message="这次安排会被删除，这节课的词不再提醒复习。以后还可以重新安排。"
          confirmLabel="取消安排"
          danger
          onConfirm={() => dispatch({ type: 'delete-review', taskId: cancelTask.id })}
          onClose={() => setCancelTask(null)}
        />
      )}
      {confirm === 'delete-student' && (
        <ConfirmDialog
          title={`删除学生「${student.name}」？`}
          message="他在所有词库里的学习进度和上课记录都会一起删除，无法恢复。"
          confirmLabel="删除学生"
          danger
          onConfirm={() => { dispatch({ type: 'delete-student', id: student.id }); onBack() }}
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm === 'discard' && (
        <ConfirmDialog
          title="放弃这节课？"
          message="这节课到目前为止的内容不会记录任何学习进度，这些词下次还会照常出现。"
          confirmLabel="放弃这节课"
          danger
          onConfirm={onDiscard}
          onClose={() => setConfirm(null)}
        />
      )}
    </AppShell>
    </NotesProvider>
  )
}


/** 这个学生写过的笔记，点一条打开笔记面板修改。 */
function NotesList({ words, notes }: { words: AppData['wordbooks'][number]['words']; notes: Record<string, string> }) {
  const ctx = useNotes()
  const rows = words.filter((w) => notes[w.id])
  return (
    <ul className="note-list">
      {rows.map((w) => (
        <li key={w.id}>
          <button type="button" onClick={() => ctx?.open(w)}>
            <b>{w.word}</b>
            <span className="muted">{w.pos ? `${w.pos} ` : ''}{w.meaning}</span>
            <span className="note-text">{notes[w.id]}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
