// 把表格（xlsx / csv / json 读出来的二维文字）变成词条列表。纯函数，不碰文件和浏览器。
import type { Word } from '../lesson/types'

export type Table = string[][]

export type ParseStats = {
  /** 表头之后的非空行数 */
  rows: number
  /** 最终的词条数 */
  entries: number
  /** 同词同词性同意思的重复行，合并进已有词条 */
  merged: number
  /** 缺英文或缺中文、或者根本不是词的行（标题、说明文字等） */
  skipped: number
  /** 同词同词性但中文意思不同，分别保留（id 加了 #2） */
  renamed: number
}

export type ColumnMap = { word: number; meaning: number; phonetic: number | null; pos: number | null; unit: number | null }

export type ParseResult = {
  words: Word[]
  units: string[]
  stats: ParseStats
  warnings: string[]
  /** 表头在第几行（从 0 数）；没找到表头、靠内容推断列时是 null */
  headerRow: number | null
  columns: ColumnMap
}

export class ImportError extends Error {}

const HEADER_SCAN_ROWS = 20
const MAX_HEADER_CELL = 40

const WORD_HEAD = /english|单词|word|英文|词汇|短语|vocab/i
const MEANING_HEAD = /chinese|中文|释义|意思|meaning|翻译|解释|定义/i
const PHONETIC_HEAD = /phonetic|音标|ipa/i
const POS_HEAD = /\bpos\b|词性|part of speech/i
const UNIT_HEAD = /unit|单元|lesson|课/i

const CJK = /[㐀-鿿]/
const LATIN = /[A-Za-z]/

export const clean = (cell: unknown) => String(cell ?? '').replace(/[ 　]/g, ' ').replace(/\s+/g, ' ').trim()

function normalizeUnit(raw: string) {
  return /^\d+\.0+$/.test(raw) ? raw.replace(/\.0+$/, '') : raw
}

/** 词条的稳定 id：单词（小写）+ 词性。不含单元和中文，所以改释义、挪单元都不影响学生进度。 */
export const entryId = (word: string, pos: string) => `${word.toLowerCase()}|${pos}`

function detectHeader(rows: Table): { row: number; columns: ColumnMap } | null {
  for (let r = 0; r < Math.min(rows.length, HEADER_SCAN_ROWS); r++) {
    const cells = (rows[r] ?? []).map((c) => (clean(c).length <= MAX_HEADER_CELL ? clean(c) : ''))
    const find = (re: RegExp, taken: Set<number>) => cells.findIndex((c, i) => !taken.has(i) && c !== '' && re.test(c))
    const taken = new Set<number>()
    const claim = (re: RegExp) => {
      const i = find(re, taken)
      if (i >= 0) taken.add(i)
      return i >= 0 ? i : null
    }
    const phonetic = claim(PHONETIC_HEAD)
    const pos = claim(POS_HEAD)
    const unit = claim(UNIT_HEAD)
    const meaning = claim(MEANING_HEAD)
    const word = claim(WORD_HEAD)
    if (word !== null && meaning !== null) return { row: r, columns: { word, meaning, phonetic, pos, unit } }
  }
  return null
}

/** 没有表头时，看每一列的内容来猜：中文最多的是释义，英文单词最多的是单词，带斜杠的是音标…… */
function inferColumns(rows: Table): ColumnMap | null {
  const sample = rows.filter((r) => r.some((c) => clean(c) !== '')).slice(0, 30)
  const width = Math.max(0, ...sample.map((r) => r.length))
  if (sample.length === 0 || width < 2) return null
  const ratio = (col: number, test: (c: string) => boolean) => {
    const cells = sample.map((r) => clean(r[col])).filter((c) => c !== '')
    return cells.length === 0 ? 0 : cells.filter(test).length / cells.length
  }
  const phoneticCol = [...Array(width).keys()].find((c) => ratio(c, (t) => /^[/[].*[/\]]$/.test(t)) >= 0.4) ?? null
  const posCol = [...Array(width).keys()].find((c) => ratio(c, (t) => /^(n|v|adj|adv|prep|pron|conj|art|num|int|aux|modal|phrase)\b\.?/i.test(t)) >= 0.6) ?? null
  const unitCol = [...Array(width).keys()].find((c) => ratio(c, (t) => /^\d{1,3}(\.0+)?$/.test(t)) >= 0.9) ?? null
  const rest = [...Array(width).keys()].filter((c) => c !== phoneticCol && c !== posCol && c !== unitCol)
  const meaning = [...rest].sort((a, b) => ratio(b, (t) => CJK.test(t)) - ratio(a, (t) => CJK.test(t)))[0]
  if (meaning === undefined || ratio(meaning, (t) => CJK.test(t)) < 0.6) return null
  const word = [...rest.filter((c) => c !== meaning)].sort(
    (a, b) => ratio(b, (t) => LATIN.test(t) && !CJK.test(t)) - ratio(a, (t) => LATIN.test(t) && !CJK.test(t)),
  )[0]
  if (word === undefined || ratio(word, (t) => LATIN.test(t) && !CJK.test(t)) < 0.6) return null
  return { word, meaning, phonetic: phoneticCol, pos: posCol, unit: unitCol }
}

