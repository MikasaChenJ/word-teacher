import { promises as fs } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyData } from '../src/data/actions'
import type { AppData } from '../src/data/types'
import { createDataStore, InvalidDataError } from './data-store.ts'

let root: string
// 路径里故意带空格和中文：Windows 用户名、文件夹名经常这样
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'wt 数据 ')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

const addStudent = (id: string, name = `学生${id}`) => ({ type: 'add-student' as const, id, name, note: '', wordbookId: null, now: 1 })
const dataWith = (names: string[]): AppData => ({ ...emptyData(), students: names.map((name, i) => ({ id: `S${i}`, name, note: '', wordbookId: null, createdAt: 0 })) })
const backupNames = async () => (await fs.readdir(join(root, 'backups')).catch(() => [])).sort()

/** 可以手动拨动的时钟：用本地正午，避免跨日边界 */
function clock(start = new Date(2026, 10, 19, 12, 0, 0).getTime()) {
  let t = start
  return { now: () => t, nextDay: () => { t += 24 * 3600 * 1000 }, tick: (ms: number) => { t += ms } }
}

describe('数据文件', () => {
  it('没有文件时：exists 为 false，返回空数据', async () => {
    const store = createDataStore({ dir: root })
    const got = await store.load()
    expect(got).toMatchObject({ exists: false, notice: null })
    expect(got.data).toEqual(emptyData())
  })

  it('修改后写成文件，再读回来一致，revision 随写入变化', async () => {
    const store = createDataStore({ dir: root })
    const first = await store.apply(addStudent('A'))
    expect(first.data.students.map((s) => s.id)).toEqual(['A'])
    const loaded = await store.load()
    expect(loaded.exists).toBe(true)
    expect(loaded.data).toEqual(first.data)
    expect(JSON.parse(await fs.readFile(join(root, 'data.json'), 'utf8')).students).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 15))
    const second = await store.apply(addStudent('B'))
    expect(second.revision).not.toBe(first.revision)
  })

  it('同时来 30 个修改：一个都不丢，也不会重复（读-改-写不会交错）', async () => {
    const store = createDataStore({ dir: root })
    await Promise.all(Array.from({ length: 30 }, (_, i) => store.apply(addStudent(`S${i}`))))
    const { data } = await store.load()
    expect(data.students.map((s) => s.id).sort()).toEqual(Array.from({ length: 30 }, (_, i) => `S${i}`).sort())
  })

  it('两个 store 实例（模拟两个进程）各自写，数据仍然是在彼此的结果上累加', async () => {
    const a = createDataStore({ dir: root })
    const b = createDataStore({ dir: root })
    await a.apply(addStudent('A'))
    await b.apply(addStudent('B'))
    await a.apply(addStudent('C'))
    expect((await b.load()).data.students.map((s) => s.id)).toEqual(['A', 'B', 'C'])
  })

  it('没有任何变化的修改不会重写文件', async () => {
    const store = createDataStore({ dir: root })
    const first = await store.apply({ type: 'set-duration', minutes: 30 })
    await new Promise((r) => setTimeout(r, 15))
    const again = await store.apply({ type: 'set-duration', minutes: 30 })
    expect(again.revision).toBe(first.revision)
  })

  it('路径带空格和中文也能正常读写', async () => {
    const store = createDataStore({ dir: join(root, '用户 名', '词课堂 数据') })
    await store.apply(addStudent('A'))
    expect((await store.load()).data.students).toHaveLength(1)
  })
})

describe('自动备份', () => {
  it('每天第一次写之前备份写之前的内容；同一天后面的写不再覆盖这份备份', async () => {
    const c = clock()
    const store = createDataStore({ dir: root, now: c.now })
    await store.apply(addStudent('A')) // 文件还不存在，没东西可备份
    expect(await backupNames()).toEqual([])
    await store.apply(addStudent('B')) // 今天第一次"在已有文件上写"，备份只含 A
    const names = await backupNames()
    expect(names).toEqual(['auto-2026-11-19.json'])
    const snapshot = () => fs.readFile(join(root, 'backups', names[0]!), 'utf8').then((t) => JSON.parse(t).students.map((s: { id: string }) => s.id))
    expect(await snapshot()).toEqual(['A'])
    await store.apply(addStudent('C'))
    expect(await snapshot()).toEqual(['A'])
    c.nextDay()
    await store.apply(addStudent('D'))
    expect(await backupNames()).toEqual(['auto-2026-11-19.json', 'auto-2026-11-20.json'])
  })

  it('只保留最近 30 天的自动备份', async () => {
    const c = clock()
    const store = createDataStore({ dir: root, now: c.now })
    await store.apply(addStudent('first'))
    for (let i = 0; i < 35; i++) {
      c.nextDay()
      await store.apply(addStudent(`d${i}`))
    }
    const names = await backupNames()
    expect(names).toHaveLength(30)
    expect(names[0]).toBe('auto-2026-11-25.json') // 最早的 5 份被删了
  })

  it('整体替换前一定备份旧数据，最多留 10 份', async () => {
    const c = clock()
    const store = createDataStore({ dir: root, now: c.now })
    await store.apply(addStudent('old'))
    for (let i = 0; i < 12; i++) {
      c.tick(1000)
      await store.replace(dataWith([`新${i}`]))
    }
    const names = (await backupNames()).filter((n) => n.startsWith('before-import-'))
    expect(names).toHaveLength(10)
    expect((await store.load()).data.students[0]!.name).toBe('新11')
  })
})

