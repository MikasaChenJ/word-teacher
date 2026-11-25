import { useId, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, CalendarDays, Copy, ListChecks, MessageSquare, Mic } from 'lucide-react'
import { Dialog } from '../components/Dialog'
import { isLocalDate, type DataAction } from '../data/actions'
import { lessonReport, reviewReport, type FeedbackReport, type ReportSection } from '../data/reports'
import { copyReportPng } from '../export/report-png'
import { COMMENT_MAX, type AppData, type LessonRecord, type Student } from '../data/types'

const commentPresets = {
  '课堂表现': ['上课认真', '回答积极', '声音洪亮', '专注度高'],
  '学习成果': ['掌握扎实', '记忆有进步', '复习完成得很好'],
  '课后建议': ['加强发音练习', '巩固易错单词', '复习时多读几遍'],
}

type PresetCategory = keyof typeof commentPresets
const categories = Object.keys(commentPresets) as PresetCategory[]

type Shared = {
  data: AppData
  student: Student
  dispatch: (action: DataAction) => Promise<boolean>
  onClose: () => void
}

function ReportWords({ sections }: { sections: ReportSection['wordGroups'] }) {
  return sections?.map(({ label, words }, group) => (
    <div className={`feedback-word-group${label?.includes('遗忘的单词') ? ' is-forgotten' : ''}`} key={group}>
      {label && <h4>{label}<span className="num">{words.length} 词</span></h4>}
      <ul className="feedback-word-list" aria-label={label ?? '英中词表'}>
        {words.map(({ english, meaning }, row) => (
          <li key={row}><b lang="en">{english}</b><span>{meaning}</span></li>
        ))}
      </ul>
    </div>
  ))
}

function ReviewFeedbackPreview({ report, comment }: { report: FeedbackReport; comment: ReactNode }) {
  const anchors = useId()
  const records = report.sections.filter((section) => section.review)
  const pronunciation = report.sections.filter((section) => section.pronunciation && section.wordGroups?.length)
  const links = [
    { target: 'records', label: '复习明细', Icon: ListChecks },
    { target: 'pronunciation', label: '发音待加强', Icon: Mic },
    { target: 'comment', label: '老师点评', Icon: MessageSquare },
  ]

  function goTo(target: string) {
    const section = document.getElementById(`${anchors}-${target}`)
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: 'start' })
  }

  return (
    <div className="review-feedback-preview">
      <section className="review-feedback-overview" aria-label="复习总览">
        <div className="review-feedback-profile">
          <h3>{report.student}</h3>
          {report.details.slice(1).map((detail) => <span key={detail}>{detail}</span>)}
        </div>
        {report.summary && <p className="feedback-summary">{report.summary}</p>}
        <dl className="feedback-stats">{report.stats.map(({ label, count }) => (
          <div key={label}><dt>{label}</dt><dd className="num"><b>{count}</b><small>词</small></dd></div>
        ))}</dl>
      </section>
      <nav className="review-feedback-nav" aria-label="反馈内容">
        {links.map(({ target, label, Icon }) => (
          <button key={target} type="button" onClick={() => goTo(target)}><Icon className="ico" aria-hidden="true" />{label}<ArrowDown className="review-feedback-arrow" aria-hidden="true" /></button>
        ))}
      </nav>

      <section className="review-feedback-block" id={`${anchors}-records`} tabIndex={-1}>
        <h3>逐次复习</h3>
        {records.length ? records.map(({ title, review, lines, wordGroups }, index) => review && (
          <article className="review-feedback-record" key={index}>
            <header>
              <div><h4 className="num">{review.date}</h4><p>{review.context}</p></div>
              <ul className="review-feedback-record-stats" aria-label={title}>
                <li>复习 <b>{review.total}</b></li>
                <li>正确 <b>{review.correct}</b></li>
                <li className={review.forgotten ? 'is-forgotten' : undefined}>遗忘 <b>{review.forgotten}</b></li>
              </ul>
            </header>
            {lines.slice(1).map((line) => <p className="review-feedback-note" key={line}>{line}</p>)}
            <ReportWords sections={wordGroups} />
          </article>
        )) : <p className="review-feedback-empty">这个日期范围内没有已完成的抗遗忘复习。</p>}
      </section>

      <section className="review-feedback-block" id={`${anchors}-pronunciation`} tabIndex={-1}>
        <h3>需加强发音的单词</h3>
        {pronunciation.length ? pronunciation.map(({ title, wordGroups }) => (
          <article className="review-feedback-record" key={title}>
            <h4 className="num">{title}</h4>
            <ReportWords sections={wordGroups} />
          </article>
        )) : <p className="review-feedback-empty">这个日期范围内没有标记发音待加强的单词。</p>}
      </section>

      <section className="review-feedback-block review-feedback-comment" id={`${anchors}-comment`} tabIndex={-1}>
        {comment}
      </section>
    </div>
  )
}