export function parseTable(rows: Table): ParseResult {
  const warnings: string[] = []
  const header = detectHeader(rows)
  const columns = header?.columns ?? inferColumns(rows)
  if (!columns) {
    throw new ImportError('没找到「单词」和「中文意思」两列。表头需要有类似 English / 单词 和 Chinese / 中文 的列名；没有表头的话，每行需要是 单词、音标、词性、中文 这样的内容。')
  }
  if (!header) warnings.push('没有找到表头，已按每一列的内容推断：请在下面的预览里确认对不对。')

  const body = rows.slice(header ? header.row + 1 : 0)
  const byKey = new Map<string, Word>()
  const usedIds = new Set<string>()
  const words: Word[] = []
  const stats: ParseStats = { rows: 0, entries: 0, merged: 0, skipped: 0, renamed: 0 }
  const skippedSamples: string[] = []

  for (const row of body) {
    if (row.every((c) => clean(c) === '')) continue
    stats.rows += 1
    const word = clean(row[columns.word])
    const meaning = clean(row[columns.meaning])
    // 单词里必须有英文字母；说明文字、标题行落到这里会被跳过
    if (!word || !meaning || !LATIN.test(word)) {
      stats.skipped += 1
      if (skippedSamples.length < 3) skippedSamples.push(clean(row.find((c) => clean(c) !== '')).slice(0, 24))
      continue
    }
    const phonetic = columns.phonetic === null ? '' : clean(row[columns.phonetic])
    const rawPos = columns.pos === null ? '' : clean(row[columns.pos])
    const pos = /^phrase$/i.test(rawPos) ? '' : rawPos
    const unit = columns.unit === null ? '' : normalizeUnit(clean(row[columns.unit]))

    const key = `${word.toLowerCase()}|${pos}|${meaning}`
    const existing = byKey.get(key)
    if (existing) {
      stats.merged += 1
      if (unit && !(existing.units ?? []).includes(unit)) existing.units = [...(existing.units ?? []), unit]
      if (!existing.phonetic && phonetic) existing.phonetic = phonetic
      continue
    }

    let id = entryId(word, pos)
    for (let n = 2; usedIds.has(id); n++) id = `${entryId(word, pos)}#${n}`
    if (id !== entryId(word, pos)) stats.renamed += 1
    usedIds.add(id)
    const entry: Word = { id, word, phonetic, pos, meaning, unit, units: unit ? [unit] : [] }
    byKey.set(key, entry)
    words.push(entry)
  }

  if (words.length === 0) throw new ImportError('表格里没有读到任何单词。请检查文件内容和列名。')
  stats.entries = words.length
  if (stats.skipped > 0) warnings.push(`有 ${stats.skipped} 行缺少单词或中文意思，已跳过（比如：${skippedSamples.map((s) => `「${s}」`).join('、')}）。`)
  if (stats.renamed > 0) warnings.push(`有 ${stats.renamed} 个词同一词性出现了不同的中文意思，分别保留了。`)

  const units = [...new Set(words.flatMap((w) => w.units ?? []))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  return { words, units, stats, warnings, headerRow: header?.row ?? null, columns }
}

/** 一个文件里有多个工作表时，挑出能读到最多单词的那张；读不出来的（比如"按单元统计"）直接跳过。 */
export function pickBestSheet(sheets: { name: string; rows: Table }[]): { name: string; result: ParseResult } {
  let best: { name: string; result: ParseResult } | null = null
  let firstError: ImportError | null = null
  for (const sheet of sheets) {
    try {
      const result = parseTable(sheet.rows)
      if (!best || result.words.length > best.result.words.length) best = { name: sheet.name, result }
    } catch (error) {
      if (error instanceof ImportError) firstError ??= error
      else throw error
    }
  }
  if (best) return best
  throw firstError ?? new ImportError('文件里没有可读的内容。')
}

/** csv / tsv / 带分隔符的 txt。支持引号、引号里的逗号和换行，自动判断分隔符。 */
export function parseDelimited(text: string): Table {
  const input = text.replace(/^﻿/, '')
  const firstLine = input.split(/\r?\n/).find((l) => l.trim() !== '') ?? ''
  const count = (ch: string) => firstLine.split(ch).length - 1
  const delimiter = ['\t', ',', ';'].map((d) => ({ d, n: count(d) })).sort((a, b) => b.n - a.n)[0]!
  const sep = delimiter.n > 0 ? delimiter.d : ','

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      rows.push(row)
      row = []
    } else cell += ch
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

const JSON_ALIASES = {
  word: ['word', 'english', 'en', '单词', '英文'],
  phonetic: ['phonetic', 'ipa', '音标'],
  pos: ['pos', '词性'],
  meaning: ['meaning', 'chinese', 'zh', 'cn', '中文', '释义', '意思'],
  unit: ['unit', '单元'],
} as const

/** json：数组，或者 { name, words: [...] }；每项是对象（键名中英文都行）或数组。 */
export function jsonToTable(value: unknown): { table: Table; name: string | null } {
  const obj = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  const list = Array.isArray(value) ? value : Array.isArray(obj?.words) ? (obj!.words as unknown[]) : null
  if (!list) throw new ImportError('JSON 需要是一个数组，或者 { "name": "...", "words": [...] } 的形式。')
  const name = typeof obj?.name === 'string' ? obj.name : null
  const table: Table = [['单词', '音标', '词性', '中文', '单元']]
  for (const item of list) {
    if (Array.isArray(item)) {
      table.push(item.map(clean))
    } else if (typeof item === 'object' && item !== null) {
      const rec = item as Record<string, unknown>
      const pick = (keys: readonly string[]) => clean(rec[keys.find((k) => rec[k] !== undefined) ?? ''])
      table.push([pick(JSON_ALIASES.word), pick(JSON_ALIASES.phonetic), pick(JSON_ALIASES.pos), pick(JSON_ALIASES.meaning), pick(JSON_ALIASES.unit)])
    }
  }
  return { table, name }
}
