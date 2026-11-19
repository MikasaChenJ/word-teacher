import { useEffect, useState } from 'react'
import { localDate } from './review'

/** 今天的本地日期。窗口重新被切回来时更新，页面开过夜也不会停在昨天。 */
export function useToday(): string {
  const [today, setToday] = useState(() => localDate(Date.now()))
  useEffect(() => {
    const refresh = () => setToday(localDate(Date.now()))
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    const timer = window.setInterval(refresh, 60_000)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.clearInterval(timer)
    }
  }, [])
  return today
}
