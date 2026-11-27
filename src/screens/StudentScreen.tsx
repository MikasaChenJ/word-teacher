import { useMemo, useState } from 'react'
import { BookOpen, Search, Trash2, Volume2 } from 'lucide-react'
import { playVoice } from '../audio'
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
  onToast?: (message: string) => void
}

const NO_NOTES: Record<string, string> = {}
const HISTORY_LIMIT = 30
const HISTORY_PREVIEW = 3

type ProgressBucket = 'passed' | 'unmastered' | 'untouched' | 'all'

export function StudentScreen({ data, dispatch, studentId, activeLesson, activeStudentName, onBack, onStart, onResume, onDiscard, onReview, onLessonFeedback, onReviewFeedback, onToast }: Props) {
  const student = data.students.find((s) => s.id === studentId)
  const [duration, setDuration] = useState<LessonDuration>(data.prefs.lastDuration)
  const [units, setUnits] = useState<string[]>([])
  const [name, setName] = useState(student?.name ?? '')
  const [confirm, setConfirm] = useState<'delete-student' | 'discard' | null>(null)
  const [showAllHistory, setShowAllHistory] = useState(false)
  const [progressBucket, setProgressBucket] = useState<ProgressBucket | null>(null)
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
    if (next && next !== student.name) {
      dispatch({ type: 'update-student', id: student.id, patch: { name: next } })
      onToast?.('已保存')
    } else setName(student.name)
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
          <h3>学习进度 <small>{book.name}（点下方数字可查看词表）</small></h3>
          <div className="big-bar" aria-label={`已过 ${progress.passed}，待巩固 ${progress.unmastered}，没学过 ${progress.untouched}`}>
            <span className="is-pass" style={{ width: `${(progress.passed / Math.max(progress.total, 1)) * 100}%` }} />
            <span className="is-weak" style={{ width: `${(progress.unmastered / Math.max(progress.total, 1)) * 100}%` }} />
          </div>
          <div className="stats num">
            {([
              ['passed', progress.passed, '已过（会 / 已掌握）', 't-green'],
              ['unmastered', progress.unmastered, '待巩固（没掌握）', 't-amber'],
              ['untouched', progress.untouched, '还没学', ''],
              ['all', progress.total, '词库总数', ''],
            ] as const).map(([bucket, count, label, tone]) => (
              <button
                key={bucket}
                type="button"
                className={`stat-btn${progressBucket === bucket ? ' is-open' : ''}`}
                aria-expanded={progressBucket === bucket}
                onClick={() => setProgressBucket((cur) => (cur === bucket ? null : bucket))}
              >
                <b className={tone || undefined}>{count}</b>
                <span>{label}</span>
              </button>
            ))}
          </div>
          {progressBucket && <ProgressWords words={book.words} statuses={statuses} bucket={progressBucket} onClose={() => setProgressBucket(null)} />}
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
          <select className="input" value={student.wordbookId ?? ''} onChange={(e) => { setUnits([]); setProgressBucket(null); dispatch({ type: 'update-student', id: student.id, patch: { wordbookId: e.target.value || null } }); onToast?.('已保存') }}>
            <option value="">还没选</option>
            {data.wordbooks.map((b) => <option key={b.id} value={b.id}>{b.name}（{b.words.length} 词）</option>)}
          </select>
        </label>
        <label className="field-row"><span>年级</span>
          <input className="input" defaultValue={student.grade ?? ''} maxLength={PROFILE_MAX} placeholder="可不填，比如高二" onBlur={(e) => { if (e.target.value.trim() !== (student.grade ?? '')) { dispatch({ type: 'update-student', id: student.id, patch: { grade: e.target.value } }); onToast?.('已保存') } }} />
        </label>
        <label className="field-row"><span>代课老师</span>
          <input className="input" defaultValue={student.teacher ?? ''} maxLength={PROFILE_MAX} placeholder="可不填，导出评价和反馈时用" onBlur={(e) => { if (e.target.value.trim() !== (student.teacher ?? '')) { dispatch({ type: 'update-student', id: student.id, patch: { teacher: e.target.value } }); onToast?.('已保存') } }} />
        </label>
        <label className="field-row"><span>备注</span>
          <input className="input" defaultValue={student.note} placeholder="可不填" onBlur={(e) => { if (e.target.value.trim() !== student.note) { dispatch({ type: 'update-student', id: student.id, patch: { note: e.target.value } }); onToast?.('已保存') } }} />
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


/** 点击学习进度统计项展开对应状态的词表，支持搜索、发音和打开详细释义/笔记。 */
function ProgressWords({ words, statuses, bucket, onClose }: {
  words: AppData['wordbooks'][number]['words']
  statuses: Record<string, string>
  bucket: ProgressBucket
  onClose: () => void
}) {
  const ctx = useNotes()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(50)
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return words.filter((w) => {
      const s = statuses[w.id]
      if (bucket === 'passed' && s !== 'known' && s !== 'learned') return false
      if (bucket === 'unmastered' && s !== 'unmastered') return false
      if (bucket === 'untouched' && s !== undefined) return false
      if (!q) return true
      return w.word.toLowerCase().includes(q) || w.meaning.toLowerCase().includes(q)
    })
  }, [bucket, query, statuses, words])

  return (
    <div className="progress-words">
      <div className="progress-words-bar">
        <label className="wb-search">
          <Search className="ico" aria-hidden="true" />
          <input className="input" type="search" aria-label="筛选进度词表" placeholder="搜索英文或中文" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(50) }} />
        </label>
        <button type="button" className="text-link" onClick={onClose}>收起词表</button>
      </div>
      {list.length === 0 ? (
        <p className="card-text muted">这一类里没有单词。</p>
      ) : (
        <>
          <ul className="progress-words-list">
            {list.slice(0, limit).map((w) => (
              <li key={w.id}>
                <button type="button" className="wb-play" aria-label={`播放 ${w.word}`} title="播放发音" onClick={() => playVoice(w.word)}>
                  <Volume2 className="ico" strokeWidth={2.2} />
                </button>
                <b lang="en">{w.word}</b>
                <span className="muted">{w.pos ? `${w.pos} ` : ''}{w.meaning}</span>
                {ctx && (
                  <button type="button" className="wb-play" aria-label={`查看 ${w.word} 详细释义与笔记`} title="详细释义 / 笔记" onClick={() => ctx.open(w, 'dict')}>
                    <BookOpen className="ico" strokeWidth={2.1} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {list.length > limit && (
            <button type="button" className="text-link" onClick={() => setLimit((n) => n + 50)}>
              再显示 {Math.min(50, list.length - limit)} 个词
            </button>
          )}
        </>
      )}
    </div>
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
