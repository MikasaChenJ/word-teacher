import { dataReducer, emptyData, type DataAction } from './actions'
import { parseData } from './schema'
import type { AppData } from './types'

export const DATA_KEY = 'wt:v1:data'

type KV = Pick<Storage, 'getItem' | 'setItem'>

/**
 * 读取存档。如果存档损坏，把原文另存一份（不会丢），再返回空数据，
 * 这样之后的保存只会覆盖主键，不会毁掉那份原文。
 */
export function loadData(storage: KV = localStorage): AppData {
  const raw = storage.getItem(DATA_KEY)
  const data = parseData(raw)
  if (data) return data
  if (raw !== null) {
    try {
      storage.setItem(`${DATA_KEY}:corrupt-${Date.now()}`, raw)
    } catch {
      // 存不下就算了，至少不再往下覆盖
    }
  }
  return emptyData()
}

export function saveData(data: AppData, storage: KV = localStorage) {
  storage.setItem(DATA_KEY, JSON.stringify(data))
}

/**
 * 每次修改都"先重新读取、再应用、再保存"，而不是在内存里的旧数据上改。
 * 这样同时开着两个窗口时，后一个窗口不会把前一个窗口刚存的东西覆盖掉。
 */
export function applyAction(action: DataAction, storage: KV = localStorage): AppData {
  const next = dataReducer(loadData(storage), action)
  saveData(next, storage)
  return next
}
