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
  dispatch: (action: DataAction) => Promise<boolean> | boolean | void
  onExit: () => void
}

const MODES: { mode: ReviewMode; title: string; hint: string }[] = [
  { mode: 'word-to-meaning', title: '看单词，说中文', hint: '只显示英文，点一下显示中文并发音' },
  { mode: 'meaning-to-word', title: '看中文，说单词', hint: '只显示中文，点一下显示英文并发音' },
]

/** 抗遗忘复习：把这节课学过的词再过一遍，老师给每个词标「会 / 不会」。 */
export function ReviewScreen({ data, task, dispatch, onExit }: Props) {
  const book = data.wordbooks.find((b) => b.id === task.wordbookId)
  const words = useMemo(() => (book ? reviewWords(task, book.words) : []), [book, task])
  const [mode, setMode] = useState<ReviewMode | null>(null)
  const [seed, setSeed] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [marks, setMarks] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)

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

  const order = useMemo(() => displayOrder(words.length, seed).flatMap((i) => (words[i] ? [words[i]] : [])), [words, seed])
  const ok = Object.values(marks).filter((m) => m).length
  const bad = Object.values(marks).filter((m) => !m).length
  const allMarked = words.length > 0 && words.every((w) => marks[w.id] !== undefined)

  async function finish() {
    if (!mode || saving) return
    setSaving(true)
    const saved = await dispatch({
      type: 'finish-review',
      taskId: task.id,
      mode,
      forgotIds: words.filter((w) => marks[w.id] === false).map((w) => w.id),
      now: Date.now(),
    })
    setSaving(false)
    if (saved !== false) onExit()
  }

  return (
    <div className="shell">
      <main className="panel stage-posttest">
        <button type="button" className="back-pill" onClick={onExit}>
          <ChevronLeft className="ico" strokeWidth={2.4} />
          返回
        </button>
        <Ribbon label="抗遗忘" tone="light" />
        <p className="ribbon-detail num">第 {task.n} 次 · {shortDate(task.dueOn)} · 共 {words.length} 词</p>

        {words.length === 0 ? (
          <section className="stage-body is-center">
            <div className="summary"><p className="card-text">这次复习的词在词库里找不到了（词库可能被删除或重新导入过）。</p></div>
          </section>
        ) : !mode ? (
          <section className="stage-body is-center">
            <div className="summary">
              <div className="mode-pick">
                {MODES.map((m) => (
                  <button key={m.mode} type="button" className="mode-card" onClick={() => setMode(m.mode)}>
                    <b>{m.title}</b>
                    <span>{m.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : (
          <>
            <section className="stage-body">
              <div className="word-list">
                {order.map((word) => {
                  const open = openId === word.id
                  const index = words.indexOf(word)
                  return (
                    <WordRow
                      key={word.id}
                      word={word}
                      number={index + 1}
                      visibility={open ? 'english-meaning' : mode === 'word-to-meaning' ? 'english' : 'chinese-only'}
                      selected={open}
                      mark={marks[word.id] ?? null}
                      noteable
                      okLabel="会"
                      badLabel="不会"
                      onClick={() => {
                        playVoice(word.word)
                        setOpenId(open ? null : word.id)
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
              info={<span className="num">会<b className="t-green">{ok}</b>不会<b className="t-red">{bad}</b></span>}
              secondary={
                <>
                  <ToolPill icon={Shuffle} label="乱序" onClick={() => setSeed((s) => s + 1)} />
                  <button type="button" className="btn-pill btn-yellow" title="没标的全部记为会" onClick={() => setMarks((m) => Object.fromEntries(words.map((w) => [w.id, m[w.id] ?? true])))}>
                    自动选择
                  </button>
                </>
              }
              primary={{ label: '完成复习', disabled: !allMarked || saving, onClick: () => void finish() }}
            />
          </>
        )}
      </main>
    </div>
  )
}
