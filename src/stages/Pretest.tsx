import { useEffect, useMemo, useRef, useState } from 'react'
import { PRETEST_PAGE_SIZE } from '../lesson/pretest'
import { pretestUnknownCount } from '../lesson/reducer'
import { playMarkTone, playVoice, preloadVoices } from '../audio'
import { StageFooter } from '../components/StageFooter'
import { WordRow } from '../components/WordRow'
import type { StageProps } from './types'

/** 标完一个词后，让下一个没标的词保持在可视范围内。 */
function keepNextInView(number: number) {
  requestAnimationFrame(() => {
    document.querySelector(`[data-row="${number + 1}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}

export function Pretest({ state, dispatch, notes }: StageProps & { notes?: Record<string, string> }) {
  const total = state.pretestWords.length
  const unknown = pretestUnknownCount(state)
  const bodyRef = useRef<HTMLElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState(() => ({ words: state.pretestWords, count: Math.min(PRETEST_PAGE_SIZE, total) }))
  const baseCount = loaded.words === state.pretestWords ? loaded.count : Math.min(PRETEST_PAGE_SIZE, total)

  // 若已有更靠后的词被标记（例如恢复草稿或自动选择），保证列表至少展开到该位置之后
  const lastMarked = useMemo(() => {
    for (let i = state.pretestMarks.length - 1; i >= 0; i -= 1) {
      if (state.pretestMarks[i] !== null) return i
    }
    return -1
  }, [state.pretestMarks])
  const visibleCount = Math.min(total, Math.max(baseCount, lastMarked >= 0 ? lastMarked + 6 : 0))
  const hasMore = visibleCount < total

  // 下拉接近底部时自动追加下一批词
  useEffect(() => {
    if (!hasMore) return
    const root = bodyRef.current
    const target = sentinelRef.current
    if (!root || !target || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      setLoaded((prev) => {
        const cur = prev.words === state.pretestWords ? prev.count : Math.min(PRETEST_PAGE_SIZE, total)
        const next = Math.min(total, cur + PRETEST_PAGE_SIZE)
        return next === cur && prev.words === state.pretestWords ? prev : { words: state.pretestWords, count: next }
      })
    }, { root, rootMargin: '400px 0px' })
    observer.observe(target)
    return () => observer.disconnect()
  }, [hasMore, state.pretestWords, total])

  // 增量预取新展开批次的单词发音（首批由 useLesson 负责）
  const preloadedRef = useRef<{ words: typeof state.pretestWords; count: number }>({
    words: state.pretestWords,
    count: Math.min(PRETEST_PAGE_SIZE, total),
  })
  useEffect(() => {
    if (preloadedRef.current.words !== state.pretestWords) {
      preloadedRef.current = { words: state.pretestWords, count: Math.min(PRETEST_PAGE_SIZE, total) }
    }
    if (visibleCount > preloadedRef.current.count) {
      const nextWords = state.pretestWords.slice(preloadedRef.current.count, visibleCount).map((w) => w.word)
      preloadedRef.current = { words: state.pretestWords, count: visibleCount }
      preloadVoices(nextWords)
    }
  }, [state.pretestWords, total, visibleCount])

  return (
    <>
      <section className="stage-body" ref={bodyRef}>
        <div className="word-list">
          {state.pretestWords.slice(0, visibleCount).map((word, index) => {
            const clicks = state.card.activeCardId === word.id ? state.card.clickCount : 0
            return (
              <WordRow
                key={word.id}
                word={word}
                number={index + 1}
                visibility={clicks > 0 && clicks % 2 === 0 ? 'english-meaning' : 'english'}
                selected={clicks > 0}
                mark={state.pretestMarks[index] ?? null}
                okLabel="会"
                badLabel="不会"
                note={notes?.[word.id]}
                onClick={() => {
                  playVoice(word.word)
                  dispatch({ type: 'click-card', id: word.id })
                }}
                onMark={(known) => {
                  playMarkTone(known)
                  dispatch({ type: 'pretest-mark', index, known })
                  if (index + 5 >= visibleCount && visibleCount < total) {
                    setLoaded({ words: state.pretestWords, count: Math.min(total, visibleCount + PRETEST_PAGE_SIZE) })
                  }
                  keepNextInView(index + 1)
                }}
              />
            )
          })}
          {hasMore && (
            <div ref={sentinelRef} className="pretest-more num" aria-hidden="true">
              继续下拉加载更多（已显示 {visibleCount} / {total}）
            </div>
          )}
        </div>
      </section>
      <StageFooter
        info={
          <span className="num">
            已选择<b className="t-red">{unknown}</b>个单词
            {unknown > 0 && <span className="muted">　共 {Math.ceil(unknown / 5)} 组</span>}
          </span>
        }
        secondary={
          <>
            <button type="button" className="btn-pill btn-yellow" onClick={() => dispatch({ type: 'pretest-auto' })}>
              自动选择
            </button>
            {(state.earlier?.queue.length ?? 0) > 0 && (
              <button type="button" className="btn-pill btn-yellow" title="不再学新词，直接看本课小结" onClick={() => dispatch({ type: 'end-lesson' })}>
                结束本课
              </button>
            )}
          </>
        }
        primary={{ label: '开始识记', disabled: unknown < 1, onClick: () => dispatch({ type: 'next' }) }}
      />
    </>
  )
}
