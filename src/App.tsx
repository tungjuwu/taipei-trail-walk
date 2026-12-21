import { useEffect, useState } from 'react'
import type { Route } from './types'
import RouteView from './RouteView'

const KIND = { culture: '文化徑', mountain: '山徑' } as const

function useHash() {
  const [hash, setHash] = useState(() => location.hash.slice(1))
  useEffect(() => {
    const on = () => setHash(location.hash.slice(1))
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return hash
}

export default function App() {
  const [routes, setRoutes] = useState<Route[] | null>(null)
  const [error, setError] = useState(false)
  const hash = useHash()

  useEffect(() => {
    fetch('/data/routes.json').then(r => r.json()).then(d => setRoutes(d.routes)).catch(() => setError(true))
  }, [])

  if (error) return <main className="home"><p role="alert">路線資料載入失敗。請確認網路連線後重新整理。</p></main>
  if (!routes) return <main className="home"><p aria-busy="true">載入路線中…</p></main>

  const active = routes.find(r => r.id === hash)
  if (active) return <RouteView key={active.id} route={active} />

  return (
    <main className="home">
      <header>
        <h1>台北散步導覽</h1>
        <p>選一條路線，戴上耳機，跟著走。到了景點，手機會震動並說故事給你聽。</p>
      </header>
      <ul className="routes">
        {routes.map(r => (
          <li key={r.id}>
            <a href={`#${r.id}`} className={`route-row ${r.kind}`}>
              <span className="badge">{KIND[r.kind]}</span>
              <span className="route-name">{r.name}</span>
              <span className="route-summary">{r.summary}</span>
              <span className="route-meta">
                <span>{r.distanceKm} 公里</span><span>約 {r.minutes} 分鐘</span><span>{r.stops.length} 站</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <footer className="home-foot">
        導覽時請保持螢幕開啟。地圖：© 內政部國土測繪中心。
      </footer>
    </main>
  )
}
