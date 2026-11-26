import { NOTE_MAX } from '../data/types'

export type DictSense = {
  pos: string
  tran: string
}

export type DictForm = {
  name: string
  value: string
}

export type DictRelWord = {
  pos: string
  word: string
  tran: string
}

export type DictPhrase = {
  headword: string
  tran: string
}

export type DictExample = {
  en: string
  zh: string
}

export type DictEntry = {
  word: string
  ukPhone?: string
  usPhone?: string
  trs: DictSense[]
  relWords?: DictRelWord[]
  wfs?: DictForm[]
  phrases?: DictPhrase[]
  examples?: DictExample[]
}

/**
 * 把选中的词典条目追加到现有笔记末尾：
 * - 不覆盖原有内容
 * - 跳过已经存在的完全相同行
 * - 受 NOTE_MAX 上限保护，返回实际新增条数与是否被截断
 */
export function appendToNote(
  current: string,
  additions: string[],
  maxLength = NOTE_MAX,
): { text: string; added: number; truncated: boolean } {
  const base = current.replace(/\s+$/, '')
  const existing = new Set(base ? base.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [])
  const lines = base ? [base] : []
  let text = base
  let added = 0
  let truncated = false

  for (const raw of additions) {
    const line = raw.trim()
    if (!line || existing.has(line)) continue
    const candidate = text ? `${text}\n${line}` : line
    if (candidate.length > maxLength) {
      truncated = true
      break
    }
    existing.add(line)
    lines.push(line)
    text = candidate
    added += 1
  }

  return { text, added, truncated }
}
