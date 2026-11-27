import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Shuffle, Star, Undo2 } from 'lucide-react'
import { playMarkTone, playVoice, preloadVoices, stopVoice } from '../audio'
import { Ribbon } from '../components/Ribbon'
import { StageFooter, ToolPill } from '../components/StageFooter'
import { WordRow } from '../components/WordRow'
import type { AppData, ReviewDirectionResults, ReviewMode, ReviewTask } from '../data/types'
import type { DataAction } from '../data/actions'
import { localDate, REVIEW_MODES, reviewResultsOf, reviewWords, shortDate } from '../data/review'
import { loadReviewDraft, saveReviewDraft } from '../data/review-draft'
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

type MarksByMode = Record<ReviewMode, Record<string, boolean>>
type Answers = { marksByMode: MarksByMode; pronunciation: Set<string> }

const DIR_SHORT: Record<ReviewMode, string> = {
  'word-to-meaning': '英→中',
  'meaning-to-word': '中→英',
}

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
  const [initialDraft] = useState(() => (completed ? null : loadReviewDraft(task.id)))
  const [mode, setMode] = useState<ReviewMode>(() => initialDraft?.mode ?? 'word-to-meaning')
  const [seed, setSeed] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [{ current, past }, setAnswers] = useState<{ current: Answers; past: Answers[] }>(() => ({
    current: initialDraft
      ? { marksByMode: initialDraft.marksByMode, pronunciation: new Set(initialDraft.pronunciation) }
      : { marksByMode: { 'word-to-meaning': {}, 'meaning-to-word': {} }, pronunciation: new Set() },
    past: [],
  }))
  const { marksByMode, pronunciation } = current
  const marks = marksByMode[mode]
  const [saving, setSaving] = useState(false)
  const [showPhonetic, setShowPhonetic] = useState(false)
  const hasDraftMarks = Object.keys(marksByMode['word-to-meaning']).length > 0
    || Object.keys(marksByMode['meaning-to-word']).length > 0
    || pronunciation.size > 0

  // 未提交的抗遗忘复习自动暂存草稿到浏览器本地，防止刷新或误返回丢失
  useEffect(() => {
    if (completed) return
    if (hasDraftMarks) {
      saveReviewDraft(task.id, { version: 1, mode, marksByMode, pronunciation: [...pronunciation] })
    } else {
      saveReviewDraft(task.id, null)
    }
  }, [completed, hasDraftMarks, marksByMode, mode, pronunciation, task.id])

  // 有未提交标记时关闭标签页前给出浏览器的确认提示
  useEffect(() => {
    if (completed || saving || !hasDraftMarks) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [completed, hasDraftMarks, saving])
  const reviewingResult = completed && !saving
  const forgotten = useMemo(() => new Set(task.forgot), [task.forgot])
  const savedResults = useMemo(() => reviewResultsOf(task), [task])
  const savedModes = useMemo(() => REVIEW_MODES.filter((dir) => Boolean(savedResults[dir])), [savedResults])
  const savedForgotByMode = useMemo(() => ({
    'word-to-meaning': new Set(savedResults['word-to-meaning']?.forgot ?? []),
    'meaning-to-word': new Set(savedResults['meaning-to-word']?.forgot ?? []),
  }), [savedResults])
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
  const modeProgress = useMemo(() => {
    const countOf = (dir: ReviewMode) => words.filter((w) => marksByMode[dir][w.id] !== undefined).length
    const en = countOf('word-to-meaning')
    const zh = countOf('meaning-to-word')
    return {
      'word-to-meaning': { marked: en, done: words.length > 0 && en === words.length, partial: en > 0 && en < words.length },
      'meaning-to-word': { marked: zh, done: words.length > 0 && zh === words.length, partial: zh > 0 && zh < words.length },
    }
  }, [marksByMode, words])
  const bad = reviewingResult ? words.filter(({ id }) => forgotten.has(id)).length : words.filter((w) => marks[w.id] === false).length
  const ok = reviewingResult ? Math.max(0, completedCount - bad) : words.filter((w) => marks[w.id] === true).length
  const remaining = words.length - ok - bad
  const currentAllMarked = words.length > 0 && remaining === 0
  const canSubmit = words.length > 0
    && (modeProgress['word-to-meaning'].done || modeProgress['meaning-to-word'].done)
    && !modeProgress['word-to-meaning'].partial
    && !modeProgress['meaning-to-word'].partial
  const otherMode: ReviewMode = chineseFirst ? 'word-to-meaning' : 'meaning-to-word'
  const otherMissing = modeProgress[otherMode].partial ? words.length - modeProgress[otherMode].marked : 0
  const showDualProgress = !reviewingResult && (modeProgress['word-to-meaning'].marked > 0 || modeProgress['meaning-to-word'].marked > 0)

  async function finish() {
    if (!canSubmit || saving || task.doneAt !== null) return
    setSaving(true)
    const now = Date.now()
    const results: ReviewDirectionResults = {}
    for (const dir of REVIEW_MODES) {
      if (modeProgress[dir].done) {
        results[dir] = { forgot: words.filter((w) => marksByMode[dir][w.id] === false).map((w) => w.id) }
      }
    }
    const completedModes = REVIEW_MODES.filter((dir) => Boolean(results[dir]))
    const submitMode: ReviewMode = completedModes.length === 1 ? completedModes[0]! : mode
    const forgotIds = [...new Set(completedModes.flatMap((dir) => results[dir]!.forgot))]
    const saved = await dispatch({
      type: 'finish-review',
      taskId: task.id,
      mode: submitMode,
      forgotIds,
      results,
      testedIds: words.map((word) => word.id),
      pronunciationIds: [...pronunciation],
      now,
    })
    if (saved) {
      saveReviewDraft(task.id, null)
      onFinish(localDate(now))
    } else setSaving(false)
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
        <p className="ribbon-detail num">
          第 {task.n} 次 · {shortDate(task.dueOn)} · 共 {reviewingResult ? completedCount : words.length} 词
          {reviewingResult && savedModes.length > 0 && ` · ${savedModes.map((dir) => DIR_SHORT[dir]).join(' + ')}`}
          {showDualProgress && ` · 英→中 ${modeProgress['word-to-meaning'].marked}/${words.length} · 中→英 ${modeProgress['meaning-to-word'].marked}/${words.length}`}
        </p>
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
                          {savedModes.length > 1 ? savedModes.map((dir) => {
                            const missed = savedForgotByMode[dir].has(word.id)
                            return <span key={dir} className={missed ? 'is-forgotten' : ''}>{DIR_SHORT[dir]} {missed ? '遗忘' : '正确'}</span>
                          }) : (
                            <span className={wasForgotten ? 'is-forgotten' : ''}>{savedResult}</span>
                          )}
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
                        updateAnswers((answers) => answers.marksByMode[mode][word.id] === known ? answers : {
                          ...answers,
                          marksByMode: { ...answers.marksByMode, [mode]: { ...answers.marksByMode[mode], [word.id]: known } },
                        })
                        // 标完当前词后，让屏幕上的下一个词保持在可视范围内
                        const pos = order.indexOf(index)
                        const nextWordIndex = pos >= 0 ? order[pos + 1] : undefined
                        if (nextWordIndex !== undefined) {
                          requestAnimationFrame(() => {
                            document.querySelector(`[data-row="${nextWordIndex + 1}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
                          })
                        }
                      }}
                    />
                  )
                })}
              </div>
            </section>
            <StageFooter
              info={
                <span className="review-counts num" title={!reviewingResult && (remaining > 0 || otherMissing > 0)
                  ? [remaining > 0 ? `当前方向还有 ${remaining} 个没标` : '', otherMissing > 0 ? `${DIR_SHORT[otherMode]}还有 ${otherMissing} 个没标` : ''].filter(Boolean).join('；')
                  : undefined}>
                  <span>正确 <b className="t-green">{ok}</b></span>
                  <span>错误 <b className="t-red">{bad}</b></span>
                  {reviewingResult && savedModes.length > 1 && savedModes.map((dir) => {
                    const dirBad = words.filter(({ id }) => savedForgotByMode[dir].has(id)).length
                    const dirOk = Math.max(0, completedCount - dirBad)
                    return <span key={dir} className="review-dir-stat">{DIR_SHORT[dir]} {dirOk}/{completedCount}</span>
                  })}
                </span>
              }
              secondary={!reviewingResult && (
                <div className="review-tools">
                  <button type="button" className="btn-pill btn-white review-phonetic" aria-pressed={showPhonetic} title="显示或隐藏音标" disabled={saving} onClick={() => setShowPhonetic((on) => !on)}>
                    音标
                  </button>
                  <ToolPill icon={Shuffle} label="乱序" disabled={saving} onClick={() => { hideAnswer(); setSeed((s) => s + 1) }} />
                  <button type="button" className="btn-pill btn-white review-language" aria-label="中／英" aria-pressed={chineseFirst} title="切换中英文提示（两个方向分别记录）" disabled={saving} onClick={() => {
                    hideAnswer()
                    setMode(chineseFirst ? 'word-to-meaning' : 'meaning-to-word')
                  }}>
                    中／英 <span>{chineseFirst ? '看中文说英文' : '看英文说中文'}</span>
                  </button>
                  <button type="button" className="btn-pill btn-white" title="当前方向没标的全部记为正确" disabled={saving || currentAllMarked} onClick={() => updateAnswers((answers) => ({
                    ...answers,
                    marksByMode: {
                      ...answers.marksByMode,
                      [mode]: Object.fromEntries(words.map((w) => [w.id, answers.marksByMode[mode][w.id] ?? true])),
                    },
                  }))}>
                    自动选择
                  </button>
                </div>
              )}
              primary={reviewingResult ? undefined : {
                label: saving ? '保存中…' : otherMissing > 0 ? `${DIR_SHORT[otherMode]}剩 ${otherMissing} 词` : '提交',
                disabled: !canSubmit || saving || completed,
                onClick: () => void finish(),
              }}
            />
          </>
        )}
      </main>
    </div>
  )
}
