import { useEffect, useMemo, useState } from 'react'
import { Archive, CalendarDays, ChevronRight, Pencil, Search, Trash2, Volume2 } from 'lucide-react'
import { ActiveLessonBanner } from '../components/ActiveLessonBanner'
import { AppShell } from '../components/AppShell'
import { Dialog } from '../components/Dialog'
import { StageFooter } from '../components/StageFooter'
import type { DataAction } from '../data/actions'
import type { DataInfo } from '../data/api-client'
import { formatBytes, formatDate, formatDateTime, newId } from '../data/format'
import { dueReviews } from '../data/review'
import { useToday } from '../data/useToday'
import { statusesOf, wordbookProgress, wordbookUnits } from '../data/progress'
import type { AppData } from '../data/types'
import demo from '../demo/wordbook.json'
import { BackupDialog } from '../dialogs/BackupDialog'
import { ImportDialog, type ImportInput } from '../dialogs/ImportDialog'
import { NewStudentDialog } from '../dialogs/NewStudentDialog'
import { ReviewPlanDialog } from '../dialogs/ReviewPlanDialog'
import { ConfirmDialog, PromptDialog } from '../dialogs/TextDialogs'
import { WordbookDialog } from '../dialogs/WordbookDialog'
import type { LessonState } from '../lesson/reducer'
import type { Word } from '../lesson/types'
import { clearVoiceCache, playVoice, voiceCacheStats, type VoiceCacheStats } from '../audio'

export type HomeTab = 'students' | 'wordbooks'

type Props = {
  data: AppData
  info: DataInfo | null
  dispatch: (action: DataAction) => Promise<boolean>
  onToast?: (message: string) => void
  onReplaceAll: (data: AppData) => Promise<void>
  tab: HomeTab
  onTab: (tab: HomeTab) => void
  activeLesson: LessonState | null
  activeStudentName: string
  onOpenStudent: (id: string) => void
  onOpenAgenda: () => void
  onResume: () => void
  onDiscard: () => void
}

type Dialog =
  | { kind: 'new-student' }
  | { kind: 'import' }
  | { kind: 'backup' }
  | { kind: 'rename-book'; id: string; name: string }
  | { kind: 'browse-book'; id: string }
  | { kind: 'delete-book'; id: string }
  | { kind: 'review-lessons'; studentId: string; updatedLessonId?: string }
  | { kind: 'rebuild-review'; studentId: string; lessonId: string }

const DEMO_ID = demo.id

