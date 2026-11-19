import type { DataAction } from './actions'
import type { AppData } from './types'

export type BackupInfo = { name: string; time: number; kind: 'auto' | 'before-import' }
export type DataInfo = { dir: string; file: string; backups: BackupInfo[] }
export type DataResponse = { exists: boolean; data: AppData; revision: string; notice: string | null; info: DataInfo }
export type WriteResponse = { data: AppData; revision: string; notice?: string | null }
export type ImportCheck = { summary: { students: number; wordbooks: number; lessons: number }; data: AppData }

/** 服务端明确拒绝了这个请求（比如数据不合法）。和"连不上服务"区分开。 */
export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export type DataApi = {
  load(): Promise<DataResponse>
  apply(action: DataAction): Promise<WriteResponse>
  replace(data: AppData): Promise<WriteResponse>
  checkImport(text: string): Promise<ImportCheck>
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  // 写请求必须带自定义请求头，服务端据此拒绝别的网页发来的跨站请求
  const init: RequestInit = body === undefined && method === 'GET' ? {} : { method, headers: { 'x-wt': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }
  const res = await fetch(path, { ...init, method })
  const text = await res.text()
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    // 不是 JSON：多半是打包后的静态页面没有这个接口
  }
  if (!res.ok) throw new ApiError(res.status, (json as { error?: string } | undefined)?.error ?? `本机服务返回了 ${res.status}`)
  if (json === undefined) throw new ApiError(res.status, '本机服务没有返回有效的数据')
  return json as T
}

export const httpDataApi: DataApi = {
  load: () => request('GET', '/api/data'),
  apply: (action) => request('POST', '/api/data/action', { action: wire(action) }),
  replace: (data) => request('POST', '/api/data/replace', { data }),
  checkImport: (text) => request('POST', '/api/data/check-import', { text }),
}

/** 课堂里的撤销记录（past）很大，保存学习结果用不到，不发给服务端。 */
export function wire(action: DataAction): DataAction {
  return action.type === 'finish-lesson' ? { ...action, lesson: { ...action.lesson, past: [] } } : action
}
