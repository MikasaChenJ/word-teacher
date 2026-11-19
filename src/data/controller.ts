// 学生、词库、进度的前端控制器。数据的唯一来源是本机服务上的数据文件，
// 浏览器里的 localStorage 只在"第一次启动时迁移旧数据"用一次。
//
// 不依赖 React，方便单独测试；界面用 useSyncExternalStore 接上（见 useAppData.ts）。
import { dataReducer, emptyData, type DataAction } from './actions'
import type { DataApi, DataInfo } from './api-client'
import { describeData } from './schema'
import type { AppData } from './types'

export type DataStatus = 'loading' | 'ready' | 'unavailable'

export type ControllerState = {
  status: DataStatus
  data: AppData
  info: DataInfo | null
  /** 需要让用户知道的事：数据文件损坏后自动恢复了、旧数据已迁移 */
  notice: string | null
  /** 最近一次失败的提示（保存失败、连不上服务） */
  error: string | null
}

/** 浏览器里原来的数据（旧版本存在 localStorage 里）。只用来迁移，绝不删除。 */
export type BrowserData = {
  read(): AppData | null
  markMigrated(): void
}

const hasContent = (d: AppData) => d.students.length > 0 || d.wordbooks.length > 0 || d.history.length > 0
const message = (e: unknown) => {
  // fetch 连不上服务时抛的是 TypeError("Failed to fetch")，换成能看懂的话
  if (e instanceof TypeError) return '连不上本机服务'
  return e instanceof Error ? e.message : '未知错误'
}

export function createDataController({ api, browser }: { api: DataApi; browser: BrowserData }) {
  let state: ControllerState = { status: 'loading', data: emptyData(), info: null, notice: null, error: null }
  const listeners = new Set<() => void>()
  let revision = '0'
  /** 服务端确认过的最后一份数据。保存失败又读不到服务端时，界面退回到它，不能留着没存上的修改。 */
  let confirmed: AppData = emptyData()
  let pending = 0
  let chain: Promise<unknown> = Promise.resolve()

  const set = (patch: Partial<ControllerState>) => {
    state = { ...state, ...patch }
    listeners.forEach((l) => l())
  }

  /** 读取并（必要时）迁移。只有服务端还没有数据文件时才会迁移浏览器里的旧数据：两边都有数据时，以服务端为准，不合并。 */
  let starting: Promise<void> | null = null
  /** 同一时间只会有一次启动在进行（React 开发模式下 effect 会执行两次，不能让迁移跑两遍）。 */
  function start(): Promise<void> {
    starting ??= boot().finally(() => {
      starting = null
    })
    return starting
  }

  async function boot() {
    set({ status: 'loading', error: null })
    try {
      let res = await api.load()
      let notice = res.notice
      if (!res.exists) {
        const local = browser.read()
        if (local && hasContent(local)) {
          const d = describeData(local)
          await api.replace(local)
          browser.markMigrated()
          res = await api.load()
          const moved = `已把这个浏览器里原来的数据（${d.students} 个学生、${d.wordbooks} 本词库、${d.lessons} 次上课记录）搬到了电脑上的数据文件里。浏览器里的旧数据没有删除。`
          notice = [notice, moved].filter(Boolean).join(' ')
        }
      }
      revision = res.revision
      confirmed = res.data
      set({ status: 'ready', data: res.data, info: res.info, notice, error: null })
    } catch (e) {
      set({ status: 'unavailable', error: message(e) })
    }
  }

  async function reloadQuiet() {
    try {
      const res = await api.load()
      revision = res.revision
      confirmed = res.data
      set({ data: res.data, info: res.info })
    } catch {
      // 连不上就保持现状，下次切回窗口时会再试
    }
  }

  /** 窗口切回来时调用：另一个窗口改过数据就更新；之前连不上的话重新连接。 */
  async function refresh() {
    if (state.status === 'unavailable') return start()
    if (state.status !== 'ready' || pending > 0) return
    try {
      const res = await api.load()
      if (pending === 0 && res.revision !== revision) {
        revision = res.revision
        confirmed = res.data
        set({ data: res.data, info: res.info })
      }
    } catch {
      // 忽略：不打断正在进行的操作
    }
  }

  /**
   * 先在本地立即应用同一个 reducer（界面马上更新），再让服务端落盘；服务端的结果才是最终结果。
   * 返回 false 表示没保存成功——调用方（比如"完成这节课"）据此决定要不要保留现场。
   */
  function dispatch(action: DataAction): Promise<boolean> {
    set({ data: dataReducer(state.data, action) })
    pending += 1
    const task = chain.then(async () => {
      try {
        const res = await api.apply(action)
        revision = res.revision
        confirmed = res.data
        pending -= 1
        if (pending === 0) set({ data: res.data, error: null })
        return true
      } catch (e) {
        pending -= 1
        set({ data: confirmed, error: `没能保存：${message(e)}。界面已恢复到保存前的状态。` })
        await reloadQuiet()
        return false
      }
    })
    chain = task.then(() => undefined)
    return task
  }

  /** 整体替换（导入备份）。失败会抛出，由对话框显示原因。 */
  async function replaceAll(data: AppData) {
    await chain
    const res = await api.replace(data)
    revision = res.revision
    confirmed = res.data
    set({ data: res.data, error: null })
    await reloadQuiet()
  }

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    start,
    refresh,
    dispatch,
    replaceAll,
    dismissNotice: () => set({ notice: null }),
    dismissError: () => set({ error: null }),
  }
}

export type DataController = ReturnType<typeof createDataController>
