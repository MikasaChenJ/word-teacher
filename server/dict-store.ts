// 有道词典查询与本地缓存：第一次由本机去有道查询，提取精简释义存到磁盘；以后直接读磁盘。
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DictEntry, DictExample, DictForm, DictPhrase, DictRelWord, DictSense } from '../src/dict/types'
import { renameWithRetry } from './fs-utils.ts'
import { normalizeWord, retry } from './voice-store.ts'

export type DictStoreOptions = {
  dir?: string
  /** 磁盘上限（字节）。超出后按最久没用过的顺序删除。 */
  capBytes?: number
  /** 查询函数，测试时替换。 */
  fetchDict?: (word: string) => Promise<DictEntry | null>
}

export const DEFAULT_DICT_DIR = join(homedir(), '.word-teacher', 'dict')
export const DEFAULT_DICT_CAP_BYTES = 50 * 1024 * 1024
const DICT_CACHE_VERSION = 2
const MAX_REL_PER_POS = 4
const MAX_REL_TOTAL = 12
const MAX_PHRASES = 4
const MAX_EXAMPLES = 2

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const stripTags = (s: string) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

/** 从有道 jsonapi_s 响应里提取精简结构化词条；查不到有效释义时返回 null。 */
export function parseYoudaoJson(raw: unknown, fallbackWord: string): DictEntry | null {
  if (!isRecord(raw)) return null
  const ec = isRecord(raw.ec) && isRecord(raw.ec.word) ? raw.ec.word : null
  const word = str(ec?.['return-phrase']) || str(raw.input) || fallbackWord
  const ukPhone = str(ec?.ukphone) || undefined
  const usPhone = str(ec?.usphone) || undefined

  const trs: DictSense[] = []
  if (ec && Array.isArray(ec.trs)) {
    for (const item of ec.trs) {
      if (!isRecord(item)) continue
      const pos = str(item.pos)
      const tran = str(item.tran)
      if (tran) trs.push({ pos, tran })
    }
  }

  // 没有基础释义时，回退取网络释义
  if (trs.length === 0 && isRecord(raw.web_trans) && Array.isArray(raw.web_trans['web-translation'])) {
    const first = raw.web_trans['web-translation'][0]
    if (isRecord(first) && Array.isArray(first.trans)) {
      const vals = first.trans.map((t) => (isRecord(t) ? str(t.value) : '')).filter(Boolean).slice(0, 4)
      if (vals.length > 0) trs.push({ pos: '网络', tran: vals.join('；') })
    }
  }

  const relWords: DictRelWord[] = []
  if (isRecord(raw.rel_word) && Array.isArray(raw.rel_word.rels)) {
    const seen = new Set<string>()
    for (const item of raw.rel_word.rels) {
      if (relWords.length >= MAX_REL_TOTAL) break
      const rel = isRecord(item) && isRecord(item.rel) ? item.rel : null
      if (!rel || !Array.isArray(rel.words)) continue
      const pos = str(rel.pos)
      let perPos = 0
      for (const entry of rel.words) {
        if (perPos >= MAX_REL_PER_POS || relWords.length >= MAX_REL_TOTAL) break
        if (!isRecord(entry)) continue
        const rw = str(entry.word)
        const tran = str(entry.tran)
        if (!rw || !tran) continue
        const key = `${pos}|${rw.toLowerCase()}`
        if (seen.has(key)) continue
        seen.add(key)
        relWords.push({ pos, word: rw, tran })
        perPos += 1
      }
    }
  }

  const wfs: DictForm[] = []
  if (ec && Array.isArray(ec.wfs)) {
    for (const item of ec.wfs) {
      const wf = isRecord(item) && isRecord(item.wf) ? item.wf : null
      const name = str(wf?.name)
      const value = str(wf?.value)
      if (name && value) wfs.push({ name, value })
    }
  }

  const phrases: DictPhrase[] = []
  if (isRecord(raw.phrs) && Array.isArray(raw.phrs.phrs)) {
    for (const item of raw.phrs.phrs) {
      if (phrases.length >= MAX_PHRASES) break
      if (!isRecord(item)) continue
      const headword = str(item.headword)
      const tran = str(item.translation)
      if (headword && tran) phrases.push({ headword, tran })
    }
  }

  const examples: DictExample[] = []
  if (isRecord(raw.blng_sents_part) && Array.isArray(raw.blng_sents_part['sentence-pair'])) {
    for (const item of raw.blng_sents_part['sentence-pair']) {
      if (examples.length >= MAX_EXAMPLES) break
      if (!isRecord(item)) continue
      const en = stripTags(str(item.sentence))
      const zh = stripTags(str(item['sentence-translation']))
      if (en && zh) examples.push({ en, zh })
    }
  }

  if (trs.length === 0 && relWords.length === 0 && phrases.length === 0 && examples.length === 0) return null

  return {
    word,
    ...(ukPhone ? { ukPhone } : {}),
    ...(usPhone ? { usPhone } : {}),
    trs,
    ...(relWords.length ? { relWords } : {}),
    ...(wfs.length ? { wfs } : {}),
    ...(phrases.length ? { phrases } : {}),
    ...(examples.length ? { examples } : {}),
  }
}

