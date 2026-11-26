import type { DictEntry } from './types'

const cache = new Map<string, DictEntry | null>()

export async function lookupDict(word: string, signal?: AbortSignal): Promise<DictEntry | null> {
  const key = word.trim().toLowerCase()
  if (!key) return null
  if (cache.has(key)) return cache.get(key) ?? null
  const res = await fetch(`/api/dict?w=${encodeURIComponent(key)}`, { signal })
  if (!res.ok) {
    let message = '有道词典查询失败'
    try {
      const body = (await res.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // 忽略非 JSON 错误体
    }
    throw new Error(message)
  }
  const body = (await res.json()) as { entry?: DictEntry | null }
  const entry = body.entry ?? null
  cache.set(key, entry)
  return entry
}
