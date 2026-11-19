import { makeExport } from './schema'
import type { AppData } from './types'

/** 例如 词课堂备份-2026-11-19-1430.json（用本地时间，一眼能看出是哪天做的）。 */
export function backupFileName(now: number) {
  const d = new Date(now)
  const p = (n: number) => String(n).padStart(2, '0')
  return `词课堂备份-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`
}

export function backupText(data: AppData, now: number) {
  return JSON.stringify(makeExport(data, now), null, 1)
}

/** 触发浏览器下载。 */
export function downloadBackup(data: AppData, now = Date.now()) {
  const blob = new Blob([backupText(data, now)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = backupFileName(now)
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
