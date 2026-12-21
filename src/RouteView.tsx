import { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { HistoricLayer, Route, Stop } from './types'
import { distanceM, formatDistance, type LngLat } from './geo'
import { speak, stopSpeaking, speechSupported } from './speech'
import { downloadTiles, isDownloaded, offlineSupported, routeTiles } from './offline'

maplibregl.setWorkerUrl(workerUrl)

// 底圖：先只用 NLSC（政府資料開放授權，須標示「內政部國土測繪中心」）
const LAYERS = [
  { id: 'EMAP', label: '地圖' },
  { id: 'EMAP5_OPENDATA', label: '等高線' },
  { id: 'PHOTO2', label: '空照' },
] as const
const tile = (layer: string) => `https://wmts.nlsc.gov.tw/wmts/${layer}/default/GoogleMapsCompatible/{z}/{y}/{x}`
// 古地圖：中研院人社中心 GIS 專題中心「臺北百年歷史地圖」WMTS（非商業使用，須標示來源）
const SINICA_ATTR = '中央研究院人社中心 GIS 專題中心「臺北百年歷史地圖」'
const historicTile = (h: HistoricLayer) => `https://gis.sinica.edu.tw/taipei/file-exists.php?img=${h.id}-${h.fmt}-{z}-{x}-{y}`
const COLOR = { culture: '#b2401f', mountain: '#2f6b4f' }

type GpsState = 'off' | 'seeking' | 'ok' | 'weak' | 'denied'

const storeKey = (id: string) => `visited:${id}`
function loadVisited(id: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(storeKey(id)) ?? '[]')) } catch { return new Set() }
}

function narration(s: Stop, index: number) {
  return s.text ? `第 ${index + 1} 站，${s.name}。${s.text}` : `第 ${index + 1} 站，${s.name}。這一站的介紹還在撰寫中。`
}

