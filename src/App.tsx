import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildPretestWords, statusesOf, UNMASTERED_NOTE } from './data/progress'
import type { Student } from './data/types'
import { useAppData } from './data/useAppData'
import { LoadingScreen, ServiceDownScreen, Toasts } from './components/StatusScreens'
import { LessonFeedbackDialog, ReviewFeedbackDialog } from './dialogs/FeedbackDialog'
import { ConfirmDialog } from './dialogs/TextDialogs'
import { createLesson, type LessonDuration, type LessonState } from './lesson/reducer'
import { loadActiveLesson, saveActiveLesson } from './lesson/useLesson'
import { PREVIEWS, previewName } from './preview'
import { HomeScreen, type HomeTab } from './screens/HomeScreen'
import { LessonScreen } from './screens/LessonScreen'
import { NotesProvider } from './notes/NotesContext'
import { ReviewAgendaScreen } from './screens/ReviewAgendaScreen'
import { ReviewScreen } from './screens/ReviewScreen'
import { StudentScreen } from './screens/StudentScreen'

type Route = { name: 'home' } | { name: 'student'; id: string } | { name: 'lesson' } | { name: 'agenda' } |
  { name: 'review'; taskId: string; from: 'agenda' | 'student' }

type Feedback = { kind: 'lesson'; lessonId: string } | { kind: 'review'; studentId: string; date: string }

type PendingStart = { student: Student; units: string[]; duration: LessonDuration }

/** 旧版本留下的试用课没有对应的学生，仍然能继续上，只是结束时不记录。 */
const LEGACY_NAME = '试用学生'
const NO_NOTES: Record<string, string> = {}

export default function Root() {
  const preview = previewName()
  if (preview) {
    return (
      <LessonScreen
        key={preview}
        initial={PREVIEWS[preview]!()}
        studentName="预览"
        persist={false}
        onExit={() => {}}
        onFinish={async () => true}
      />
    )
  }
  return <App />
}

