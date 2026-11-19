import type { Word } from './types'
import { GROUP_SIZE, segmentSlice } from './flow'
import { PRETEST_PAGE_SIZE } from './pretest'

type Preloadable = {
  stage: string
  pretestWords: Word[]
  pretestPage: number
  queue: Word[]
  groupIndex: number
}

/** 内存里只留得下几十个词，所以只预取马上要用的：当前组和后面几组，混组时取整段。 */
const AHEAD_GROUPS = 3
const LATE_STAGE_LIMIT = 60

/** 现在最该提前准备好发音的词，按优先级排序。 */
export function wordsToPreload(s: Preloadable): string[] {
  const names = (words: Word[]) => words.map((w) => w.word)
  switch (s.stage) {
    case 'pretest': {
      const start = s.pretestPage * PRETEST_PAGE_SIZE
      return names(s.pretestWords.slice(start, start + PRETEST_PAGE_SIZE))
    }
    case 'segment-mix':
      return names(segmentSlice(s.queue, s.groupIndex))
    case 'all-mix':
    case 'posttest':
      return names(s.queue.slice(0, LATE_STAGE_LIMIT))
    case 'done':
      return []
    default: {
      const from = s.groupIndex * GROUP_SIZE
      return names(s.queue.slice(from, from + GROUP_SIZE * (AHEAD_GROUPS + 1)))
    }
  }
}
