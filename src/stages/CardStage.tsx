import { useCallback, useEffect, useState } from 'react'
import { Scissors, Shuffle, Volume2 } from 'lucide-react'
import { canNext, currentGroup, displayCards, nextLabel, targetIndex, totalGroups } from '../lesson/reducer'
import { getCardVisibility } from '../lesson/visibility'
import { playVoice } from '../audio'
import { WordRow } from '../components/WordRow'
import { StageFooter, ToolPill } from '../components/StageFooter'
import type { StageProps } from './types'

/**
 * 单词识记与本组复习：同一套宽行和显隐规则。
 * 识记里下一个该点的词只有橙色光晕，选中的词是实心绿底，两者一眼能分开；
 * 界面上不显示"还有几步"，24 步的进度只在后台走。
 */
export function CardStage({ state, dispatch, onCut }: StageProps) {
  const training = state.stage === 'training'
  const target = training ? targetIndex(state) : null
  const [showPhonetic, setShowPhonetic] = useState(false)
  const [slow, setSlow] = useState(false)

  // 小喇叭：识记里代替老师点词；本组复习里按屏幕顺序逐个读，读到最后再从头，乱序后从头开始
  const cards = displayCards(state)
  const [spoken, setSpoken] = useState({ seed: state.seed, at: -1 })
  const at = spoken.seed === state.seed ? spoken.at : -1
  const speakNext = useCallback(() => {
    const opts = slow ? { rate: 0.75 } : undefined
    // 单词识记：小喇叭就是替老师点那个发光的词，走的是同一套 24 步算法（发音、显隐、推进都一样）
    if (training) {
      const word = target !== null ? currentGroup(state)[target] : undefined
      if (!word) return
      playVoice(word.word, opts)
      dispatch({ type: 'click-card', id: word.id })
      return
    }
    if (cards.length === 0) return
    const nextAt = (at + 1) % cards.length
    setSpoken({ seed: state.seed, at: nextAt })
    const word = cards[nextAt]?.word
    if (word) playVoice(word.word, opts)
  }, [at, cards, dispatch, slow, state, target, training])
  const speakingId = !training && at >= 0 ? cards[at]?.word.id : undefined

  // 快捷键：空格在单词识记里推进当前发光目标词；回车点击当前选中词切换显隐（英文 → 释义 → 隐藏）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      const el = e.target as HTMLElement | null
      if (el?.closest('input, textarea, select, [contenteditable="true"], .dialog, .note-sheet')) return
      if (document.querySelector('.dialog, .note-sheet')) return
      if (e.code === 'Space' && training) {
        e.preventDefault()
        speakNext()
      } else if (e.key === 'Enter') {
        const group = currentGroup(state)
        const active = state.card.activeCardId ? group.find((w) => w.id === state.card.activeCardId) : undefined
        const fallback = training ? (target !== null ? group[target] : undefined) : cards[0]?.word
        const word = active ?? fallback
        if (!word) return
        e.preventDefault()
        playVoice(word.word, slow ? { rate: 0.75 } : undefined)
        dispatch({ type: 'click-card', id: word.id })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cards, dispatch, slow, speakNext, state, target, training])

  return (
    <>
      <section className="stage-body">
        <div className="word-list">
          {cards.map(({ word, index }) => {
            const clicks = state.card.activeCardId === word.id ? state.card.clickCount : 0
            return (
              <WordRow
                key={word.id}
                word={word}
                number={index + 1}
                visibility={getCardVisibility(clicks)}
                selected={clicks > 0}
                target={index === target}
                speaking={word.id === speakingId}
                phonetic={showPhonetic}
                noteable
                onClick={() => {
                  playVoice(word.word, slow ? { rate: 0.75 } : undefined)
                  dispatch({ type: 'click-card', id: word.id })
                }}
              />
            )
          })}
        </div>
      </section>
      <StageFooter
        info={<span className="group-count num"><i>{state.groupIndex + 1}</i> / {totalGroups(state)}</span>}
        secondary={
          <>
            <button type="button" className={`btn-pill btn-white stage-toggle${showPhonetic ? ' is-on' : ''}`} aria-pressed={showPhonetic} title="常显或隐藏音标" onClick={() => setShowPhonetic((v) => !v)}>
              音标
            </button>
            <button type="button" className={`btn-pill btn-white stage-toggle${slow ? ' is-on' : ''}`} aria-pressed={slow} title="切换 0.75 倍慢速跟读" onClick={() => setSlow((v) => !v)}>
              慢速
            </button>
            <ToolPill icon={Shuffle} label="乱序" onClick={() => dispatch({ type: 'shuffle' })} />
            <ToolPill icon={Volume2} label={training ? '播放（快捷键：空格）' : '播放'} onClick={speakNext} />
            {!training && <ToolPill icon={Scissors} label="剪刀：进入下一环节" onClick={onCut} />}
          </>
        }
        primary={training ? undefined : {
          label: nextLabel(state),
          disabled: !canNext(state),
          onClick: () => dispatch({ type: 'next' }),
        }}
      />
    </>
  )
}