function App() {
  const { status, data, info, notice, error, dispatch, replaceAll, dismissNotice, dismissError, retry } = useAppData()
  const [boot] = useState(() => loadActiveLesson())
  const [lesson, setLesson] = useState<LessonState | null>(boot)
  // 刷新页面或误关窗口后，有没上完的课就直接回到课堂
  const [route, setRoute] = useState<Route>(boot ? { name: 'lesson' } : { name: 'home' })
  const [tab, setTab] = useState<HomeTab>('students')
  const [agendaQuery, setAgendaQuery] = useState('')
  const [agendaScroll, setAgendaScroll] = useState(0)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [pending, setPending] = useState<PendingStart | null>(null)
  const [flashNotice, setFlashNotice] = useState<string | null>(null)
  const flashTimer = useRef<number | null>(null)
  const showToast = useCallback((message: string) => {
    setFlashNotice(message)
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => {
      flashTimer.current = null
      setFlashNotice(null)
    }, 2200)
  }, [])
  useEffect(() => () => {
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
  }, [])

  const studentName = (id: string) => data.students.find((s) => s.id === id)?.name ?? LEGACY_NAME
  const activeStudentName = lesson ? studentName(lesson.studentId) : ''

  // 学前检测里"上次未掌握"的标注：进度在课堂结束时才写入，上课期间不变，所以随时按当前数据算就行
  const pretestNotes = useMemo(() => {
    if (!lesson) return undefined
    const statuses = statusesOf(data, lesson.studentId, lesson.wordbookId)
    return Object.fromEntries(lesson.pretestWords.filter((w) => statuses[w.id] === 'unmastered').map((w) => [w.id, UNMASTERED_NOTE]))
  }, [data, lesson])

  const notesOf = (studentId: string, wordbookId: string) => data.notes[`${studentId}:${wordbookId}`] ?? NO_NOTES

  const backTo = (studentId: string): Route => (data.students.some((s) => s.id === studentId) ? { name: 'student', id: studentId } : { name: 'home' })

  function begin({ student, units, duration }: PendingStart) {
    const book = data.wordbooks.find((b) => b.id === student.wordbookId)
    if (!book) return
    const built = buildPretestWords(book, statusesOf(data, student.id, book.id), units)
    if (built.words.length === 0) return
    const now = Date.now()
    const next = createLesson({ id: `L${now}`, studentId: student.id, wordbookId: book.id, pretestWords: built.words, durationMinutes: duration, now })
    saveActiveLesson(next)
    setLesson(next)
    setRoute({ name: 'lesson' })
    dispatch({ type: 'set-duration', minutes: duration })
  }

  // 同一时间只保留一节没上完的课；开新课前要先确认放弃旧的
  const requestStart = (request: PendingStart) => (lesson ? setPending(request) : begin(request))

  function discard() {
    saveActiveLesson(null)
    setLesson(null)
  }

  const resume = () => setRoute({ name: 'lesson' })

  // 启动时读不到数据，不让进来：上完课没地方保存，比不能上课更糟
  if (status === 'loading') return <LoadingScreen />
  if (status === 'unavailable') return <ServiceDownScreen error={error} onRetry={() => void retry()} />

  const toasts = (
    <Toasts
      notice={notice ?? flashNotice}
      error={error}
      onDismissNotice={() => {
        if (notice) dismissNotice()
        setFlashNotice(null)
      }}
      onDismissError={dismissError}
    />
  )

  const record = feedback?.kind === 'lesson' ? data.history.find((item) => item.id === feedback.lessonId) : undefined
  const feedbackStudentId = feedback?.kind === 'review' ? feedback.studentId : record?.studentId
  const feedbackStudent = data.students.find((item) => item.id === feedbackStudentId)
  const closeFeedback = () => setFeedback(null)
  const feedbackDialog = feedbackStudent && (record
    ? <LessonFeedbackDialog key={record.id} data={data} student={feedbackStudent} lesson={record} dispatch={dispatch} onClose={closeFeedback} />
    : feedback?.kind === 'review' && <ReviewFeedbackDialog key={`${feedback.studentId}/${feedback.date}`} data={data} student={feedbackStudent} date={feedback.date} dispatch={dispatch} onClose={closeFeedback} />)

  if (route.name === 'lesson' && lesson) {
    return (
      <>
        {toasts}
      <NotesProvider studentId={lesson.studentId} wordbookId={lesson.wordbookId} notes={notesOf(lesson.studentId, lesson.wordbookId)} dispatch={dispatch}>
      <LessonScreen
        key={lesson.id}
        initial={lesson}
        studentName={activeStudentName}
        pretestNotes={pretestNotes}
        onExit={(state) => {
          saveActiveLesson(state)
          setLesson(state)
          setRoute(backTo(state.studentId))
        }}
        onFinish={async (state, reviewPlan) => {
          // 服务端确认保存成功后才清掉课堂现场，失败时可以重试结课。
          if (!(await dispatch({ type: 'finish-lesson', lesson: state, reviewPlan }))) return false
          discard()
          setFeedback({ kind: 'lesson', lessonId: state.id })
          setRoute(backTo(state.studentId))
          return true
        }}
      />
      </NotesProvider>
      </>
    )
  }

  if (route.name === 'review') {
    const task = data.reviews.find((t) => t.id === route.taskId)
    if (task) {
      return (
        <>
          {toasts}
          <NotesProvider studentId={task.studentId} wordbookId={task.wordbookId} notes={notesOf(task.studentId, task.wordbookId)} dispatch={dispatch}>
            <ReviewScreen key={task.id} data={data} task={task} dispatch={dispatch} onExit={() => setRoute(route.from === 'agenda' ? { name: 'agenda' } : backTo(task.studentId))}
              onFinish={(date) => {
                setRoute(route.from === 'agenda' ? { name: 'agenda' } : backTo(task.studentId))
                setFeedback({ kind: 'review', studentId: task.studentId, date })
              }} />
          </NotesProvider>
        </>
      )
    }
  }

  if (route.name === 'agenda' || (route.name === 'review' && route.from === 'agenda')) {
    return (
      <>
        {toasts}
        {feedbackDialog}
        <ReviewAgendaScreen
          data={data}
          dispatch={dispatch}
          query={agendaQuery}
          onQuery={setAgendaQuery}
          scrollTop={agendaScroll}
          onFeedback={(studentId, date) => setFeedback({ kind: 'review', studentId, date })}
          onToast={showToast}
          onBack={() => setRoute({ name: 'home' })}
          onReview={(taskId, scrollTop) => {
            setAgendaScroll(scrollTop)
            setRoute({ name: 'review', taskId, from: 'agenda' })
          }}
        />
      </>
    )
  }

  const student = route.name === 'student' ? data.students.find((s) => s.id === route.id) : undefined

  return (
    <>
      {toasts}
      {feedbackDialog}
      {route.name === 'student' ? (
        <StudentScreen
          data={data}
          dispatch={dispatch}
          studentId={route.id}
          activeLesson={lesson}
          activeStudentName={activeStudentName}
          onBack={() => setRoute({ name: 'home' })}
          onStart={(options) => student && requestStart({ student, ...options })}
          onResume={resume}
          onDiscard={discard}
          onLessonFeedback={(lessonId) => setFeedback({ kind: 'lesson', lessonId })}
          onReviewFeedback={(date) => setFeedback({ kind: 'review', studentId: route.id, date })}
          onToast={showToast}
          onReview={(taskId) => setRoute({ name: 'review', taskId, from: 'student' })}
        />
      ) : (
        <HomeScreen
          data={data}
          info={info}
          dispatch={dispatch}
          onToast={showToast}
          onReplaceAll={replaceAll}
          tab={tab}
          onTab={setTab}
          activeLesson={lesson}
          activeStudentName={activeStudentName}
          onOpenStudent={(id) => setRoute({ name: 'student', id })}
          onOpenAgenda={() => {
            setAgendaQuery('')
            setAgendaScroll(0)
            setRoute({ name: 'agenda' })
          }}
          onResume={resume}
          onDiscard={discard}
        />
      )}
      {pending && (
        <ConfirmDialog
          title="放弃没上完的课，开始新课？"
          message={`「${activeStudentName}」有一节课还没上完。开始新课会放弃它，那节课到目前为止不会记录任何进度。`}
          confirmLabel="放弃并开始新课"
          danger
          onConfirm={() => {
            discard()
            begin(pending)
          }}
          onClose={() => setPending(null)}
        />
      )}
    </>
  )
}
