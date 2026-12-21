// 離線下載整條路線的 NLSC 圖磚。
// 直接寫進 Workbox runtime cache（vite.config.ts 的 'nlsc-tiles'），離線時 CacheFirst 會從這裡取。
// 只下載 NLSC（政府開放授權）；中研院古地圖授權未明，不得快取。
import type { LngLat } from './geo'

export const TILE_CACHE = 'nlsc-tiles'
export const OFFLINE_ZOOMS = [13, 14, 15, 16, 17]
const PAD_M = 300 // 路線外擴範圍，讓起點周邊也有圖

export const tileUrl = (layer: string, z: number, x: number, y: number) =>
  `https://wmts.nlsc.gov.tw/wmts/${layer}/default/GoogleMapsCompatible/${z}/${y}/${x}`

const lng2x = (lng: number, z: number) => Math.floor(((lng + 180) / 360) * 2 ** z)
const lat2y = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)
}

export function routeTiles(coords: LngLat[], layer: string, zooms = OFFLINE_ZOOMS): string[] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [lng, lat] of coords) { w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat) }
  const dLat = PAD_M / 111320
  const dLng = PAD_M / (111320 * Math.cos((((s + n) / 2) * Math.PI) / 180))
  w -= dLng; e += dLng; s -= dLat; n += dLat
  const urls: string[] = []
  for (const z of zooms) {
    for (let x = lng2x(w, z); x <= lng2x(e, z); x++)
      for (let y = lat2y(n, z); y <= lat2y(s, z); y++) urls.push(tileUrl(layer, z, x, y))
  }
  return urls
}

export const offlineSupported = typeof caches !== 'undefined'

const doneKey = (routeId: string, layer: string) => `offline:${routeId}:${layer}`
export function isDownloaded(routeId: string, layer: string) {
  try { return localStorage.getItem(doneKey(routeId, layer)) === '1' } catch { return false }
}

/** 下載圖磚；已在快取中的跳過。回傳失敗數。 */
export async function downloadTiles(
  routeId: string, layer: string, urls: string[],
  onProgress: (done: number, total: number) => void, signal?: AbortSignal,
): Promise<number> {
  const cache = await caches.open(TILE_CACHE)
  let done = 0, failed = 0, i = 0
  const worker = async () => {
    while (i < urls.length) {
      if (signal?.aborted) return
      const url = urls[i++]
      try {
        if (!(await cache.match(url))) {
          const res = await fetch(url, { mode: 'cors', signal })
          if (res.ok) await cache.put(url, res)
          else failed++
        }
      } catch { if (!signal?.aborted) failed++ }
      onProgress(++done, urls.length)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker)) // 同時 4 條連線，避免對 NLSC 造成負擔
  if (!signal?.aborted && failed === 0) {
    try { localStorage.setItem(doneKey(routeId, layer), '1') } catch { /* 無痕模式 */ }
  }
  return failed
}
