"""把 routes.json 的一條路線匯出成 Blender 可用的素材包。

產出（預設在 build/blender/<route_id>/）：
  route.json    路線、景點、範圍，座標為以中心點為原點的公尺座標（x 東、y 北）
  height.npy    高程網格（公尺，float32，北在上）
  ortho.jpg     NLSC 正射影像，與高程網格同一範圍

資料來源（成品須標示）：
  - 正射影像：內政部國土測繪中心 NLSC WMTS（PHOTO2）
  - 高程：AWS Terrain Tiles（Mapzen Terrarium 格式，開放資料；台灣多半來自 SRTM 等全球 DEM）

用法：
  python scripts/blender/export_route.py jiantan
  python scripts/blender/export_route.py dadaocheng --margin 300 --photo-zoom 18
只需要 numpy 與 Pillow。
"""
from __future__ import annotations

import argparse
import io
import json
import math
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ROUTES = ROOT / "public" / "data" / "routes.json"
CACHE = ROOT / "build" / "blender" / "_tiles"
EARTH_R = 6378137.0
UA = "taipei-trail-walk/blender-export"

TERRAIN_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
PHOTO_URL = "https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}"


def merc(lng: float, lat: float) -> tuple[float, float]:
    """經緯度 → Web Mercator 公尺。"""
    x = math.radians(lng) * EARTH_R
    y = math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * EARTH_R
    return x, y


def merc_to_px(mx: float, my: float, z: int) -> tuple[float, float]:
    """Web Mercator 公尺 → 該縮放層級的全球像素座標（256px 圖磚）。"""
    size = 256 * 2**z
    half = math.pi * EARTH_R
    return (mx + half) / (2 * half) * size, (half - my) / (2 * half) * size


def fetch(url: str, cache_key: str) -> bytes:
    path = CACHE / cache_key
    if path.exists():
        return path.read_bytes()
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
            break
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2**attempt)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    time.sleep(0.05)  # 對圖磚伺服器客氣一點
    return data


def mosaic(url_tpl: str, name: str, z: int, bbox_m: tuple[float, float, float, float]) -> Image.Image:
    """下載並拼接覆蓋 bbox（Mercator 公尺）的圖磚，裁切成剛好的範圍。"""
    x0, y0 = merc_to_px(bbox_m[0], bbox_m[3], z)  # 左上
    x1, y1 = merc_to_px(bbox_m[2], bbox_m[1], z)  # 右下
    tx0, ty0, tx1, ty1 = int(x0 // 256), int(y0 // 256), int(x1 // 256), int(y1 // 256)
    canvas = Image.new("RGB", ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256))
    total = (tx1 - tx0 + 1) * (ty1 - ty0 + 1)
    n = 0
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            data = fetch(url_tpl.format(z=z, x=tx, y=ty), f"{name}/{z}/{tx}_{ty}")
            tile = Image.open(io.BytesIO(data)).convert("RGB")
            canvas.paste(tile, ((tx - tx0) * 256, (ty - ty0) * 256))
            n += 1
        print(f"  {name} z{z}: {n}/{total}", end="\r")
    print()
    ox, oy = tx0 * 256, ty0 * 256
    return canvas.crop((round(x0 - ox), round(y0 - oy), round(x1 - ox), round(y1 - oy)))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("route_id")
    ap.add_argument("--margin", type=float, default=450, help="路線外擴的範圍（公尺），預設 450")
    ap.add_argument("--terrain-zoom", type=int, default=15)
    ap.add_argument("--photo-zoom", type=int, default=17)
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()

    routes = json.loads(ROUTES.read_text(encoding="utf-8"))["routes"]
    route = next((r for r in routes if r["id"] == args.route_id), None)
    if route is None:
        raise SystemExit(f"找不到路線 {args.route_id}，可用：{', '.join(r['id'] for r in routes)}")
    out = args.out or ROOT / "build" / "blender" / route["id"]
    out.mkdir(parents=True, exist_ok=True)

    pts = route.get("path") or [[s["lng"], s["lat"]] for s in route["stops"]]
    lat0 = sum(p[1] for p in pts) / len(pts)
    k = math.cos(math.radians(lat0))  # Mercator 公尺 → 實際公尺
    mpts = [merc(*p) for p in pts] + [merc(s["lng"], s["lat"]) for s in route["stops"]]
    pad = args.margin / k
    bbox = (
        min(p[0] for p in mpts) - pad,
        min(p[1] for p in mpts) - pad,
        max(p[0] for p in mpts) + pad,
        max(p[1] for p in mpts) + pad,
    )
    cx, cy = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2

    def local(lng: float, lat: float) -> list[float]:
        mx, my = merc(lng, lat)
        return [round((mx - cx) * k, 2), round((my - cy) * k, 2)]

    print(f"{route['name']}：{(bbox[2]-bbox[0])*k:.0f} × {(bbox[3]-bbox[1])*k:.0f} m")

    terr = np.asarray(mosaic(TERRAIN_URL, "terrarium", args.terrain_zoom, bbox), dtype=np.float32)
    height = terr[..., 0] * 256 + terr[..., 1] + terr[..., 2] / 256 - 32768
    height = np.maximum(height, 0)  # 河道、海面在全球 DEM 常有負值雜訊，壓平成水面
    np.save(out / "height.npy", height.astype(np.float32))
    print(f"  高程 {height.shape[1]}×{height.shape[0]}，{height.min():.0f}–{height.max():.0f} m")

    photo = mosaic(PHOTO_URL, "nlsc_photo2", args.photo_zoom, bbox)
    photo.save(out / "ortho.jpg", quality=90)
    print(f"  正射影像 {photo.width}×{photo.height}")

    meta = {
        "id": route["id"],
        "name": route["name"],
        "kind": route.get("kind"),
        "size": [round((bbox[2] - bbox[0]) * k, 2), round((bbox[3] - bbox[1]) * k, 2)],
        "center": {"lng": math.degrees(cx / EARTH_R),
                   "lat": math.degrees(2 * math.atan(math.exp(cy / EARTH_R)) - math.pi / 2)},
        "path": [local(*p) for p in pts],
        "stops": [{"id": s["id"], "name": s["name"], "xy": local(s["lng"], s["lat"])} for s in route["stops"]],
        "attribution": [
            "正射影像：內政部國土測繪中心",
            "高程：AWS Terrain Tiles（Mapzen）",
        ],
    }
    (out / "route.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"完成 → {out}")


if __name__ == "__main__":
    main()
