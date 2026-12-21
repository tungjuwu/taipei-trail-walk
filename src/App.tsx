import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'

// 當代底圖：NLSC 臺灣通用電子地圖（政府資料開放授權，需標示「內政部國土測繪中心」）
const NLSC = 'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}'

type Poi = { id: string; name: string; text: string; radius: number; lng: number; lat: number }

function distanceM(a: [number, number], b: [number, number]) {
  const R = 6371000, r = Math.PI / 180
  const dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export default function App() {
  const el = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<Poi | null>(null)

  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      center: [121.5095, 25.0585],
      zoom: 15,
      style: {
        version: 8,
        sources: { nlsc: { type: 'raster', tiles: [NLSC], tileSize: 256, attribution: '© 內政部國土測繪中心' } },
        layers: [{ id: 'nlsc', type: 'raster', source: 'nlsc' }],
      },
    })
    let pois: Poi[] = []
    const seen = new Set<string>()
    map.on('load', async () => {
      const data = await (await fetch('/data/routes.geojson')).json()
      map.addSource('routes', { type: 'geojson', data })
      map.addLayer({ id: 'route-line', type: 'line', source: 'routes', filter: ['==', ['get', 'kind'], 'route'], paint: { 'line-color': '#d6127e', 'line-width': 5 } })
      map.addLayer({ id: 'poi', type: 'circle', source: 'routes', filter: ['==', ['get', 'kind'], 'poi'], paint: { 'circle-radius': 8, 'circle-color': '#a8551b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } })
      pois = data.features.filter((f: any) => f.properties.kind === 'poi').map((f: any) => ({ ...f.properties, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))
      map.on('click', 'poi', (e: any) => { const p = pois.find(x => x.id === e.features?.[0]?.properties?.id); if (p) setActive(p) })
    })
    const geo = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true })
    map.addControl(geo)
    // 地理圍欄：進入景點半徑時自動顯示景點卡
    geo.on('geolocate', (pos: { coords: { longitude: number; latitude: number } }) => {
      const me: [number, number] = [pos.coords.longitude, pos.coords.latitude]
      const hit = pois.find(p => !seen.has(p.id) && distanceM(me, [p.lng, p.lat]) <= p.radius)
      if (hit) { seen.add(hit.id); navigator.vibrate?.(200); setActive(hit) }
    })
    return () => map.remove()
  }, [])

  return (
    <>
      <div ref={el} style={{ position: 'fixed', inset: 0 }} />
      {active && (
        <div className="card" onClick={() => setActive(null)}>
          <h2>{active.name}</h2>
          <p>{active.text}</p>
        </div>
      )}
    </>
  )
}