export function HomeScreen({ data, info, dispatch, onToast, onReplaceAll, tab, onTab, activeLesson, activeStudentName, onOpenStudent, onOpenAgenda, onResume, onDiscard }: Props) {
  const today = useToday()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [cache, setCache] = useState<VoiceCacheStats | null>(null)
  const [studentQuery, setStudentQuery] = useState('')
  const [onlyDue, setOnlyDue] = useState(false)

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase()
    return data.students.filter((student) => {
      if (onlyDue && dueReviews(data, student.id, today).length === 0) return false
      if (!q) return true
      return student.name.toLowerCase().includes(q)
        || (student.grade ?? '').toLowerCase().includes(q)
        || student.note.toLowerCase().includes(q)
    })
  }, [data, onlyDue, studentQuery, today])

  useEffect(() => {
    if (tab === 'wordbooks') void voiceCacheStats().then(setCache)
  }, [tab])

  const bookOf = (id: string | null) => data.wordbooks.find((b) => b.id === id)
  const demoLoaded = data.wordbooks.some((b) => b.id === DEMO_ID)

  function importWordbook(input: ImportInput) {
    dispatch(
      input.mode === 'new'
        ? { type: 'import-wordbook', mode: 'new', id: newId(), name: input.name, words: input.words, now: Date.now() }
        : { type: 'import-wordbook', mode: 'update', targetId: input.targetId, words: input.words, now: Date.now() },
    )
    onTab('wordbooks')
  }

  const footer =
    tab === 'students' ? (
      <StageFooter primary={{ label: '新建学生', onClick: () => setDialog({ kind: 'new-student' }) }} />
    ) : (
      <StageFooter
        secondary={!demoLoaded && (
          <button
            type="button"
            className="btn-pill btn-white"
            onClick={() => dispatch({ type: 'import-wordbook', mode: 'new', id: DEMO_ID, name: demo.name, words: demo.words as Word[], now: Date.now() })}
          >
            载入示例词库
          </button>
        )}
        primary={{ label: '导入词库', onClick: () => setDialog({ kind: 'import' }) }}
      />
    )

  const deleting = dialog?.kind === 'delete-book' ? bookOf(dialog.id) : undefined
  const browsing = dialog?.kind === 'browse-book' ? bookOf(dialog.id) : undefined
  const reviewStudent = dialog?.kind === 'review-lessons' || dialog?.kind === 'rebuild-review'
    ? data.students.find((s) => s.id === dialog.studentId) : undefined
  const reviewLessons = reviewStudent ? data.history.filter((r) => r.studentId === reviewStudent.id && r.studied.length > 0).sort((a, b) => b.startedAt - a.startedAt) : []
  const reviewLesson = dialog?.kind === 'rebuild-review' ? reviewLessons.find((r) => r.id === dialog.lessonId) : undefined
  const reviewTasks = data.reviews.filter((task) => task.studentId === reviewStudent?.id)

  return (
    <AppShell
      title="词课堂"
      tone="green"
      right={
        <>
          <button type="button" className="chip-btn" title="导出 / 导入备份，查看数据保存在哪里" onClick={() => setDialog({ kind: 'backup' })}>
            <Archive className="ico" strokeWidth={2.2} />
            备份
          </button>
          <button type="button" className="chip-btn" title="确认电脑的声音能正常播放" onClick={() => playVoice('hello')}>
            <Volume2 className="ico" strokeWidth={2.2} />
            测试发音
          </button>
        </>
      }
      footer={footer}
    >
      <div className="home-nav">
        <div className="segmented tabs" role="tablist">
          {([['students', '学生'], ['wordbooks', '词库']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-on' : ''} onClick={() => onTab(id)}>
              {label}
              <span className="num">{id === 'students' ? data.students.length : data.wordbooks.length}</span>
            </button>
          ))}
        </div>
        <button type="button" className="chip-btn home-agenda-btn" onClick={onOpenAgenda}>
          <CalendarDays className="ico" aria-hidden="true" />抗遗忘日程
        </button>
      </div>

      {activeLesson && <ActiveLessonBanner lesson={activeLesson} studentName={activeStudentName} onResume={onResume} onDiscard={onDiscard} />}

      {tab === 'students' && (
        <>
          {data.students.length === 0 && (
            <div className="empty">
              <p>还没有学生</p>
              <small>{data.wordbooks.length === 0 ? '先到「词库」导入一本词库，再回来新建学生。' : '点下面的「新建学生」开始。'}</small>
            </div>
          )}
          {data.students.length > 0 && (
            <div className="home-filter">
              <label className="home-search">
                <Search className="ico" aria-hidden="true" />
                <input
                  className="input"
                  type="search"
                  aria-label="搜索学生"
                  placeholder="搜索姓名、年级或备注"
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                />
              </label>
              <button type="button" className={`chip${onlyDue ? ' is-on' : ''}`} aria-pressed={onlyDue} onClick={() => setOnlyDue((v) => !v)}>
                只看今日待复习
              </button>
            </div>
          )}
          {data.students.length > 0 && filteredStudents.length === 0 && (
            <div className="empty">
              <p>没有符合条件的学生</p>
              <small>试试清空搜索词，或关闭「只看今日待复习」。</small>
            </div>
          )}
          {filteredStudents.map((student) => {
            const book = bookOf(student.wordbookId)
            const progress = book ? wordbookProgress(book, statusesOf(data, student.id, book.id)) : null
            const unfinished = activeLesson?.studentId === student.id
            const dueCount = dueReviews(data, student.id, today).length
            return (
              <div className="home-student-row" key={student.id}>
                <button type="button" className="s-row" onClick={() => onOpenStudent(student.id)}>
                  <span className="s-main">
                    <b className="s-name">{student.name}</b>
                    <span className="s-sub">
                      {book ? book.name : '还没有选词库'}
                      {student.note && ` · ${student.note}`}
                    </span>
                  </span>
                  {dueCount > 0 && <span className="tag">待复习 {dueCount}</span>}
                  {unfinished && <span className="tag">有没上完的课</span>}
                  {progress && (
                    <span className="s-progress num">
                      <span className="s-bar"><span style={{ width: `${progress.total ? (progress.passed / progress.total) * 100 : 0}%` }} /></span>
                      已过 <b>{progress.passed}</b> / {progress.total}
                    </span>
                  )}
                  <ChevronRight className="ico s-go" strokeWidth={2.4} />
                </button>
                <button type="button" className="chip-btn home-review-btn" aria-label={`抗遗忘：${student.name}`} onClick={() => setDialog({ kind: 'review-lessons', studentId: student.id })}>
                  <CalendarDays className="ico" aria-hidden="true" />抗遗忘
                </button>
              </div>
            )
          })}
        </>
      )}

      {tab === 'wordbooks' && (
        <>
          {data.wordbooks.length === 0 && (
            <div className="empty">
              <p>还没有词库</p>
              <small>导入你的 Excel / CSV 词表，或者先载入示例词库试一试。</small>
            </div>
          )}
          {data.wordbooks.map((book) => {
            const users = data.students.filter((s) => s.wordbookId === book.id).length
            return (
              <div key={book.id} className="s-row is-book">
                <button type="button" className="s-main wb-open-btn" title="查看和搜索词库词条" onClick={() => setDialog({ kind: 'browse-book', id: book.id })}>
                  <b className="s-name">{book.name}</b>
                  <span className="s-sub num">
                    {book.words.length} 个词条 · {wordbookUnits(book).length} 个单元 · {users} 个学生在用 · 导入于 {formatDate(book.importedAt)}
                  </span>
                </button>
                <button type="button" className="icon-btn" aria-label="重命名" title="重命名" onClick={() => setDialog({ kind: 'rename-book', id: book.id, name: book.name })}>
                  <Pencil className="ico" strokeWidth={2.2} />
                </button>
                <button type="button" className="icon-btn is-danger" aria-label="删除词库" title="删除词库" onClick={() => setDialog({ kind: 'delete-book', id: book.id })}>
                  <Trash2 className="ico" strokeWidth={2.2} />
                </button>
              </div>
            )
          })}
          {cache && (
            <p className="cache-line num">
              发音缓存 {formatBytes(cache.bytes)}（{cache.files} 个词，上限 {formatBytes(cache.capBytes)}）
              <button type="button" disabled={cache.files === 0} onClick={() => void clearVoiceCache().then(voiceCacheStats).then(setCache)}>清空</button>
            </p>
          )}
        </>
      )}

      {dialog?.kind === 'review-lessons' && reviewStudent && (
        <Dialog title={`${reviewStudent.name}的抗遗忘`} onClose={() => setDialog(null)} wide>
          {dialog.updatedLessonId && <p className="review-plan-saved" role="status">已更新这节课的抗遗忘安排。</p>}
          {reviewLessons.length === 0 ? <p className="dialog-text">还没有可安排复习的上课记录。</p> : (
            <>
              <p className="dialog-text">选择一节课，生成或重新安排这节课的抗遗忘复习。</p>
              <ul className="review-lesson-list">
                {reviewLessons.map((lesson) => {
                  const tasks = reviewTasks.filter((task) => task.lessonId === lesson.id)
                  const done = tasks.filter((task) => task.doneAt !== null).length
                  return (
                    <li key={lesson.id}>
                      <button type="button" className="review-lesson-option" onClick={() => setDialog({ kind: 'rebuild-review', studentId: reviewStudent.id, lessonId: lesson.id })}>
                        <span><b className="num">{formatDateTime(lesson.startedAt)}</b><small>{bookOf(lesson.wordbookId)?.name ?? '原词库已删除'} · {lesson.studied.length} 词</small></span>
                        <span className="review-lesson-status">{tasks.length ? `待复习 ${tasks.length - done} · 已完成 ${done}` : '尚未安排'}<ChevronRight className="ico" aria-hidden="true" /></span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          <div className="dialog-actions"><button type="button" className="btn-pill btn-white" onClick={() => setDialog(null)}>关闭</button></div>
        </Dialog>
      )}
      {reviewStudent && reviewLesson && (
        <ReviewPlanDialog
          key={reviewLesson.id}
          lessonStartedAt={reviewLesson.startedAt}
          wordCount={reviewLesson.studied.length}
          rebuild={{ label: `${reviewStudent.name} · ${formatDateTime(reviewLesson.startedAt)} 的课`, tasks: reviewTasks.filter((task) => task.lessonId === reviewLesson.id) }}
          onCancel={() => setDialog({ kind: 'review-lessons', studentId: reviewStudent.id })}
          onConfirm={async (plan) => {
            if (await dispatch({ type: 'rebuild-review-plan', studentId: reviewStudent.id, lessonId: reviewLesson.id, plan })) {
              setDialog({ kind: 'review-lessons', studentId: reviewStudent.id, updatedLessonId: reviewLesson.id })
            }
          }}
        />
      )}
      {dialog?.kind === 'new-student' && (
        <NewStudentDialog
          wordbooks={data.wordbooks}
          existingNames={data.students.map((s) => s.name)}
          onClose={() => setDialog(null)}
          onCreate={(input) => {
            const id = newId()
            dispatch({ type: 'add-student', id, ...input, now: Date.now() })
            onOpenStudent(id)
          }}
        />
      )}
      {dialog?.kind === 'backup' && <BackupDialog data={data} info={info} onReplaceAll={onReplaceAll} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'import' && <ImportDialog existing={data.wordbooks} onImport={importWordbook} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'rename-book' && (
        <PromptDialog title="重命名词库" initial={dialog.name} onSubmit={(name) => dispatch({ type: 'rename-wordbook', id: dialog.id, name })} onClose={() => setDialog(null)} />
      )}
      {browsing && <WordbookDialog book={browsing} dispatch={dispatch} onToast={onToast} onClose={() => setDialog(null)} />}
      {deleting && (
        <ConfirmDialog
          title={`删除词库「${deleting.name}」？`}
          message={`${data.students.filter((s) => s.wordbookId === deleting.id).length} 个正在用这本词库的学生会变成"还没有选词库"。学生的学习进度和上课记录会保留，以后重新导入同一份词表、再给他选上，进度还能接上。`}
          confirmLabel="删除词库"
          danger
          onConfirm={() => dispatch({ type: 'delete-wordbook', id: deleting.id })}
          onClose={() => setDialog(null)}
        />
      )}
    </AppShell>
  )
}
