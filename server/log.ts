import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 1024 * 1024

/**
 * 同时写到屏幕和日志文件（数据目录下 logs/server.log，超过 1 MB 换一个新文件）。
 * 出问题时让老师把这个文件发回来就行。日志写不进去也不能让服务挂掉。
 */
export function createLogger(dataDir: string) {
  const dir = join(dataDir, 'logs')
  const file = join(dir, 'server.log')
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    // 没法写日志就只打印到屏幕
  }
  const stamp = () => {
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }
  const write = (level: string, text: string) => {
    try {
      try {
        if (statSync(file).size > MAX_BYTES) renameSync(file, join(dir, 'server.old.log'))
      } catch {
        // 文件还不存在
      }
      appendFileSync(file, `[${stamp()}] ${level} ${text}\n`)
    } catch {
      // 忽略
    }
  }
  const format = (args: unknown[]) => args.map((a) => (a instanceof Error ? (a.stack ?? a.message) : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
  return {
    file,
    info(...args: unknown[]) {
      const text = format(args)
      console.log(text)
      write('INFO ', text)
    },
    error(...args: unknown[]) {
      const text = format(args)
      console.error(text)
      write('ERROR', text)
    },
  }
}

export type Logger = ReturnType<typeof createLogger>
