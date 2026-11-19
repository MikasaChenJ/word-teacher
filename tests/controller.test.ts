import { describe, expect, it } from 'vitest'
import { ApiError, wire, type DataApi } from '../src/data/api-client'
import { createDataController, type BrowserData } from '../src/data/controller'
import { dataReducer, emptyData, type DataAction } from '../src/data/actions'
import type { AppData } from '../src/data/types'
import { finishLesson, makeWords, startLesson } from './helpers'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const addStudent = (id: string): DataAction => ({ type: 'add-student', id, name: `学生${id}`, note: '', wordbookId: null, now: 1 })
const withStudents = (...ids: string[]): AppData => ids.reduce((d, id) => dataReducer(d, addStudent(id)), emptyData())

function fakeServer(initial: AppData | null = null, notice: string | null = null) {
  let data = initial
  let revision = 1
  let pendingNotice = notice
  const calls = { load: 0, apply: 0, replace: 0 }
  const control = { down: false, failNextApply: false, applyDelay: 0 }
  const info = { dir: '/data', file: '/data/data.json', backups: [] }
  const api: DataApi = {
    async load() {
      calls.load += 1
      if (control.down) throw new TypeError('Failed to fetch')
      const n = pendingNotice
      pendingNotice = null
      return { exists: data !== null, data: data ?? emptyData(), revision: String(revision), notice: n, info }
    },
    async apply(action) {
      calls.apply += 1
      await sleep(control.applyDelay)
      if (control.down) throw new TypeError('Failed to fetch')
      if (control.failNextApply) {
        control.failNextApply = false
        throw new ApiError(400, '数据不合法')
      }
      data = dataReducer(data ?? emptyData(), action)
      revision += 1
      return { data, revision: String(revision) }
    },
    async replace(next) {
      calls.replace += 1
      if (control.down) throw new TypeError('Failed to fetch')
      data = next
      revision += 1
      return { data, revision: String(revision) }
    },
    async checkImport() {
      throw new Error('用不到')
    },
  }
  return { api, calls, control, current: () => data, changeElsewhere: (next: AppData) => { data = next; revision += 1 } }
}

function fakeBrowser(local: AppData | null): BrowserData & { migrated: number } {
  const b = { migrated: 0, read: () => local, markMigrated: () => { b.migrated += 1 } }
  return b
}

describe('启动与迁移', () => {
  it('服务端已有数据：直接使用，哪怕浏览器里也有（两边都有时以服务端为准，不合并）', async () => {
    const server = fakeServer(withStudents('服务端的'))
    const browser = fakeBrowser(withStudents('浏览器的'))
    const c = createDataController({ api: server.api, browser })
    await c.start()
    expect(c.getState().status).toBe('ready')
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['服务端的'])
    expect(server.calls.replace).toBe(0)
    expect(browser.migrated).toBe(0)
  })

  it('服务端还没有数据文件、浏览器里有旧数据：迁移一次，并告诉用户（旧数据没有删除）', async () => {
    const server = fakeServer(null)
    const browser = fakeBrowser(withStudents('老学生1', '老学生2'))
    const c = createDataController({ api: server.api, browser })
    await c.start()
    expect(server.calls.replace).toBe(1)
    expect(browser.migrated).toBe(1)
    expect(server.current()?.students).toHaveLength(2)
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['老学生1', '老学生2'])
    expect(c.getState().notice).toContain('2 个学生')
    expect(c.getState().notice).toContain('没有删除')
  })

  it('两边都是空的：不迁移', async () => {
    const server = fakeServer(null)
    const c = createDataController({ api: server.api, browser: fakeBrowser(emptyData()) })
    await c.start()
    expect(server.calls.replace).toBe(0)
    expect(c.getState().status).toBe('ready')
  })

  it('浏览器里没有旧数据（或已迁移过）：不迁移', async () => {
    const server = fakeServer(null)
    const c = createDataController({ api: server.api, browser: fakeBrowser(null) })
    await c.start()
    expect(server.calls.replace).toBe(0)
  })

  it('服务端报告数据文件损坏并已恢复：提示原样显示', async () => {
    const server = fakeServer(withStudents('A'), '数据文件损坏，已从备份恢复')
    const c = createDataController({ api: server.api, browser: fakeBrowser(null) })
    await c.start()
    expect(c.getState().notice).toBe('数据文件损坏，已从备份恢复')
    c.dismissNotice()
    expect(c.getState().notice).toBeNull()
  })

  it('同时启动两次（React 开发模式）：只会加载和迁移一次', async () => {
    const server = fakeServer(null)
    const browser = fakeBrowser(withStudents('A'))
    const c = createDataController({ api: server.api, browser })
    await Promise.all([c.start(), c.start()])
    expect(server.calls.replace).toBe(1)
    expect(browser.migrated).toBe(1)
  })

  it('连不上本机服务：状态是 unavailable；服务恢复后切回窗口会自动重连', async () => {
    const server = fakeServer(withStudents('A'))
    server.control.down = true
    const c = createDataController({ api: server.api, browser: fakeBrowser(null) })
    await c.start()
    expect(c.getState().status).toBe('unavailable')
    expect(c.getState().error).toBeTruthy()
    server.control.down = false
    await c.refresh()
    expect(c.getState().status).toBe('ready')
    expect(c.getState().data.students).toHaveLength(1)
  })
})

