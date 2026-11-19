// 预取队列：限制同时下载的数量；每次入队默认丢弃还没开始的旧任务（老师翻页或进入新阶段后，旧页的词就不重要了）。

type Options = {
  load: (word: string) => Promise<unknown>
  /** 已经在内存里的词不用再取 */
  isLoaded: (word: string) => boolean
  concurrency?: number
}

export function createPreloader({ load, isLoaded, concurrency = 3 }: Options) {
  let pending: string[] = []
  const active = new Set<string>()

  function pump() {
    while (active.size < concurrency && pending.length > 0) {
      const word = pending.shift()!
      if (isLoaded(word) || active.has(word)) continue
      active.add(word)
      load(word)
        .catch(() => {})
        .finally(() => {
          active.delete(word)
          pump()
        })
    }
  }

  return {
    /** replace 默认为 true：丢弃还没开始的旧任务，已经在下载的不受影响。 */
    enqueue(words: string[], { replace = true }: { replace?: boolean } = {}) {
      if (replace) pending = []
      for (const word of words) {
        if (!word || isLoaded(word) || active.has(word) || pending.includes(word)) continue
        pending.push(word)
      }
      pump()
    },
    get activeCount() {
      return active.size
    },
    get pendingCount() {
      return pending.length
    },
  }
}
