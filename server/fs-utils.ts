import { promises as fs } from 'node:fs'

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES'])

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * 原子写入的最后一步 rename。Windows 上，如果目标文件正被杀毒软件或搜索索引占着，
 * rename 会报 EPERM / EBUSY / EACCES，稍等一下再试几次就好；Mac 上基本用不到。
 */
export async function renameWithRetry(
  from: string,
  to: string,
  { attempts = 6, delayMs = 50, rename = fs.rename }: { attempts?: number; delayMs?: number; rename?: (a: string, b: string) => Promise<void> } = {},
): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (i >= attempts - 1 || !code || !RETRYABLE.has(code)) throw error
      await sleep(delayMs * (i + 1))
    }
  }
}

/** 先写临时文件，再 rename 过去：写到一半断电或崩溃，也不会留下半截的数据文件。 */
export async function writeFileAtomic(file: string, content: string | Buffer, options?: { rename?: (a: string, b: string) => Promise<void> }) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    await fs.writeFile(tmp, content)
    await renameWithRetry(tmp, file, options)
  } catch (error) {
    await fs.rm(tmp, { force: true })
    throw error
  }
}