function ReportDialog({ report, savedComment, onSave, onClose, controls, unavailable, isReview = false }: {
  report: FeedbackReport
  savedComment: string
  onSave: (comment: string) => Promise<boolean>
  onClose: () => void
  controls?: (busy: boolean) => ReactNode
  unavailable?: boolean
  isReview?: boolean
}) {
  const [draft, setDraft] = useState<{ period: string; text: string } | null>(null)
  const comment = draft?.period === report.period ? draft.text : savedComment
  const [category, setCategory] = useState<PresetCategory>('课堂表现')
  const [busy, setBusy] = useState<'save' | 'copy' | null>(null)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)

  function updateComment(text: string) {
    setDraft({ period: report.period, text })
    setMessage(null)
  }

  function withPreset(phrase: string) {
    const text = comment.trim()
    const separator = /[。！？；.!?;]$/.test(text) ? '' : '。'
    return text ? `${text}${separator}
${phrase}。` : `${phrase}。`
  }

  async function save() {
    setBusy('save')
    setMessage(null)
    try {
      if (!(await onSave(comment))) throw new Error('点评未保存，请重试。')
      setMessage({ text: '点评已保存。' })
    } catch {
      setMessage({ text: '点评未保存，请重试。', error: true })
    } finally {
      setBusy(null)
    }
  }

  async function copy() {
    setBusy('copy')
    setMessage(null)
    try {
      await copyReportPng(report, comment)
      setMessage({ text: 'PNG 已复制，可以直接粘贴。' })
    } catch (error) {
      const text = error instanceof DOMException && error.name === 'NotAllowedError'
        ? '剪贴板写入被拒绝。请允许剪贴板访问后重试。'
        : error instanceof Error ? error.message : '图片复制失败，请重试。'
      setMessage({ text, error: true })
    } finally {
      setBusy(null)
    }
  }

  const commentEditor = (
    <>
      <label className="feedback-comment">
        <span>老师点评</span>
        <textarea className="input" value={comment} maxLength={COMMENT_MAX} rows={4} placeholder="填写给学生的点评" disabled={busy !== null} onChange={(event) => updateComment(event.target.value)} />
      </label>
      <div className="feedback-presets">
        <div className="feedback-preset-categories" role="group" aria-label="点评预设分类">
          {categories.map((item) => (
            <button key={item} type="button" className="btn-pill btn-white" aria-pressed={category === item} disabled={busy !== null} onClick={() => setCategory(item)}>{item}</button>
          ))}
        </div>
        <div className="feedback-preset-options" role="group" aria-label={`${category}预设短语`}>
          {commentPresets[category].map((phrase) => (
            <button key={phrase} type="button" className="btn-pill btn-white"
              disabled={busy !== null || comment.includes(phrase) || withPreset(phrase).length > COMMENT_MAX}
              onClick={() => updateComment(withPreset(phrase))}>{phrase}</button>
          ))}
        </div>
      </div>
    </>
  )

  return (
    <Dialog title={report.title} wide className={isReview ? 'review-feedback-dialog' : undefined} onClose={busy ? () => {} : onClose}>
      {controls?.(busy !== null)}
      {unavailable ? <p className="card-text" role="status">请填写有效的起止日期，结束日期须在开始日期当天或之后。</p> : isReview ? <ReviewFeedbackPreview report={report} comment={commentEditor} /> : (
        <div className="feedback-preview">
          <p className="feedback-period num">{report.period}</p>
          <ul className="feedback-details">{report.details.map((detail) => <li key={detail}>{detail}</li>)}</ul>
          <dl className="feedback-stats">{report.stats.map(({ label, count }) => (
            <div key={label}><dt>{label}</dt><dd className="num">{count}</dd></div>
          ))}</dl>
          {report.summary && <p className="feedback-summary">{report.summary}</p>}
          {report.sections.map((section, index) => (
            <section className="feedback-section" key={index}>
              <h3>{section.title}</h3>
              {section.lines.map((line, row) => <p key={row}>{line}</p>)}
              <ReportWords sections={section.wordGroups} />
            </section>
          ))}
          {commentEditor}
        </div>
      )}
      <div className="dialog-actions feedback-actions">
        {message && <span className={message.error ? 't-red' : 't-green'} role={message.error ? 'alert' : 'status'}>{message.text}</span>}
        <button type="button" className="btn-pill btn-white" disabled={busy !== null} onClick={onClose}>关闭</button>
        <button type="button" className="btn-pill btn-white" disabled={busy !== null || unavailable || comment.trim() === savedComment} onClick={() => void save()}>
          {busy === 'save' ? '保存中…' : '保存点评'}
        </button>
        <button type="button" className="btn-pill btn-green" disabled={busy !== null || unavailable} onClick={() => void copy()}>
          <Copy className="ico" aria-hidden="true" />{busy === 'copy' ? '复制中…' : '复制 PNG'}
        </button>
      </div>
    </Dialog>
  )
}

export function LessonFeedbackDialog({ data, student, dispatch, onClose, lesson }: Shared & { lesson: LessonRecord }) {
  return <ReportDialog report={lessonReport(data, student, lesson)} savedComment={lesson.comment ?? ''}
    onSave={(text) => dispatch({ type: 'set-lesson-comment', lessonId: lesson.id, text })} onClose={onClose} />
}

export function ReviewFeedbackDialog({ data, student, dispatch, onClose, date }: Shared & { date: string }) {
  const [from, setFrom] = useState(date)
  const [to, setTo] = useState(date)
  const valid = isLocalDate(from) && isLocalDate(to) && from <= to
  const report = useMemo(() => reviewReport(data, student, from, to), [data, student, from, to])
  const existing = data.feedbacks.find((entry) => entry.studentId === student.id && entry.from === from && entry.to === to)
  return (
    <ReportDialog isReview report={report} savedComment={existing?.comment ?? ''} unavailable={!valid}
      controls={(busy) => <div className="feedback-dates">
        <p><CalendarDays className="ico" aria-hidden="true" />复习日期</p>
        <label>开始日期<input className="input" type="date" value={from} disabled={busy} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>结束日期<input className="input" type="date" value={to} disabled={busy} onChange={(event) => setTo(event.target.value)} /></label>
      </div>}
      onSave={(comment) => dispatch({
        type: 'save-feedback', id: existing?.id ?? JSON.stringify([student.id, from, to]), studentId: student.id, from, to, comment, now: Date.now(),
      })}
      onClose={onClose}
    />
  )
}