export default function RouteView({ route }: { route: Route }) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const [layer, setLayer] = useState<string>(route.kind === 'mountain' ? 'EMAP5_OPENDATA' : 'EMAP')
  const [me, setMe] = useState<LngLat | null>(null)
  const [gps, setGps] = useState<GpsState>('off')
  const [visited, setVisited] = useState<Set<string>>(() => loadVisited(route.id))
  const [open, setOpen] = useState<Stop | null>(null)
  const [speaking, setSpeaking] = useState(false)
  const [autoSpeak, setAutoSpeak] = useState(true)
  const [listOpen, setListOpen] = useState(false)
  const [historic, setHistoric] = useState<HistoricLayer | null>(null)
  const [historyOn, setHistoryOn] = useState(false)
  const [opacity, setOpacity] = useState(0.75)
  const [mapReady, setMapReady] = useState(false)
  const color = COLOR[route.kind]

  const nextStop = useMemo(() => route.stops.find(s => !visited.has(s.id)) ?? null, [route, visited])
  const nextIndex = nextStop ? route.stops.indexOf(nextStop) : -1

  // 地圖初始化
  useEffect(() => {
    const coords = route.path ?? route.stops.map(s => [s.lng, s.lat] as LngLat)
    const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]))
    const map = new maplibregl.Map({
      container: el.current!,
      bounds, fitBoundsOptions: { padding: { top: 80, bottom: 200, left: 40, right: 40 } },
      attributionControl: false,
      style: {
        version: 8,
        sources: { base: { type: 'raster', tiles: [tile(layer)], tileSize: 256, attribution: '© 內政部國土測繪中心' } },
        layers: [{ id: 'base', type: 'raster', source: 'base' }],
      },
    })
    // 不收合：NLSC 授權要求標示出處；CSS 把它放在底部抽屜上方
    map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-left')
    map.on('load', () => {
      map.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } } })
      map.addLayer({ id: 'route-casing', type: 'line', source: 'route', paint: { 'line-color': '#fff', 'line-width': 9 }, layout: { 'line-join': 'round', 'line-cap': 'round' } })
      map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': color, 'line-width': 5 }, layout: { 'line-join': 'round', 'line-cap': 'round' } })
      setMapReady(true)
    })
    mapRef.current = map
    return () => { map.remove(); mapRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route])

  // 切換底圖
  useEffect(() => {
    const map = mapRef.current
    const src = map?.getSource('base') as maplibregl.RasterTileSource | undefined
    if (src) src.setTiles([tile(layer)])
  }, [layer])

  // 古地圖疊圖（放在路線下面，透明度可調）
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    if (map.getLayer('historic')) map.removeLayer('historic')
    if (map.getSource('historic')) map.removeSource('historic')
    if (!historyOn || !historic) return
    map.addSource('historic', { type: 'raster', tiles: [historicTile(historic)], tileSize: 256, maxzoom: historic.maxzoom, attribution: SINICA_ATTR })
    map.addLayer({ id: 'historic', type: 'raster', source: 'historic', paint: { 'raster-opacity': opacity } }, 'route-casing')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyOn, historic, mapReady])
  useEffect(() => {
    const map = mapRef.current
    if (map?.getLayer('historic')) map.setPaintProperty('historic', 'raster-opacity', opacity)
  }, [opacity])

  // 站牌標記（招牌動作：編號站牌，下一站放大、已到站變淡）
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const markers = route.stops.map((s, i) => {
      const b = document.createElement('button')
      b.className = 'stop-pin' + (visited.has(s.id) ? ' done' : '') + (s === nextStop ? ' next' : '')
      b.style.setProperty('--c', color)
      b.textContent = String(i + 1)
      b.setAttribute('aria-label', `第 ${i + 1} 站 ${s.name}`)
      b.onclick = () => setOpen(s)
      return new maplibregl.Marker({ element: b }).setLngLat([s.lng, s.lat]).addTo(map)
    })
    return () => markers.forEach(m => m.remove())
  }, [route, visited, nextStop, color])

  // 我的位置
  const meMarker = useRef<maplibregl.Marker | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !me) return
    if (!meMarker.current) {
      const d = document.createElement('div'); d.className = 'me'
      meMarker.current = new maplibregl.Marker({ element: d }).setLngLat(me).addTo(map)
    } else meMarker.current.setLngLat(me)
  }, [me])

  // GPS 追蹤 + 地理圍欄
  const visitedRef = useRef(visited); visitedRef.current = visited
  const autoRef = useRef(autoSpeak); autoRef.current = autoSpeak
  useEffect(() => {
    if (!('geolocation' in navigator)) { setGps('denied'); return }
    setGps('seeking')
    const id = navigator.geolocation.watchPosition(pos => {
      const here: LngLat = [pos.coords.longitude, pos.coords.latitude]
      setMe(here)
      setGps(pos.coords.accuracy > 50 ? 'weak' : 'ok')
      const hitIndex = route.stops.findIndex(s => !visitedRef.current.has(s.id) && distanceM(here, [s.lng, s.lat]) <= s.radius + Math.min(pos.coords.accuracy, 30))
      if (hitIndex >= 0) {
        const s = route.stops[hitIndex]
        const next = new Set(visitedRef.current).add(s.id)
        setVisited(next)
        try { localStorage.setItem(storeKey(route.id), JSON.stringify([...next])) } catch { /* 無痕模式 */ }
        navigator.vibrate?.([200, 100, 200])
        setOpen(s)
        if (autoRef.current && speechSupported) { setSpeaking(true); speak(narration(s, hitIndex), () => setSpeaking(false)) }
      }
    }, err => setGps(err.code === err.PERMISSION_DENIED ? 'denied' : 'weak'), { enableHighAccuracy: true, maximumAge: 5000 })
    return () => { navigator.geolocation.clearWatch(id); stopSpeaking() }
  }, [route])

  const toggleSpeak = (s: Stop) => {
    if (speaking) { stopSpeaking(); setSpeaking(false); return }
    setSpeaking(true); speak(narration(s, route.stops.indexOf(s)), () => setSpeaking(false))
  }
  const recenter = () => { if (me) mapRef.current?.easeTo({ center: me, zoom: 17 }) }
  // 離線下載目前底圖的路線圖磚
  const [dlState, setDl] = useState<{ layer: string; done: number; total: number; failed?: number } | null>(null)
  const dl = dlState?.layer === layer ? dlState : null
  const [dlVersion, setDlVersion] = useState(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const downloaded = useMemo(() => isDownloaded(route.id, layer), [route.id, layer, dlVersion])
  const tileUrls = useMemo(() => routeTiles([...(route.path ?? []), ...route.stops.map(s => [s.lng, s.lat] as LngLat)], layer), [route, layer])
  const dlAbort = useRef<AbortController | null>(null)
  useEffect(() => () => dlAbort.current?.abort(), [])
  const downloadOffline = async () => {
    dlAbort.current?.abort()
    const ac = new AbortController(); dlAbort.current = ac
    const l = layer
    setDl({ layer: l, done: 0, total: tileUrls.length })
    const failed = await downloadTiles(route.id, l, tileUrls, (done, total) => setDl({ layer: l, done, total }), ac.signal)
    if (ac.signal.aborted) return
    setDl({ layer: l, done: tileUrls.length, total: tileUrls.length, failed })
    setDlVersion(v => v + 1)
  }
  const layerLabel = LAYERS.find(l => l.id === layer)?.label ?? ''

  // 依底部抽屜實際高度擺放定位鈕與地圖出處，避免被蓋住
  const guideEl = useRef<HTMLDivElement>(null)
  const sheetEl = useRef<HTMLElement>(null)
  useEffect(() => {
    const sheet = sheetEl.current, guide = guideEl.current
    if (!sheet || !guide) return
    const ro = new ResizeObserver(() => guide.style.setProperty('--sheet-h', `${sheet.offsetHeight}px`))
    ro.observe(sheet)
    return () => ro.disconnect()
  }, [])

  const resetProgress = () => { setVisited(new Set()); try { localStorage.removeItem(storeKey(route.id)) } catch { /* noop */ } }

  const distToNext = me && nextStop ? distanceM(me, [nextStop.lng, nextStop.lat]) : null
  const gpsText = { off: '', seeking: '正在取得位置…', ok: '', weak: 'GPS 訊號弱，位置可能不準', denied: '無法取得位置。請在瀏覽器設定中允許定位，或點地圖上的站牌手動瀏覽。' }[gps]

  return (
    <div ref={guideEl} className="guide" style={{ ['--c' as string]: color }}>
      <div ref={el} className="map" />

      <div className="topbar">
        <a href="#" className="icon-btn" aria-label="回到路線列表">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>
        </a>
        <h1>{route.name}</h1>
        <div className="layers" role="group" aria-label="底圖">
          {LAYERS.map(l => (
            <button key={l.id} aria-pressed={layer === l.id} onClick={() => setLayer(l.id)}>{l.label}</button>
          ))}
          <button aria-pressed={historyOn} disabled={!route.historic?.length}
            onClick={() => { setHistoryOn(o => !o); setHistoric(h => h ?? route.historic?.[0] ?? null) }}>古地圖</button>
        </div>
        {historyOn && route.historic && (
          <div className="history" role="group" aria-label="古地圖年代與透明度">
            <div className="years">
              {route.historic.map(h => (
                <button key={h.id} aria-pressed={historic?.id === h.id} onClick={() => setHistoric(h)} title={h.title}>{h.label}</button>
              ))}
            </div>
            <label className="fade">
              <span>今</span>
              <input type="range" min="0" max="1" step="0.05" value={opacity} onChange={e => setOpacity(Number(e.target.value))} aria-label="古地圖透明度" />
              <span>昔</span>
            </label>
            {historic && <p className="history-title">{historic.title}<small>來源：{SINICA_ATTR}</small></p>}
          </div>
        )}
        {gpsText && <p className={`gps ${gps}`} role="status">{gpsText}</p>}
      </div>

      <button className="icon-btn locate" onClick={recenter} disabled={!me} aria-label="回到我的位置">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="2"/></svg>
      </button>

      <section ref={sheetEl} className={`sheet ${listOpen ? 'expanded' : ''}`} aria-label="路線進度">
        <button className="sheet-head" onClick={() => setListOpen(o => !o)} aria-expanded={listOpen}>
          {nextStop ? (
            <span><b>下一站 {nextIndex + 1}／{route.stops.length}：{nextStop.name}</b>
              <small>{distToNext != null ? `距離約 ${formatDistance(distToNext)}` : '開啟定位後顯示距離'}</small></span>
          ) : (
            <span><b>走完了！{route.stops.length} 站都到過</b><small>謝謝你一起散步</small></span>
          )}
          <span className="progress" aria-label={`已到 ${visited.size} 站`}>
            <span style={{ width: `${(visited.size / route.stops.length) * 100}%` }} />
          </span>
        </button>
        {listOpen && (
          <div className="sheet-body">
            <ol className="stops">
              {route.stops.map((s, i) => (
                <li key={s.id}>
                  <button onClick={() => setOpen(s)} className={visited.has(s.id) ? 'done' : ''}>
                    <span className="num">{i + 1}</span>{s.name}
                    {visited.has(s.id) && <span className="sr">（已到）</span>}
                  </button>
                </li>
              ))}
            </ol>
            <div className="settings">
              <label><input type="checkbox" checked={autoSpeak} onChange={e => setAutoSpeak(e.target.checked)} disabled={!speechSupported} /> 到站自動朗讀</label>
              <button className="text-btn" onClick={resetProgress}>重新開始</button>
            </div>
            {!speechSupported && <p className="hint">這個瀏覽器不支援語音朗讀，景點會以文字顯示。</p>}
            {offlineSupported && (
              <div className="offline">
                {dl && dl.done < dl.total ? (
                  <p role="status">下載「{layerLabel}」離線地圖中… <span className="tnum">{dl.done}／{dl.total}</span>
                    <span className="progress"><span style={{ width: `${(dl.done / dl.total) * 100}%` }} /></span></p>
                ) : downloaded ? (
                  <p role="status">「{layerLabel}」離線地圖已下載，沒有訊號時也看得到路線周邊。</p>
                ) : (
                  <>
                    <button className="outline-btn" onClick={downloadOffline}>下載「{layerLabel}」離線地圖</button>
                    <p className="hint">
                      {dl?.failed ? `有 ${dl.failed} 張圖下載失敗，請在有網路時再試一次。` : `約 ${tileUrls.length} 張圖，建議在 Wi-Fi 下載。路線、景點文字已自動離線保存。`}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {open && (
        <section className="stop-panel" role="dialog" aria-modal="false" aria-labelledby="stop-title">
          <div className="stop-head">
            <span className="num big">{route.stops.indexOf(open) + 1}</span>
            <h2 id="stop-title">{open.name}</h2>
            <button className="icon-btn" onClick={() => { setOpen(null); stopSpeaking(); setSpeaking(false) }} aria-label="關閉">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/></svg>
            </button>
          </div>
          {speechSupported && (
            <button className="play" onClick={() => toggleSpeak(open)} aria-pressed={speaking}>
              {speaking ? '停止朗讀' : '朗讀這一站'}
            </button>
          )}
          {open.text ? <p className="stop-text">{open.text}</p> : <p className="stop-text pending">這一站的介紹還在撰寫中。</p>}
          {open.sources.length > 0 && (
            <div className="sources">
              <h3>資料出處</h3>
              <ul>{open.sources.map(src => <li key={src.url}><a href={src.url} target="_blank" rel="noreferrer">{src.title}</a></li>)}</ul>
            </div>
          )}
          {!open.coordVerified && <p className="hint">站點位置尚未實地校正，可能有數十公尺誤差。</p>}
        </section>
      )}
    </div>
  )
}
