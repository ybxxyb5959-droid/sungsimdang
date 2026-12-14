import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * interval(ms) 마다 fetcher 를 호출해 데이터를 갱신한다. (기본 3초)
 * 탭이 숨겨지면 멈추고, 다시 보이면 즉시 갱신한다.
 */
export function usePolling<T>(fetcher: () => Promise<T>, interval = 3000, enabled = true) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  const refresh = useCallback(async () => {
    try {
      const d = await fetcherRef.current()
      setData(d)
      setError(null)
      setUpdatedAt(new Date())
    } catch (e) {
      setError(e instanceof Error ? e.message : '불러오기 실패')
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    refresh()
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, interval)
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh, interval, enabled])

  return { data, error, updatedAt, refresh }
}
