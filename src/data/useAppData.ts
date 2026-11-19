import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { httpDataApi } from './api-client'
import { createDataController, type BrowserData } from './controller'
import { loadData } from './storage'

const MIGRATED_KEY = 'wt:v1:data:migrated'

/** 旧版本把数据存在浏览器 localStorage 里；第一次启动时用它迁移一次。迁移过就不再读。 */
const browserData: BrowserData = {
  read: () => (localStorage.getItem(MIGRATED_KEY) ? null : loadData(localStorage)),
  markMigrated: () => localStorage.setItem(MIGRATED_KEY, String(Date.now())),
}

/** 学生、词库、进度：存在本机服务的数据文件里。窗口切回来时自动同步另一个窗口的修改。 */
export function useAppData() {
  const controller = useMemo(() => createDataController({ api: httpDataApi, browser: browserData }), [])
  const state = useSyncExternalStore(controller.subscribe, controller.getState)

  useEffect(() => {
    void controller.start()
    const refresh = () => void controller.refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [controller])

  return { ...state, dispatch: controller.dispatch, replaceAll: controller.replaceAll, dismissNotice: controller.dismissNotice, dismissError: controller.dismissError, retry: controller.start }
}
