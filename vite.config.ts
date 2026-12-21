import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: '台北散步地圖導覽',
        short_name: '散步導覽',
        lang: 'zh-Hant',
        theme_color: '#13242e',
        background_color: '#fbfbf2',
        display: 'standalone',
        icons: [],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,json,geojson,svg,png}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/wmts\.nlsc\.gov\.tw\/.*/,
            handler: 'CacheFirst',
            options: { cacheName: 'nlsc-tiles', expiration: { maxEntries: 3000 } },
          },
        ],
      },
    }),
  ],
})
