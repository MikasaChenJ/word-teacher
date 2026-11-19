// 发音缓存：第一次由本机去有道下载，存到磁盘；以后直接读磁盘，不再联网。
// 有道的接口没有任何缓存头，每次请求都要等 1.5~2 秒，所以必须自己存一份。
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { renameWithRetry } from './fs-utils.ts'

export type VoiceStoreOptions = {
  dir?: string
  /** 磁盘上限（字节）。超出后按最久没用过的顺序删除。 */
  capBytes?: number
  /** 下载函数，测试时替换。 */
  fetchAudio?: (word: string) => Promise<Buffer>
}

export const DEFAULT_DIR = join(homedir(), '.word-teacher', 'audio')
export const DEFAULT_CAP_BYTES = 300 * 1024 * 1024
const MAX_WORD_LENGTH = 80
const MIN_AUDIO_BYTES = 600

export function normalizeWord(input: string): string | null {
  const word = input.trim().toLowerCase()
  if (!word || word.length > MAX_WORD_LENGTH) return null
  return word
}

/** 有道确实没有这个词的发音：重试也没用，不要重试。 */
export class NoVoiceError extends Error {}

export async function retry<T>(
  fn: () => Promise<T>,
  { attempts = 2, delayMs = 300, shouldRetry = () => true }: { attempts?: number; delayMs?: number; shouldRetry?: (error: unknown) => boolean } = {},
): Promise<T> {
  let last: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (error) {
      last = error
      if (i === attempts - 1 || !shouldRetry(error)) break
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
  throw last
}

async function fetchYoudaoOnce(word: string): Promise<Buffer> {
  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) throw new Error(`有道返回 ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  // 查不到的词有时返回 200 但内容为空或很短，不能存进缓存
  if (buf.length < MIN_AUDIO_BYTES) throw new NoVoiceError('有道没有这个词的发音')
  return buf
}

/** 有道偶尔会超时或返回 5xx，自动再试一次。 */
export function fetchYoudao(word: string): Promise<Buffer> {
  return retry(() => fetchYoudaoOnce(word), { shouldRetry: (error) => !(error instanceof NoVoiceError) })
}

export function createVoiceStore(options: VoiceStoreOptions = {}) {
  const dir = options.dir ?? process.env.WT_AUDIO_DIR ?? DEFAULT_DIR
  const capBytes = options.capBytes ?? Number(process.env.WT_AUDIO_CAP_MB ?? 300) * 1024 * 1024
  const download = options.fetchAudio ?? fetchYoudao
  const inflight = new Map<string, Promise<Buffer>>()
  let trimTimer: NodeJS.Timeout | null = null

  const fileOf = (word: string) => join(dir, `${createHash('sha1').update(word).digest('hex')}.mp3`)

  async function readCached(word: string): Promise<Buffer | null> {
    const file = fileOf(word)
    try {
      const buf = await fs.readFile(file)
      // 记下最近使用时间，淘汰时优先保留常用的词
      const now = new Date()
      fs.utimes(file, now, now).catch(() => {})
      return buf
    } catch {
      return null
    }
  }

  async function write(word: string, buf: Buffer) {
    await fs.mkdir(dir, { recursive: true })
    const file = fileOf(word)
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    await fs.writeFile(tmp, buf)
    await renameWithRetry(tmp, file)
  }

  /** 超过上限时，删到上限的 90%，从最久没用过的开始。 */
  async function trim() {
    let names: string[]
    try {
      names = (await fs.readdir(dir)).filter((n) => n.endsWith('.mp3'))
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
    /** 取一个词的音频：先读磁盘，没有再下载。同一个词同时被请求多次只下载一次。 */
    async get(raw: string): Promise<Buffer> {
      const word = normalizeWord(raw)
      if (!word) throw new Error('单词不合法')
      const cached = await readCached(word)
      if (cached) return cached

      let pending = inflight.get(word)
      if (!pending) {
        pending = (async () => {
          try {
            const buf = await download(word)
            await write(word, buf)
            scheduleTrim()
            return buf
          } finally {
            inflight.delete(word)
          }
        })()
        inflight.set(word, pending)
      }
      return pending
    },

    async stats() {
      try {
        const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.mp3'))
        const sizes = await Promise.all(names.map((n) => fs.stat(join(dir, n)).then((s) => s.size).catch(() => 0)))
        return { files: names.length, bytes: sizes.reduce((a, b) => a + b, 0), capBytes }
      } catch {
        return { files: 0, bytes: 0, capBytes }
      }
    },

    async clear() {
      let removed = 0
      try {
        for (const name of await fs.readdir(dir)) {
          if (!name.endsWith('.mp3') && !name.endsWith('.tmp')) continue
          await fs.rm(join(dir, name), { force: true })
          removed += 1
        }
      } catch {
        // 目录还不存在，没东西可清
      }
      return { removed }
    },

    trim,
  }
}

export type VoiceStore = ReturnType<typeof createVoiceStore>
