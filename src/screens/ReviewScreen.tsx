import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Shuffle, Star, Undo2 } from 'lucide-react'
import { playMarkTone, playVoice, preloadVoices, stopVoice } from '../audio'
import { Ribbon } from '../components/Ribbon'
import { StageFooter, ToolPill } from '../components/StageFooter'
import { WordRow } from '../components/WordRow'
import type { AppData, ReviewMode, ReviewTask } from '../data/types'
import type { DataAction } from '../data/actions'
import { localDate, reviewWords, shortDate } from '../data/review'
import { displayOrder } from '../lesson/shuffle'
import { undoShortcut } from '../lib/platform'
import { isBlankClick } from '../lib/blank-click'

type Props = {
  data: AppData
  task: ReviewTask
  dispatch: (action: DataAction) => Promise<boolean>
  onExit: () => void
  onFinish: (date: string) => void
}

type Answers = { marks: Record<string, boolean>; pronunciation: Set<string> }

export function ReviewScreen({ data, task, dispatch, onExit, onFinish }: Props) {
  const book = data.wordbooks.find((b) => b.id === task.wordbookId)
  const { wordIds, testedWords } = task
  const completed = task.doneAt !== null
  const words = useMemo(() => {
    const entries = book?.words ?? []
    if (!completed) return reviewWords({ wordIds }, entries)
    const byId = new Map(entries.map((word) => [word.id, word]))
    const preserved = new Map(testedWords?.map((word) => [word.id, word]))
    return (testedWords?.map(({ id }) => id) ?? [...new Set(wordIds)]).map((id) => ({
      id, word: id.split('|')[0] || id, meaning: '释义已缺失', phonetic: '', pos: '', unit: '',
      ...byId.get(id), ...preserved.get(id),
    }))
  }, [book, completed, testedWords, wordIds])
  const [mode, setMode] = useState<ReviewMode>('word-to-meaning')
  const [seed, setSeed] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [{ current, past }, setAnswers] = useState<{ current: Answers; past: Answers[] }>(() => ({
    current: { marks: {}, pronunciation: new Set() },
    past: [],
  }))
  const { marks, pronunciation } = current
  const [saving, setSaving] = useState(false)
  const [showPhonetic, setShowPhonetic] = useState(false)
  const reviewingResult = completed && !saving
  const forgotten = useMemo(() => new Set(task.forgot), [task.forgot])
  const pronunciationSaved = useMemo(() => new Set(task.pronunciationIds), [task.pronunciationIds])
  const completedCount = testedWords?.length ?? task.testedCount ?? words.length
  const chineseFirst = mode === 'meaning-to-word'

  useEffect(() => {
    preloadVoices(words.map((w) => w.word))
    return stopVoice
  }, [words])

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (isBlankClick(e.target)) setOpenId(null)
    }
    window.addEventListener('click', onClick)
    return () => window.removeEventListener('click', onClick)
  }, [])

  useEffect(() => {
    if (completed || saving) return
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"]')
      if (typing || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [completed, saving])

  function updateAnswers(update: (answers: Answers) => Answers) {
    setAnswers((state) => {
      const next = update(state.current)
      return next === state.current ? state : { current: next, past: [...state.past, state.current] }
    })
  }

  function undo() {
    setAnswers((state) => {
      const previous = state.past.at(-1)
      return previous ? { current: previous, past: state.past.slice(0, -1) } : state
    })
  }

  const order = useMemo(() => displayOrder(words.length, seed), [words.length, seed])
  const bad = reviewingResult ? words.filter(({ id }) => forgotten.has(id)).length : words.filter((w) => marks[w.id] === false).length
  const ok = reviewingResult ? Math.max(0, completedCount - bad) : words.filter((w) => marks[w.id] === true).length
  const remaining = words.length - ok - bad
  const allMarked = words.length > 0 && remaining === 0

  async function finish() {
    if (!allMarked || saving || task.doneAt !== null) return
    setSaving(true)
    const now = Date.now()
    const saved = await dispatch({
      type: 'finish-review',
      taskId: task.id,
      mode,
      forgotIds: words.filter((w) => marks[w.id] === false).map((w) => w.id),
      testedIds: words.map((word) => word.id),
      pronunciationIds: [...pronunciation],
      now,
    })
    if (saved) onFinish(localDate(now))
    else setSaving(false)
  }

  function hideAnswer() {
    stopVoice()
    setOpenId(null)
  }

  return (
    <div className="shell review-classroom">
      <main className="panel stage-review">
        <button type="button" className="back-pill" onClick={onExit} disabled={saving}>
          <ChevronLeft className="ico" strokeWidth={2.4} />
          返回
        </button>
        <Ribbon label={reviewingResult ? '复习记录' : '抗遗忘'} tone="light" />
        <p className="ribbon-detail num">第 {task.n} 次 · {shortDate(task.dueOn)} · 共 {reviewingResult ? completedCount : words.length} 词</p>
        <div className="panel-right review-panel-actions">
          {reviewingResult ? <span className="review-completed-label">已完成</span> : (
            <button type="button" className="chip-btn" disabled={saving || !past.length} title={`撤销（${undoShortcut}）`} onClick={undo}>
              <Undo2 className="ico" aria-hidden="true" />撤销
            </button>
          )}
        </div>

        {words.length === 0 ? (
          <section className="stage-body is-center">
            <div className="summary"><p className="card-text">这次复习的词在词库里找不到了（词库可能被删除或重新导入过）。</p></div>
          </section>
        ) : (
          <>
            <section className="stage-body" aria-label="复习单词">
              <div className="word-list is-top" inert={saving}>
                {order.map((index) => {
                  const word = words[index]!
                  const open = openId === word.id
                  const wasForgotten = forgotten.has(word.id)
                  const pronunciationMarked = pronunciationSaved.has(word.id)
                  const hasSavedResult = Boolean(testedWords) || completedCount === words.length || pronunciationMarked
                  const savedResult = wasForgotten ? '遗忘' : hasSavedResult ? '正确' : '结果未记录'
                  return (
                    <WordRow
                      key={word.id}
                      word={word}
                      number={index + 1}
                      chineseFirst={chineseFirst}
                      visibility={reviewingResult || open ? 'english-meaning' : chineseFirst ? 'chinese-only' : 'english'}
                      selected={open}
                      phonetic={showPhonetic}
                      mark={marks[word.id] ?? null}
                      action={reviewingResult ? (
                        <div className="review-saved-marks">
                          {pronunciationMarked && <Star className="ico" role="img" aria-label="发音待加强" />}
                          <span className={wasForgotten ? 'is-forgotten' : ''}>{savedResult}</span>
                        </div>
                      ) : (
                        <button type="button" className="row-note-btn review-pronunciation" aria-label="发音待加强" aria-pressed={pronunciation.has(word.id)} title="发音待加强" onClick={() => updateAnswers((answers) => {
                          const next = new Set(answers.pronunciation)
                          if (next.has(word.id)) next.delete(word.id)
                          else next.add(word.id)
                          return { ...answers, pronunciation: next }
                        })}>
                          <Star className="ico" />
                        </button>
                      )}
                      noteable={!reviewingResult}
                      okLabel="会"
                      badLabel="不会"
                      onClick={() => {
                        if (open) hideAnswer()
                        else {
                          playVoice(word.word)
                          setOpenId(word.id)
                        }
                      }}
                      onMark={reviewingResult ? undefined : (known) => {
                        playMarkTone(known)
                        updateAnswers((answers) => answers.marks[word.id] === known ? answers : { ...answers, marks: { ...answers.marks, [word.id]: known } })
                      }}
                    />
                  )
                })}
              </div>
            </section>
            <StageFooter
              info={<span className="review-counts num" title={!reviewingResult && remaining > 0 ? `还有 ${remaining} 个没标` : undefined}><span>正确 <b className="t-green">{ok}</b></span><span>错误 <b className="t-red">{bad}</b></span></span>}
              secondary={!reviewingResult && (
                <div className="review-tools">
                  <button type="button" className="btn-pill btn-white review-phonetic" aria-pressed={showPhonetic} title="显示或隐藏音标" disabled={saving} onClick={() => setShowPhonetic((on) => !on)}>
                    音标
                  </button>
                  <ToolPill icon={Shuffle} label="乱序" disabled={saving} onClick={() => { hideAnswer(); setSeed((s) => s + 1) }} />
                  <button type="button" className="btn-pill btn-white review-language" aria-label="中／英" aria-pressed={chineseFirst} title="切换中英文提示" disabled={saving} onClick={() => {
                    hideAnswer()
                    setMode(chineseFirst ? 'word-to-meaning' : 'meaning-to-word')
                  }}>
                    中／英 <span>{chineseFirst ? '看中文说英文' : '看英文说中文'}</span>
                  </button>
                  <button type="button" className="btn-pill btn-white" title="没标的全部记为正确" disabled={saving || allMarked} onClick={() => updateAnswers((answers) => ({ ...answers, marks: Object.fromEntries(words.map((w) => [w.id, answers.marks[w.id] ?? true])) }))}>
                    自动选择
                  </button>
                </div>
              )}
              primary={reviewingResult ? undefined : { label: saving ? '保存中…' : '提交', disabled: !allMarked || saving || completed, onClick: () => void finish() }}
            />
          </>
        )}
      </main>
    </div>
  )
}
