// 学生、词库、进度、历史都存在电脑上的一个文件里（默认 ~/.word-teacher/data.json），
// 不再绑浏览器、端口，清浏览器数据也不会丢。
//
// 几条硬规矩：
// 1. 所有读写排成一个队列，两个窗口同时改也不会互相覆盖（读-改-写不会交错）。
// 2. 原子写入：先写临时文件再 rename，写到一半断电也不会留下半截文件。
// 3. 每天第一次写之前自动备份；整体替换（导入备份）之前一定备份。
// 4. 主文件损坏时：原文件挪到一边（不覆盖、不删），从最新的有效备份恢复，并提示用户。
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { dataReducer, emptyData, type DataAction } from '../src/data/actions'
import { validateAppData } from '../src/data/schema'
import type { AppData } from '../src/data/types'
import { renameWithRetry, writeFileAtomic } from './fs-utils'

export const DEFAULT_DATA_DIR = join(homedir(), '.word-teacher')
const KEEP_AUTO = 30
const KEEP_BEFORE_IMPORT = 10

/** 数据不合法（调用方传来的内容有问题）。和磁盘读写失败区分开：前者是 400，后者是 500。 */
export class InvalidDataError extends Error {}

export type LoadResult = { exists: boolean; data: AppData; revision: string; notice: string | null }
export type BackupInfo = { name: string; time: number; kind: 'auto' | 'before-import' }

export type DataStoreOptions = {
  dir?: string
  now?: () => number
  /** 测试时替换，用来模拟 Windows 上被杀毒软件占用导致的 rename 失败 */
  rename?: (from: string, to: string) => Promise<void>
}

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const stamp = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function tryParse(text: string): { ok: true; data: AppData } | { ok: false; error: string } {
  try {
    return validateAppData(JSON.parse(text.replace(/^﻿/, '')))
  } catch {
    return { ok: false, error: '文件内容不是有效的 JSON' }
  }
}

export function createDataStore(options: DataStoreOptions = {}) {
  const dir = options.dir ?? process.env.WT_DATA_DIR ?? DEFAULT_DATA_DIR
  const file = join(dir, 'data.json')
  const backupDir = join(dir, 'backups')
  const now = options.now ?? Date.now
  const rename = options.rename

  let chain: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  const revisionOf = async () => {
    try {
      return String(Math.floor((await fs.stat(file)).mtimeMs))
    } catch {
      return '0'
    }
  }

  async function listBackups(): Promise<BackupInfo[]> {
    let names: string[]
    try {
      names = await fs.readdir(backupDir)
    } catch {
      return []
    }
    const found = await Promise.all(
      names
        .filter((n) => /^(auto-.+|before-import-.+)\.json$/.test(n))
        .map(async (name) => {
          const st = await fs.stat(join(backupDir, name)).catch(() => null)
          return st ? ({ name, time: st.mtimeMs, kind: name.startsWith('auto-') ? 'auto' : 'before-import' } as BackupInfo) : null
        }),
    )
    return found.filter((b): b is BackupInfo => b !== null).sort((a, b) => b.time - a.time || b.name.localeCompare(a.name))
  }

  async function prune(kind: BackupInfo['kind'], keep: number) {
    const all = (await listBackups()).filter((b) => b.kind === kind).sort((a, b) => b.name.localeCompare(a.name))
    for (const old of all.slice(keep)) await fs.rm(join(backupDir, old.name), { force: true })
  }

  /** 写之前备份当前文件：每天第一次写留一份 auto，整体替换前留一份 before-import。 */
  async function backupBeforeWrite(reason: 'edit' | 'replace') {
    if ((await readOrNull(file)) === null) return
    await fs.mkdir(backupDir, { recursive: true })
    if (reason === 'replace') {
      await fs.copyFile(file, join(backupDir, `before-import-${stamp(now())}.json`))
      await prune('before-import', KEEP_BEFORE_IMPORT)
      return
    }
    const target = join(backupDir, `auto-${localDay(now())}.json`)
    if ((await readOrNull(target)) === null) {
      await fs.copyFile(file, target)
      await prune('auto', KEEP_AUTO)
    }
  }

  async function commit(data: AppData, reason: 'edit' | 'replace') {
    await fs.mkdir(dir, { recursive: true })
    await backupBeforeWrite(reason)
    await writeFileAtomic(file, JSON.stringify(data), { rename })
    return revisionOf()
  }

  async function recover(error: string): Promise<LoadResult> {
    const corruptName = `data.corrupt-${stamp(now())}.json`
    await renameWithRetry(file, join(dir, corruptName), { rename })
    for (const backup of await listBackups()) {
      const text = await readOrNull(join(backupDir, backup.name))
      const parsed = text === null ? null : tryParse(text)
      if (parsed?.ok) {
        await writeFileAtomic(file, text!, { rename })
        const when = new Date(backup.time)
        return {
          exists: true,
          data: parsed.data,
          revision: await revisionOf(),
          notice: `数据文件损坏（${error}），原文件已保留为 ${corruptName}。已用 ${when.getMonth() + 1}月${when.getDate()}日 ${pad(when.getHours())}:${pad(when.getMinutes())} 的备份恢复，那之后的修改可能丢失。`,
        }
      }
    }
    return { exists: false, data: emptyData(), revision: '0', notice: `数据文件损坏（${error}），也没有可用的备份。原文件已保留为 ${corruptName}，现在从空白开始。` }
  }

  async function loadInner(): Promise<LoadResult> {
    const raw = await readOrNull(file)
    if (raw === null) return { exists: false, data: emptyData(), revision: '0', notice: null }
    const parsed = tryParse(raw)
    if (parsed.ok) return { exists: true, data: parsed.data, revision: await revisionOf(), notice: null }
    return recover(parsed.error)
  }

  return {
    dir,
    file,

    load: () => enqueue(loadInner),

    /** 在当前文件内容上应用一个修改。没有变化就不写文件。 */
    apply: (action: DataAction) =>
      enqueue(async () => {
        const current = await loadInner()
        const next = dataReducer(current.data, action)
        if (next === current.data && current.exists) return { data: current.data, revision: current.revision, notice: current.notice }
        // 落盘前再校验一次：不管前端发来什么，写进文件的永远是合法数据
        const checked = validateAppData(next)
        if (!checked.ok) throw new InvalidDataError(`修改后的数据不合法：${checked.error}`)
        return { data: checked.data, revision: await commit(checked.data, 'edit'), notice: current.notice }
      }),

    /** 整体替换（导入备份、迁移浏览器里的旧数据）。调用方要先用 validateAppData 校验。 */
    replace: (data: AppData) =>
      enqueue(async () => {
        const checked = validateAppData(data)
        if (!checked.ok) throw new InvalidDataError(`要写入的数据不合法：${checked.error}`)
        const revision = await commit(checked.data, 'replace')
        return { data: checked.data, revision }
      }),

    info: () => enqueue(async () => ({ dir, file, backups: await listBackups() })),
  }
}

export type DataStore = ReturnType<typeof createDataStore>