describe('损坏恢复', () => {
  async function withBackup() {
    const c = clock()
    const store = createDataStore({ dir: root, now: c.now })
    await store.apply(addStudent('A'))
    await store.apply(addStudent('B')) // 此时有一份只含 A 的自动备份
    return { store, c }
  }

  it('主文件损坏：原文件挪到一边保留，从最新的有效备份恢复，并给出提示', async () => {
    const { store } = await withBackup()
    await fs.writeFile(join(root, 'data.json'), '{这不是 JSON')
    const got = await store.load()
    expect(got.exists).toBe(true)
    expect(got.data.students.map((s) => s.id)).toEqual(['A'])
    expect(got.notice).toContain('已用')
    const corrupt = (await fs.readdir(root)).filter((n) => n.startsWith('data.corrupt-'))
    expect(corrupt).toHaveLength(1)
    expect(await fs.readFile(join(root, corrupt[0]!), 'utf8')).toBe('{这不是 JSON')
    expect((await store.load()).notice).toBeNull() // 只提示一次
  })

  it('最新的备份也坏了：往前找下一个有效的', async () => {
    const { store } = await withBackup()
    await fs.mkdir(join(root, 'backups'), { recursive: true })
    await fs.writeFile(join(root, 'backups', 'before-import-20990101-000000.json'), '坏的')
    await fs.writeFile(join(root, 'data.json'), '坏的')
    expect((await store.load()).data.students.map((s) => s.id)).toEqual(['A'])
  })

  it('结构对不上（不是 JSON 错误）也算损坏', async () => {
    const { store } = await withBackup()
    await fs.writeFile(join(root, 'data.json'), JSON.stringify({ version: 1, students: [{ id: 'x' }], wordbooks: [], history: [], progress: {} }))
    const got = await store.load()
    expect(got.notice).toContain('损坏')
    expect(got.data.students.map((s) => s.id)).toEqual(['A'])
  })

  it('没有任何备份：从空白开始，exists 为 false（让前端可以用浏览器里的旧数据迁移），原文件保留', async () => {
    const store = createDataStore({ dir: root })
    await fs.writeFile(join(root, 'data.json'), '坏的')
    const got = await store.load()
    expect(got).toMatchObject({ exists: false })
    expect(got.notice).toContain('没有可用的备份')
    expect((await fs.readdir(root)).some((n) => n.startsWith('data.corrupt-'))).toBe(true)
  })
})

describe('原子写入', () => {
  it('rename 一直失败：修改被拒绝，原来的数据文件完好，也没有留下临时文件', async () => {
    const good = createDataStore({ dir: root })
    await good.apply(addStudent('A'))
    const broken = createDataStore({ dir: root, rename: async () => { throw Object.assign(new Error('boom'), { code: 'EIO' }) } })
    await expect(broken.apply(addStudent('B'))).rejects.toThrow('boom')
    expect((await good.load()).data.students.map((s) => s.id)).toEqual(['A'])
    expect((await fs.readdir(root)).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })

  it('Windows 上文件被占用（EPERM / EBUSY）：自动重试几次后成功', async () => {
    let failures = 0
    const store = createDataStore({
      dir: root,
      rename: async (from, to) => {
        if (failures < 2) { failures += 1; throw Object.assign(new Error('locked'), { code: failures === 1 ? 'EPERM' : 'EBUSY' }) }
        await fs.rename(from, to)
      },
    })
    await store.apply(addStudent('A'))
    expect(failures).toBe(2)
    expect((await store.load()).data.students).toHaveLength(1)
  })
})

describe('落盘前校验', () => {
  it('修改之后的数据不合法：以"数据不合法"为由拒绝，文件和备份都不变', async () => {
    const store = createDataStore({ dir: root })
    await store.apply(addStudent('A'))
    const before = await fs.readFile(join(root, 'data.json'), 'utf8')
    const bad = { type: 'import-wordbook' as const, mode: 'new' as const, id: 'B', name: '坏', words: [{ id: 'x' }] as never, now: 1 }
    await expect(store.apply(bad)).rejects.toBeInstanceOf(InvalidDataError)
    expect(await fs.readFile(join(root, 'data.json'), 'utf8')).toBe(before)
    expect(await backupNames()).toEqual([])
  })

  it('整体替换时数据不合法：同样拒绝，旧数据完好', async () => {
    const store = createDataStore({ dir: root })
    await store.apply(addStudent('A'))
    const broken = { ...emptyData(), students: [{ id: 'x' }] } as unknown as AppData
    await expect(store.replace(broken)).rejects.toBeInstanceOf(InvalidDataError)
    expect((await store.load()).data.students.map((s) => s.id)).toEqual(['A'])
  })

  it('写进文件的是整理过的数据：多余的字段会被去掉', async () => {
    const store = createDataStore({ dir: root })
    const dirty = { ...dataWith(['小明']), extra: '不该存进去', students: [{ id: 'S0', name: '小明', note: '', wordbookId: null, createdAt: 0, secret: 'x' }] } as unknown as AppData
    await store.replace(dirty)
    const saved = JSON.parse(await fs.readFile(join(root, 'data.json'), 'utf8'))
    expect(saved.extra).toBeUndefined()
    expect(saved.students[0].secret).toBeUndefined()
  })
})
