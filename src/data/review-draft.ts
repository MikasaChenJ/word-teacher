import type { ReviewMode } from './types'

export type ReviewDraft = {
  version: 1
  mode: ReviewMode
  marksByMode: Record<ReviewMode, Record<string, boolean>>
  pronunciation: string[]
}

const KEY_PREFIX = 'wt:v1:review-draft:'

export function loadReviewDraft(taskId: string): ReviewDraft | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + taskId)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ReviewDraft>
    if (parsed?.version !== 1) return null
    const mode: ReviewMode = parsed.mode === 'meaning-to-word' ? 'meaning-to-word' : 'word-to-meaning'
    const en = parsed.marksByMode?.['word-to-meaning'] ?? {}
    const zh = parsed.marksByMode?.['meaning-to-word'] ?? {}
    const pronunciation = Array.isArray(parsed.pronunciation) ? parsed.pronunciation.filter((s): s is string => typeof s === 'string') : []
    return { version: 1, mode, marksByMode: { 'word-to-meaning': en, 'meaning-to-word': zh }, pronunciation }
  } catch {
    return null
  }
}

export function saveReviewDraft(taskId: string, draft: ReviewDraft | null) {
  try {
    if (!draft) localStorage.removeItem(KEY_PREFIX + taskId)
    else localStorage.setItem(KEY_PREFIX + taskId, JSON.stringify(draft))
  } catch {
    // 忽略存储配额或隐私模式异常
  }
}
