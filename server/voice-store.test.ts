import { mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { createVoiceStore, normalizeWord, NoVoiceError, retry } from './voice-store.ts'

const sha1 = (w: string) => createHash('sha1').update(w).digest('hex')

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wt-voice-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

const audio = (size: number, fill = 1) => Buffer.alloc(size, fill)

function counting(size = 2000) {
  const calls: string[] = []
  const fetchAudio = async (word: string) => {
    calls.push(word)
    await new Promise((r) => setTimeout(r, 20))
    return audio(size)
  }
  return { calls, fetchAudio }
}

describe('发音缓存', () => {
  it('第一次下载，第二次直接读磁盘', async () => {
    const { calls, fetchAudio } = counting()
    const store = createVoiceStore({ dir, fetchAudio })
    const a = await store.get('journey')
    const b = await store.get('journey')
    expect(b.equals(a)).toBe(true)
    expect(calls).toEqual(['journey'])
  })

  it('大小写和首尾空格视为同一个词', async () => {
    const { calls, fetchAudio } = counting()
    const store = createVoiceStore({ dir, fetchAudio })
    await store.get('Journey ')
    await store.get('journey')
    expect(calls).toEqual(['journey'])
  })

  it('同一个词同时被请求多次，只下载一次', async () => {
    const { calls, fetchAudio } = counting()
    const store = createVoiceStore({ dir, fetchAudio })
    await Promise.all([store.get('party'), store.get('party'), store.get('party')])
    expect(calls).toEqual(['party'])
  })

  it('下载失败不留下缓存文件，下次还能重试', async () => {
    let fail = true
    const store = createVoiceStore({
      dir,
      fetchAudio: async () => {
        if (fail) throw new Error('网络错误')
        return audio(2000)
      },
    })
    await expect(store.get('lack')).rejects.toThrow('网络错误')
    expect((await store.stats()).files).toBe(0)
    fail = false
    await expect(store.get('lack')).resolves.toHaveLength(2000)
  })

  it('不合法的词直接拒绝', async () => {
    const store = createVoiceStore({ dir, fetchAudio: async () => audio(2000) })
    await expect(store.get('   ')).rejects.toThrow()
    await expect(store.get('a'.repeat(81))).rejects.toThrow()
    expect(normalizeWord('  Be Covered With ')).toBe('be covered with')
  })

  it('超过上限时只删最久没用过的词，其余保留', async () => {
    const { calls, fetchAudio } = counting(1000)
    const store = createVoiceStore({ dir, fetchAudio, capBytes: 2500 })
    for (const w of ['a', 'b', 'c']) await store.get(w)
    // 手动设定使用时间：a 最旧，c 最新
    const base = Date.now() / 1000 - 1000
    for (const [i, w] of ['a', 'b', 'c'].entries()) {
      await utimes(join(dir, `${sha1(w)}.mp3`), base + i * 10, base + i * 10)
    }
    await store.trim() // 3000 字节 > 2500，删到 2250 以下：只需删掉 a
    expect((await store.stats()).files).toBe(2)
    calls.length = 0
    await store.get('b')
    await store.get('c')
    expect(calls).toEqual([])
    await store.get('a')
    expect(calls).toEqual(['a'])
  })

  it('命中缓存会刷新使用时间：刚用过的词不会被淘汰', async () => {
    const { calls, fetchAudio } = counting(1000)
    const store = createVoiceStore({ dir, fetchAudio, capBytes: 2500 })
    for (const w of ['a', 'b', 'c']) await store.get(w)
    const base = Date.now() / 1000 - 1000
    for (const [i, w] of ['a', 'b', 'c'].entries()) {
      await utimes(join(dir, `${sha1(w)}.mp3`), base + i * 10, base + i * 10)
    }
    await store.get('a') // a 刚被用过，变成最新；这时最旧的是 b
    await new Promise((r) => setTimeout(r, 50)) // 等 utimes 异步刷新完成
    await store.trim()
    calls.length = 0
    await store.get('a')
    await store.get('c')
    expect(calls).toEqual([])
    await store.get('b')
    expect(calls).toEqual(['b'])
  })

  it('清空缓存', async () => {
    const { fetchAudio } = counting()
    const store = createVoiceStore({ dir, fetchAudio })
    await store.get('a')
    await store.get('b')
    expect((await store.stats()).files).toBe(2)
    expect((await store.clear()).removed).toBe(2)
    expect((await store.stats()).files).toBe(0)
  })

  it('目录还不存在时 stats 和 clear 不报错', async () => {
    const store = createVoiceStore({ dir: join(dir, 'nope'), fetchAudio: async () => audio(2000) })
    expect(await store.stats()).toMatchObject({ files: 0, bytes: 0 })
    expect(await store.clear()).toEqual({ removed: 0 })
  })
})

describe('下载重试', () => {
  it('第一次失败、第二次成功就算成功', async () => {
    let calls = 0
    const result = await retry(async () => {
      calls += 1
      if (calls === 1) throw new Error('超时')
      return 'ok'
    }, { delayMs: 1 })
    expect(result).toBe('ok')
    expect(calls).toBe(2)
  })

  it('一直失败时，试满次数后抛出最后一个错误', async () => {
    let calls = 0
    await expect(retry(async () => {
      calls += 1
      throw new Error(`失败${calls}`)
    }, { attempts: 3, delayMs: 1 })).rejects.toThrow('失败3')
    expect(calls).toBe(3)
  })

  it('有道没有这个词时不重试', async () => {
    let calls = 0
    await expect(retry(async () => {
      calls += 1
      throw new NoVoiceError('没有')
    }, { delayMs: 1, shouldRetry: (e) => !(e instanceof NoVoiceError) })).rejects.toThrow('没有')
    expect(calls).toBe(1)
  })
})