describe('修改', () => {
  async function ready(initial: AppData | null = withStudents('A')) {
    const server = fakeServer(initial)
    const c = createDataController({ api: server.api, browser: fakeBrowser(null) })
    await c.start()
    return { server, c }
  }

  it('先在界面上立即更新，再由服务端落盘；返回 true', async () => {
    const { server, c } = await ready()
    server.control.applyDelay = 30
    const pending = c.dispatch(addStudent('B'))
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['A', 'B']) // 还没等服务端，已经有了
    expect(server.current()?.students).toHaveLength(1)
    expect(await pending).toBe(true)
    expect(server.current()?.students.map((s) => s.id)).toEqual(['A', 'B'])
    expect(c.getState().data).toEqual(server.current())
  })

  it('连续快速修改：按顺序处理，中间的结果不会把后面的修改冲掉', async () => {
    const { server, c } = await ready(emptyData())
    server.control.applyDelay = 10
    const seen: number[] = []
    c.subscribe(() => seen.push(c.getState().data.students.length))
    const results = await Promise.all(['1', '2', '3', '4', '5'].map((id) => c.dispatch(addStudent(id))))
    expect(results.every(Boolean)).toBe(true)
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['1', '2', '3', '4', '5'])
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]!) // 界面上的学生数从不倒退
  })

  it('保存失败：返回 false，提示原因，界面恢复到服务端的状态', async () => {
    const { server, c } = await ready()
    server.control.failNextApply = true
    expect(await c.dispatch(addStudent('B'))).toBe(false)
    expect(c.getState().error).toContain('没能保存')
    expect(c.getState().error).toContain('数据不合法')
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['A'])
    c.dismissError()
    expect(c.getState().error).toBeNull()
  })

  it('失败之后还能继续正常保存', async () => {
    const { server, c } = await ready()
    server.control.failNextApply = true
    await c.dispatch(addStudent('B'))
    expect(await c.dispatch(addStudent('C'))).toBe(true)
    expect(server.current()?.students.map((s) => s.id)).toEqual(['A', 'C'])
  })

  it('服务中途断了：保存失败，不会把没存上的当成存上了', async () => {
    const { server, c } = await ready()
    server.control.down = true
    expect(await c.dispatch(addStudent('B'))).toBe(false)
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['A'])
    expect(c.getState().status).toBe('ready') // 不打断界面，只显示错误提示
  })
})

describe('多窗口与整体替换', () => {
  it('另一个窗口改了数据：切回来时更新', async () => {
    const server = fakeServer(withStudents('A'))
    const c = createDataController({ api: server.api, browser: fakeBrowser(null) })
    await c.start()
    server.changeElsewhere(withStudents('A', 'B'))
    await c.refresh()
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['A', 'B'])
  })

  it('自己有没保存完的修改时，不用别处的数据覆盖界面', async () => {
    const server = fakeServer(withStudents('A'))
    const c = createDataController({ api: server.api, browser: fakeBrowser(null) })
    await c.start()
    server.control.applyDelay = 30
    const pending = c.dispatch(addStudent('B'))
    server.changeElsewhere(withStudents('A', 'X'))
    await c.refresh()
    expect(c.getState().data.students.map((s) => s.id)).toContain('B')
    await pending
  })

  it('整体替换：等前面的保存完成再替换；失败会抛出，原来的数据保留', async () => {
    const server = fakeServer(withStudents('A'))
    const c = createDataController({ api: server.api, browser: fakeBrowser(null) })
    await c.start()
    server.control.applyDelay = 20
    const save = c.dispatch(addStudent('B'))
    await c.replaceAll(withStudents('备份里的'))
    await save
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['备份里的'])
    server.control.down = true
    await expect(c.replaceAll(withStudents('另一份'))).rejects.toThrow()
    expect(c.getState().data.students.map((s) => s.id)).toEqual(['备份里的'])
  })
})

describe('发给服务端的内容', () => {
  it('完成一节课时，不发撤销记录（past）', () => {
    const words = makeWords(8)
    const lesson = finishLesson(startLesson({ words }), { unknown: [0, 1, 2], masteredQueue: [0] })
    expect(lesson.past.length).toBeGreaterThan(0)
    const sent = wire({ type: 'finish-lesson', lesson })
    expect(sent.type === 'finish-lesson' && sent.lesson.past).toEqual([])
    expect(sent.type === 'finish-lesson' && sent.lesson.queue).toEqual(lesson.queue)
  })
})
