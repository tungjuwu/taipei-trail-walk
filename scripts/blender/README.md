# Blender 路線 3D 模型

把 `public/data/routes.json` 的路線做成 3D 立體地形模型，輸出鳥瞰圖和沿路線飛越的動畫，可以拿來當宣傳素材或 App 開場畫面。

## 步驟

```bash
pip install numpy pillow
python scripts/blender/export_route.py jiantan      # 下載高程與正射影像 → build/blender/jiantan/
```

接著二選一：

```bash
# 已安裝 Blender（4.2 以上）
blender -b -P scripts/blender/build_scene.py -- build/blender/jiantan --still --anim
```

```bash
# 不裝 Blender 主程式，用 pip 版（bpy 需對應的 Python 版本，例如 bpy 5.3 搭配 Python 3.13）
pip install bpy
python scripts/blender/build_scene.py build/blender/jiantan --still --anim
```

產出都在 `build/blender/<路線>/`：

| 檔案 | 內容 |
|---|---|
| `scene.blend` | 用 Blender 開啟可以繼續調整（影像已打包進檔案） |
| `still.png` | 鳥瞰靜態圖 |
| `flyover.mp4` | 沿路線飛越動畫（需要 ffmpeg） |

常用參數：`--view-from 230`（鳥瞰鏡頭方位角）、`--exaggeration 1.4`（垂直誇張倍率）、`--seconds 12`、`--samples 32`、`--res 1600 900`。在 4 核 CPU 上，靜態圖約 30 秒，12 秒動畫約 15～25 分鐘。

## 資料來源與標示

成品公開時要標示：

- 正射影像：**內政部國土測繪中心**（NLSC WMTS PHOTO2，政府資料開放授權）
- 高程：**AWS Terrain Tiles**（Mapzen Terrarium，開放資料；台灣地區解析度約 30 m）

NLSC 影像在軍事或管制區域本來就有馬賽克，影像上也有「NLSC 年份」浮水印，這些都是原始資料就有的。

古地圖（中研院）圖磚**不要**拿來做 3D 素材的貼圖：本專案只取得非商用的線上顯示用途，宣傳影片屬於另一種使用，須先另外取得同意。
