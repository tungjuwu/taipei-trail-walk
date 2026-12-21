# taipei-trail-walk

台北山徑／文化徑自助散步導覽 PWA：GPS 地理圍欄觸發景點介紹、當代與古地圖疊圖、離線使用。

## 技術
- Vite + React + TypeScript、MapLibre GL、vite-plugin-pwa（Workbox）
- 路線與景點：`public/data/routes.json`（`stops`、`path`、`historic`）；`path` 由 `scripts/build_routes.py` 產生（Overture Maps 路網，`pip install -r scripts/requirements.txt`）
- 指令：`npm run dev`、`npm run build`、`npm run lint`

## 資料與授權（重要）
- 沈伯洋「首都文化徑及山林徑」只是政見架構，**沒有公開路線檔**；路線為自編。未取得授權前不得以其名義標示。
- 當代底圖：NLSC WMTS（政府開放授權，須標示「內政部國土測繪中心」）。
- 古地圖：中研院 GIS 中心 臺北百年歷史地圖 WMTS，本專案**非商用**，須標示來源；不離線快取其圖磚。若轉商用須先發函取得同意。
- OSM 官方圖磚禁止 App 大量使用。
- 標 `"sample": true` 的資料是範例，上線前要替換。
- 研究資料：`docs/research/`

## Git
- Repo 僅限個人帳號 `tungjuwu/taipei-trail-walk`，**不得使用 morespace-it 組織**。
