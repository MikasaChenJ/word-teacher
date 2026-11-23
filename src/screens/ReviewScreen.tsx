import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Shuffle } from 'lucide-react'
import { playMarkTone, playVoice, preloadVoices, stopVoice } from '../audio'
import { Ribbon } from '../components/Ribbon'
import { StageFooter, ToolPill } from '../components/StageFooter'
import { WordRow } from '../components/WordRow'
import type { AppData, ReviewMode, ReviewTask } from '../data/types'
import type { DataAction } from '../data/actions'
import { reviewWords, shortDate } from '../data/review'
import { displayOrder } from '../lesson/shuffle'
import { isBlankClick } from '../lib/blank-click'

type Props = {
  data: AppData
  task: ReviewTask
  dispatch: (action: DataAction) => Promise<boolean>
  onExit: () => void
}

export function ReviewScreen({ data, task, dispatch, onExit }: Props) {
  const book = data.wordbooks.find((b) => b.id === task.wordbookId)
  const { wordIds } = task
  const words = useMemo(() => (book ? reviewWords({ wordIds }, book.words) : []), [book, wordIds])
  const [mode, setMode] = useState<ReviewMode>('word-to-meaning')
  const [seed, setSeed] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [marks, setMarks] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [showPhonetic, setShowPhonetic] = useState(false)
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

  const order = useMemo(() => displayOrder(words.length, seed), [words.length, seed])
  const ok = words.filter((w) => marks[w.id] === true).length
  const bad = words.filter((w) => marks[w.id] === false).length
  const remaining = words.length - ok - bad
  const allMarked = words.length > 0 && remaining === 0

  async function finish() {
    if (!allMarked || saving || task.doneAt !== null) return
    setSaving(true)
    const saved = await dispatch({
      type: 'finish-review',
      taskId: task.id,
      mode,
      forgotIds: words.filter((w) => marks[w.id] === false).map((w) => w.id),
      now: Date.now(),
    })
    if (saved) onExit()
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
        <Ribbon label="抗遗忘" tone="light" />
        <p className="ribbon-detail num">第 {task.n} 次 · {shortDate(task.dueOn)} · 共 {words.length} 词</p>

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
                  return (
                    <WordRow
                      key={word.id}
                      word={word}
                      number={index + 1}
                      chineseFirst={chineseFirst}
                      visibility={open ? 'english-meaning' : chineseFirst ? 'chinese-only' : 'english'}
                      selected={open}
                      phonetic={showPhonetic}
                      mark={marks[word.id] ?? null}
                      noteable
                      okLabel="会"
                      badLabel="不会"
                      onClick={() => {
                        if (open) hideAnswer()
                        else {
                          playVoice(word.word)
                          setOpenId(word.id)
                        }
                      }}
                      onMark={(known) => {
                        playMarkTone(known)
                        setMarks((m) => ({ ...m, [word.id]: known }))
                      }}
                    />
                  )
                })}
              </div>
            </section>
            <StageFooter
              info={<span className="review-counts num" title={remaining > 0 ? `还有 ${remaining} 个没标` : undefined}><span>正确 <b className="t-green">{ok}</b></span><span>错误 <b className="t-red">{bad}</b></span></span>}
              secondary={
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
                  <button type="button" className="btn-pill btn-white" title="没标的全部记为正确" disabled={saving || allMarked} onClick={() => setMarks((m) => Object.fromEntries(words.map((w) => [w.id, m[w.id] ?? true])))}>
                    自动选择
                  </button>
                </div>
              }
              primary={{ label: saving ? '保存中…' : '提交', disabled: !allMarked || saving || task.doneAt !== null, onClick: () => void finish() }}
            />
          </>
        )}
      </main>
    </div>
  )
}