async function fetchYoudaoDictOnce(word: string): Promise<DictEntry | null> {
  const url = `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&q=${encodeURIComponent(word)}`
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) throw new Error(`有道词典返回 ${res.status}`)
  const json: unknown = await res.json()
  return parseYoudaoJson(json, word)
}

export function fetchYoudaoDict(word: string): Promise<DictEntry | null> {
  return retry(() => fetchYoudaoDictOnce(word))
}

export function createDictStore(options: DictStoreOptions = {}) {
  const dir = options.dir ?? process.env.WT_DICT_DIR ?? DEFAULT_DICT_DIR
  const capBytes = options.capBytes ?? DEFAULT_DICT_CAP_BYTES
  const lookup = options.fetchDict ?? fetchYoudaoDict
  const inflight = new Map<string, Promise<DictEntry | null>>()
  let trimTimer: NodeJS.Timeout | null = null

  const fileOf = (word: string) => join(dir, `${createHash('sha1').update(word).digest('hex')}.json`)

  async function readCached(word: string): Promise<DictEntry | null> {
    const file = fileOf(word)
    try {
      const raw = await fs.readFile(file, 'utf8')
      const parsed = JSON.parse(raw) as { v?: number; entry?: DictEntry }
      if (!parsed || parsed.v !== DICT_CACHE_VERSION || !parsed.entry || typeof parsed.entry.word !== 'string' || !Array.isArray(parsed.entry.trs)) return null
      const now = new Date()
      fs.utimes(file, now, now).catch(() => {})
      return parsed.entry
    } catch {
      return null
    }
  }

  async function write(word: string, entry: DictEntry) {
    await fs.mkdir(dir, { recursive: true })
    const file = fileOf(word)
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    await fs.writeFile(tmp, JSON.stringify({ v: DICT_CACHE_VERSION, entry }), 'utf8')
    await renameWithRetry(tmp, file)
  }

  async function trim() {
    let names: string[]
    try {
      names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json'))
    } catch {
      return
    }
    const files = (
      await Promise.all(names.map(async (name) => {
        try {
          const st = await fs.stat(join(dir, name))
          return { name, size: st.size, used: st.mtimeMs }
        } catch {
          return null
        }
      }))
    ).filter((f): f is { name: string; size: number; used: number } => f !== null)
    let total = files.reduce((sum, f) => sum + f.size, 0)
    if (total <= capBytes) return
    files.sort((a, b) => a.used - b.used)
    for (const f of files) {
      if (total <= capBytes * 0.9) break
      await fs.rm(join(dir, f.name), { force: true })
      total -= f.size
    }
  }

  function scheduleTrim() {
    if (trimTimer) return
    trimTimer = setTimeout(() => {
      trimTimer = null
      void trim()
    }, 5_000)
    trimTimer.unref()
  }

  return {
    /** 查询一个词的有道释义：先读磁盘，没有再联网。同一个词并发请求只查一次。 */
    async get(raw: string): Promise<DictEntry | null> {
      const word = normalizeWord(raw)
      if (!word) throw new Error('单词不合法')
      const cached = await readCached(word)
      if (cached) return cached

      let pending = inflight.get(word)
      if (!pending) {
        pending = (async () => {
          try {
            const entry = await lookup(word)
            if (entry) {
              await write(word, entry)
              scheduleTrim()
            }
            return entry
          } finally {
            inflight.delete(word)
          }
        })()
        inflight.set(word, pending)
      }
      return pending
    },

    trim,
  }
}

export type DictStore = ReturnType<typeof createDictStore>
