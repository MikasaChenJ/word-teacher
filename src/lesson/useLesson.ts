import { useCallback, useEffect, useReducer, useRef } from 'react'
import { lessonReducer, trainingDone, type LessonAction, type LessonState } from './reducer'
import { preloadVoices } from '../audio'
import { wordsToPreload } from './preload'

const ACTIVE_KEY = 'wt:v1:active-lesson'

export function loadActiveLesson(): LessonState | null {
  try {
    const raw = localStorage.getItem(ACTIVE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as LessonState
    return parsed?.version === 1 ? parsed : null
  } catch {
    return null
  }
}

export function saveActiveLesson(state: LessonState | null) {
  if (state) localStorage.setItem(ACTIVE_KEY, JSON.stringify(state))
  else localStorage.removeItem(ACTIVE_KEY)
}

type Wrapped = { state: LessonState; last: LessonAction['type'] | null }

function wrappedReducer(w: Wrapped, action: LessonAction): Wrapped {
  const state = lessonReducer(w.state, action)
  return state === w.state ? w : { state, last: action.type }
}

/** persist=false 用于预览页，避免覆盖真实的进行中课堂。 */
export function useLesson(initial: LessonState, persist = true) {
  const [{ state, last }, rawDispatch] = useReducer(wrappedReducer, { state: initial, last: null })
  const dispatch = useCallback((action: LessonAction) => rawDispatch(action), [])

  // 每次变化都存一份，刷新或误关窗口后可以接着上
  useEffect(() => {
    if (persist) saveActiveLesson(state)
  }, [state, persist])

  // 单词识记最后一步点对后，稍等片刻自动进入本组复习（撤销回来时不再自动跳）
  const autoTimer = useRef<number | null>(null)
  useEffect(() => {
    if (last !== 'click-card' || !trainingDone(state)) return
    autoTimer.current = window.setTimeout(() => dispatch({ type: 'next' }), 500)
    return () => {
      if (autoTimer.current) window.clearTimeout(autoTimer.current)
    }
  }, [state, last, dispatch])

  // 预取要用的发音：学前检测时取当前页，之后取当前组和后面几组。
  // 一个 effect 管全部，避免两处各自"替换队列"互相覆盖。
  const { stage, pretestPage, pretestWords, queue, groupIndex } = state
  useEffect(() => {
    preloadVoices(wordsToPreload({ stage, pretestPage, pretestWords, queue, groupIndex }))
  }, [stage, pretestPage, pretestWords, queue, groupIndex])

  return { state, dispatch }
}
