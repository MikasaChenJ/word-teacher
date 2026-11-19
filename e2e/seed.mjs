// 给浏览器预置一份数据：示例词库、两个学生（一个有进度和上课记录）。截图和 e2e 共用。
import { readFileSync } from 'node:fs'

const demo = JSON.parse(readFileSync(new URL('../src/demo/wordbook.json', import.meta.url), 'utf8'))

export function makeSeed() {
  const ids = demo.words.map((w) => w.id)
  const progress = {}
  ids.slice(0, 12).forEach((id, i) => { progress[id] = i % 4 === 3 ? 'unmastered' : i % 4 === 1 ? 'known' : 'learned' })
  const now = Date.now()
  return {
    version: 1,
    wordbooks: [{ id: demo.id, name: demo.name, importedAt: now - 86400000, words: demo.words }],
    students: [
      { id: 'S-ming', name: '小明', note: '初三', wordbookId: demo.id, createdAt: now - 5 * 86400000 },
      { id: 'S-hong', name: '小红', note: '', wordbookId: demo.id, createdAt: now - 86400000 },
      { id: 'S-new', name: '小刚', note: '', wordbookId: null, createdAt: now },
    ],
    progress: { [`S-ming:${demo.id}`]: progress },
    history: [
      { id: 'L1', studentId: 'S-ming', wordbookId: demo.id, startedAt: now - 3 * 86400000, endedAt: now - 3 * 86400000 + 31 * 60000, durationMinutes: 60, known: ids.slice(1, 2), studied: ids.slice(0, 7), mastered: ids.slice(0, 5), unmastered: ids.slice(5, 7) },
      { id: 'L2', studentId: 'S-ming', wordbookId: demo.id, startedAt: now - 86400000, endedAt: now - 86400000 + 28 * 60000, durationMinutes: 30, known: [], studied: ids.slice(7, 12), mastered: ids.slice(7, 10), unmastered: ids.slice(10, 12) },
    ],
    prefs: { lastDuration: 60 },
  }
}
