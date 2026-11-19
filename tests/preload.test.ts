import { describe, expect, it } from 'vitest'
import { createPreloader } from '../src/audio/preloader'
import { wordsToPreload } from '../src/lesson/preload'
import type { Word } from '../src/lesson/types'

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

function harness(concurrency = 3) {
  const started: string[] = []
  const loaded = new Set<string>()
  let running = 0
  let peak = 0
  const preloader = createPreloader({
    concurrency,
    isLoaded: (w) => loaded.has(w),
    load: async (w) => {
      started.push(w)
      running += 1
      peak = Math.max(peak, running)
      await tick(20)
      running -= 1
      loaded.add(w)
    },
  })
  return { preloader, started, loaded, peak: () => peak }
}

describe('预取队列', () => {
  it('同时下载的数量不超过上限', async () => {
    const h = harness(3)
    h.preloader.enqueue(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    await tick(200)
    expect(h.peak()).toBe(3)
    expect(h.started).toHaveLength(7)
  })

  it('新任务替换还没开始的旧任务，已经在下载的不受影响', async () => {
    const h = harness(2)
    h.preloader.enqueue(['a', 'b', 'c', 'd'])
    await tick(5) // a、b 已开始，c、d 还在排队
    h.preloader.enqueue(['x', 'y'])
    await tick(200)
    expect(h.started).toEqual(['a', 'b', 'x', 'y'])
  })

  it('replace:false 时追加到队尾', async () => {
    const h = harness(1)
    h.preloader.enqueue(['a', 'b'])
    h.preloader.enqueue(['c'], { replace: false })
    await tick(200)
    expect(h.started).toEqual(['a', 'b', 'c'])
  })

  it('已经加载过的词、正在下载的词不会重复取', async () => {
    const h = harness(2)
    h.preloader.enqueue(['a', 'b'])
    await tick(5)
    h.preloader.enqueue(['a', 'b', 'c', 'c'])
    await tick(200)
    h.preloader.enqueue(['a', 'b', 'c'])
    await tick(50)
    expect(h.started).toEqual(['a', 'b', 'c'])
  })

  it('某个词下载失败不影响后面的词', async () => {
    const started: string[] = []
    const preloader = createPreloader({
      concurrency: 1,
      isLoaded: () => false,
      load: async (w) => {
        started.push(w)
        if (w === 'bad') throw new Error('boom')
      },
    })
    preloader.enqueue(['a', 'bad', 'c'])
    await tick(50)
    expect(started).toEqual(['a', 'bad', 'c'])
  })
})

const words = (n: number): Word[] =>
  Array.from({ length: n }, (_, i) => ({ id: `w${i}`, word: `word${i}`, phonetic: '', pos: '', meaning: '', unit: '1' }))

describe('该预取哪些词', () => {
  const base = { pretestWords: words(70), pretestPage: 0, queue: words(40), groupIndex: 0 }

  it('学前检测：当前页的 30 个，翻页后换成下一页', () => {
    expect(wordsToPreload({ ...base, stage: 'pretest' })).toEqual(words(30).map((w) => w.word))
    const page2 = wordsToPreload({ ...base, stage: 'pretest', pretestPage: 1 })
    expect(page2[0]).toBe('word30')
    expect(page2).toHaveLength(30)
  })

  it('识记、复习、听音、消词：当前组开始往后 4 组，当前组排最前', () => {
    const got = wordsToPreload({ ...base, stage: 'training', groupIndex: 2 })
    expect(got[0]).toBe('word10')
    expect(got).toHaveLength(20)
  })

  it('混组检查：整段词；全部混组和学后检测：最多 60 个', () => {
    expect(wordsToPreload({ ...base, stage: 'segment-mix', groupIndex: 1 })).toHaveLength(10)
    expect(wordsToPreload({ ...base, queue: words(100), stage: 'all-mix', groupIndex: 19 })).toHaveLength(60)
    expect(wordsToPreload({ ...base, stage: 'done' })).toEqual([])
  })
})
